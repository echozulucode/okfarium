use okfarium_core::{Input, Result, graph_html, inspect, today};
use rmcp::{
    ErrorData, RoleServer, ServerHandler, ServiceExt,
    model::{
        CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
        ListToolsResult, PaginatedRequestParams, ReadResourceRequestParams, ReadResourceResponse,
        ReadResourceResult, ResourceContents, ServerCapabilities, ServerConfig, Tool,
    },
    service::RequestContext,
};
use serde_json::{Map, Value, json};
use std::{
    collections::VecDeque,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};

struct GraphAsset {
    owner: String,
    uri: String,
    text: String,
    mime: &'static str,
}
struct Resolved {
    root: PathBuf,
    notice: Option<String>,
    has_markdown: bool,
}
struct Bundle {
    root: PathBuf,
    resolution: std::sync::OnceLock<Resolved>,
    direct: Mutex<Option<Arc<Input>>>,
}
impl Bundle {
    fn new(root: PathBuf) -> Self {
        Self {
            root,
            resolution: Default::default(),
            direct: Mutex::new(None),
        }
    }
    fn resolved(&self) -> Result<&Resolved> {
        if let Some(r) = self.resolution.get() {
            okfarium_core::discovery::check_resolved(&r.root)?;
            return Ok(r);
        }
        let discovery = okfarium_core::discovery::discover(&self.root)?;
        let (root, notice) = discovery.automatic()?;
        Ok(self.resolution.get_or_init(|| Resolved {
            root,
            notice,
            has_markdown: discovery.has_markdown,
        }))
    }
    fn direct(&self) -> Result<Arc<Input>> {
        let mut cell = self.direct.lock().map_err(|_| "Bundle unavailable.")?;
        if let Some(input) = cell.as_ref() {
            return Ok(Arc::clone(input));
        }
        let input = Arc::new(Input::capture(&self.resolved()?.root, today())?);
        *cell = Some(Arc::clone(&input));
        Ok(input)
    }
}
struct State {
    #[cfg(all(any(windows, target_os = "linux"), feature = "sqlite-index"))]
    cache: Option<okfarium_core::cache_runtime::Cache>,
    bundles: Vec<(String, Arc<Bundle>)>,
    saved: bool,
    recent: Mutex<VecDeque<(String, Arc<Bundle>)>>,
    resources: Mutex<VecDeque<GraphAsset>>,
    next: AtomicU64,
}
#[derive(Clone)]
struct Host(Arc<State>);

const TOOLS: [(&str, &str, &[&str], &[&str]); 11] = [
    (
        "list_bundles",
        "List configured bundle IDs and available index state without returning host paths.",
        &[],
        &[],
    ),
    (
        "search",
        "Search a captured bundle by title, path, and keyword.",
        &["bundle", "query", "limit", "generation"],
        &["bundle", "query"],
    ),
    (
        "read_page",
        "Read an exact page inside a captured bundle.",
        &["bundle", "path", "generation"],
        &["bundle", "path"],
    ),
    (
        "validate",
        "Review format and links in a captured bundle.",
        &["bundle", "offset", "limit", "generation"],
        &["bundle"],
    ),
    (
        "maintenance_issues",
        "Page all findings and capture omissions by file. Follow nextOffset until null. Each issue includes a stable ID and repair advice.",
        &["bundle", "offset", "limit", "generation"],
        &["bundle"],
    ),
    (
        "page_facts",
        "Page through captured metadata, current trust and incoming and outgoing link counts.",
        &["bundle", "offset", "limit", "generation"],
        &["bundle"],
    ),
    (
        "bundle_health",
        "Page advisory health findings. Category thresholds are inclusive. Link reason checks are optional.",
        &[
            "bundle",
            "offset",
            "limit",
            "generation",
            "small",
            "large",
            "linkReasons",
            "asOf",
        ],
        &["bundle"],
    ),
    (
        "trace_links",
        "Get paged incoming and outgoing references for one exact path with source lines and excerpts.",
        &[
            "bundle",
            "path",
            "direction",
            "offset",
            "limit",
            "generation",
        ],
        &["bundle", "path"],
    ),
    (
        "graph",
        "Return a session-scoped link to offline graph JSON or HTML.",
        &["bundle", "format", "generation"],
        &["bundle"],
    ),
    (
        "index_status",
        "Show whether the bundle has a saved index without scanning.",
        &["bundle"],
        &["bundle"],
    ),
    (
        "index_refresh",
        "Recheck the source and update the local cache. Never writes to the bundle.",
        &["bundle"],
        &["bundle"],
    ),
];
impl Host {
    // Reauthorize before consulting any cached snapshot, including graph resource links.
    fn shared(&self) -> Result<Vec<(String, PathBuf)>> {
        let result = okfarium_core::saved::shared();
        let allowed = result
            .as_ref()
            .map(|items| {
                items
                    .iter()
                    .map(|(id, _)| id.as_str())
                    .collect::<std::collections::HashSet<_>>()
            })
            .unwrap_or_default();
        self.0
            .recent
            .lock()
            .map_err(|_| "Bundle unavailable.")?
            .retain(|(id, _)| allowed.contains(id.as_str()));
        self.0
            .resources
            .lock()
            .map_err(|_| "Graph cache unavailable.")?
            .retain(|a| allowed.contains(a.owner.as_str()));
        result
    }

    fn saved_bundle(&self, id: &str, root: PathBuf, retain: bool) -> Result<Arc<Bundle>> {
        let mut recent = self.0.recent.lock().map_err(|_| "Bundle unavailable.")?;
        let bundle = if let Some(pos) = recent.iter().position(|(key, _)| key == id) {
            let (_, bundle) = recent.remove(pos).unwrap();
            recent.push_back((id.to_owned(), bundle.clone()));
            bundle
        } else {
            let bundle = Arc::new(Bundle::new(root));
            if retain {
                if recent.len() >= 4 {
                    recent.pop_front();
                }
                recent.push_back((id.to_owned(), bundle.clone()));
            }
            bundle
        };
        Ok(bundle)
    }

    fn list_saved(&self, args: &Map<String, Value>) -> Result<CallToolResult> {
        let number = |key: &str, default: usize| -> Result<usize> {
            match args.get(key) {
                None => Ok(default),
                Some(v) => v
                    .as_u64()
                    .and_then(|n| usize::try_from(n).ok())
                    .ok_or_else(|| format!("Invalid {key}.")),
            }
        };
        let offset = number("offset", 0)?;
        let limit = number("limit", 50)?;
        if !(1..=100).contains(&limit) {
            return Err("Use a listing limit of 1-100.".into());
        }
        let roots = match self.shared() {
            Ok(roots) => roots,
            Err(reason) => {
                return Ok(CallToolResult::structured(
                    json!({"status":"unavailable","error":reason,"bundles":[]}),
                ));
            }
        };
        let total = roots.len();
        let mut rows = Vec::new();
        for (id, root) in roots.into_iter().skip(offset).take(limit) {
            let bundle = self.saved_bundle(&id, root, false)?;
            let row = self
                .bundle_status(&id, &bundle)
                .unwrap_or_else(|error| json!({"id":id,"indexStatus":"unavailable","error":error}));
            rows.push(row)
        }
        let next = offset.saturating_add(limit);
        Ok(CallToolResult::structured(
            json!({"status":if total==0{"empty"}else{"ok"},"bundles":rows,
            "pagination":{"offset":offset,"limit":limit,"total":total,"nextOffset":(next<total).then_some(next)}}),
        ))
    }

    fn indexed(&self) -> bool {
        #[cfg(all(any(windows, target_os = "linux"), feature = "sqlite-index"))]
        {
            self.0.cache.is_some()
        }
        #[cfg(not(all(any(windows, target_os = "linux"), feature = "sqlite-index")))]
        {
            false
        }
    }
    fn bundle_status(&self, id: &str, bundle: &Bundle) -> Result<Value> {
        let Resolved {
            root,
            notice,
            has_markdown,
        } = bundle.resolved()?;
        if self.0.saved && !has_markdown {
            return Err("Selected bundle has no eligible Markdown files.".into());
        }
        let label = root
            .file_name()
            .and_then(|p| p.to_str())
            .unwrap_or("Local bundle");
        let saved_label = || {
            if !self.0.saved {
                return label.to_owned();
            }
            okfarium_core::read_bounded(&root.join("index.md"), 512 * 1024)
                .ok()
                .map(|content| {
                    okfarium_core::page_title(&okfarium_core::File {
                        path: "index.md".into(),
                        content,
                    })
                })
                .filter(|s| s != "index.md")
                .unwrap_or_else(|| label.to_owned())
        };
        #[cfg(all(any(windows, target_os = "linux"), feature = "sqlite-index"))]
        if let Some(cache) = &self.0.cache {
            let store = cache.open(root, false)?;
            let snapshot = match &store {
                Some(store) => store.current()?,
                None => None,
            };

            if let Some(snapshot) = snapshot {
                let title = store.and_then(|s| s.bundle_title(&snapshot.generation).ok().flatten());
                let label = title.as_deref().unwrap_or(label);
                let mut row = serde_json::to_value(snapshot).map_err(|e| e.to_string())?;
                row["id"] = json!(id);
                row["label"] = json!(label);
                row["indexStatus"] = json!("cached");
                row["notice"] = json!(notice);
                row["freshness"] = json!("not-verified");
                return Ok(row);
            }
            return Ok(
                json!({"id":id,"label":saved_label(),"notice":notice,"indexStatus":"not-indexed"}),
            );
        }
        let label = saved_label();
        let cell = bundle.direct.lock().map_err(|_| "Bundle unavailable.")?;
        let Some(input) = cell.as_ref() else {
            return Ok(json!({"id":id,"label":label,"notice":notice,"indexStatus":"disabled"}));
        };
        let mut row = input.snapshot();
        row["label"] = json!(label);
        row["notice"] = json!(notice);
        row["id"] = json!(id);
        row["capture"] = input.capture_receipt();
        Ok(row)
    }

    fn find_tool(
        name: &str,
    ) -> Result<&'static (
        &'static str,
        &'static str,
        &'static [&'static str],
        &'static [&'static str],
    )> {
        TOOLS
            .iter()
            .find(|d| d.0 == name)
            .ok_or_else(|| "Unknown tool.".into())
    }
    fn summarize(&self, name: &str, args: &Map<String, Value>) -> Result<CallToolResult> {
        let (_, _, available, required) = Self::find_tool(name)?;
        if self.0.saved && name == "list_bundles" {
            if args
                .keys()
                .any(|k| !matches!(k.as_str(), "offset" | "limit"))
            {
                return Err("Unknown argument.".into());
            }
            return self.list_saved(args);
        }
        if args.keys().any(|k| !available.contains(&k.as_str())) {
            return Err("Unknown argument.".into());
        }
        if let Some(k) = required.iter().find(|k| !args.contains_key(**k)) {
            return Err(format!("Missing {k}."));
        }
        if name == "list_bundles" {
            let list = self
                .0
                .bundles
                .iter()
                .map(|(id, bundle)| {
                    self.bundle_status(id, bundle).unwrap_or_else(
                        |error| json!({"id":id,"indexStatus":"unavailable","error":error}),
                    )
                })
                .collect::<Vec<_>>();
            return Ok(CallToolResult::structured(json!({"bundles":list})));
        }
        if !self.indexed() && (name.starts_with("index_") || args.contains_key("generation")) {
            return Err("Saved-index operations are unavailable in no-index mode.".into());
        }
        let string = |key: &str, max: usize| -> Result<&str> {
            args.get(key)
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty() && s.encode_utf16().count() <= max)
                .ok_or_else(|| format!("Invalid {key}."))
        };
        let num = |key: &str, min: u64, max: u64| -> Result<Option<usize>> {
            args.get(key)
                .map(|v| {
                    v.as_u64()
                        .filter(|n| (*n >= min) && (*n <= max))
                        .map(|n| n as usize)
                        .ok_or_else(|| format!("Invalid {key}."))
                })
                .transpose()
        };
        let mut opts = okfarium_core::insights::Health::default();
        opts.small = num("small", 0, 10000)?.unwrap_or(opts.small);
        opts.large = num("large", 1, 10000)?.unwrap_or(opts.large);
        if let Some(v) = args.get("linkReasons") {
            opts.reasons = v.as_bool().ok_or("Invalid linkReasons.")?
        }
        opts.validate()?;
        let direction = if args.contains_key("direction") {
            string("direction", 8)?
        } else {
            "both"
        };
        if name == "trace_links" {
            string("path", 512)?;
            if !matches!(direction, "incoming" | "outgoing" | "both") {
                return Err("Invalid direction.".into());
            }
        }
        let analyze = |input: &Input, g: Option<&str>| {
            if name == "trace_links" {
                return okfarium_core::insights::trace(
                    input,
                    g,
                    string("path", 512)?,
                    direction,
                    num("offset", 0, 9_007_199_254_740_991)?.unwrap_or(0),
                    num("limit", 1, 1000)?.unwrap_or(100),
                );
            }
            okfarium_core::insights::report(
                input,
                g,
                (name == "bundle_health").then_some(opts),
                args.contains_key("asOf")
                    .then(|| string("asOf", 64))
                    .transpose()?,
                num("offset", 0, 9_007_199_254_740_991)?.unwrap_or(0),
                Some(num("limit", 1, 1000)?.unwrap_or(100)),
            )
        };
        let b = string("bundle", 512)?;
        let bundle = if self.0.saved {
            let (_, root) = self
                .shared()?
                .into_iter()
                .find(|(id, _)| id == b)
                .ok_or("Unsupported bundle.")?;
            self.saved_bundle(b, root, true)?
        } else {
            self.0
                .bundles
                .iter()
                .find(|(id, _)| id == b)
                .map(|(_, item)| item.clone())
                .ok_or("Unsupported bundle.")?
        };
        if self.0.saved {
            bundle.resolved()?;
        }
        let graph_format = || {
            if args.contains_key("format") {
                string("format", 4)
            } else {
                Ok("json")
            }
        };
        #[cfg(all(any(windows, target_os = "linux"), feature = "sqlite-index"))]
        if let Some(cache) = &self.0.cache {
            if name == "index_status" {
                return Ok(CallToolResult::structured(self.bundle_status(b, &bundle)?));
            }
            // Check arguments before a malformed request can trigger a cold capture.
            match name {
                "search" => {
                    let query = string("query", 180)?;
                    if !query.chars().any(char::is_alphanumeric) {
                        return Err("Search requires at least one word or number.".into());
                    }
                    num("limit", 1, 100)?;
                }
                "read_page" => {
                    string("path", 512)?;
                }
                "validate" | "maintenance_issues" | "page_facts" | "bundle_health"
                | "trace_links" => {
                    num("offset", 0, 9_007_199_254_740_991)?;
                    num("limit", 1, 1000)?;
                }
                "graph" => {
                    if !matches!(graph_format()?, "json" | "html") {
                        return Err("Unsupported graph format.".into());
                    }
                }
                _ => {}
            }
            let pinned = args
                .contains_key("generation")
                .then(|| string("generation", 64))
                .transpose()?;
            if pinned.is_some_and(|g| {
                g.len() != 64
                    || !g
                        .bytes()
                        .all(|x| x.is_ascii_digit() || (b'a'..=b'f').contains(&x))
            }) {
                return Err("Generation must be a lowercase SHA-256 identifier.".into());
            }
            let store = cache
                .open(&bundle.resolved()?.root, pinned.is_none())?
                .ok_or("Index snapshot unavailable.")?;
            if name == "index_refresh" {
                let v = store.refresh(&today())?;
                return Ok(CallToolResult::structured(
                    json!({"capture":store.receipt(Some(&v.snapshot.generation))?.summary(),"snapshot":v.snapshot,"rebuilt":v.built,"freshness":"source-checked"}),
                ));
            }
            let id = match pinned {
                Some(g) => g.to_owned(),
                None => store.ensure(&today())?.snapshot.generation,
            };
            let g = Some(id.as_str());
            let mut value = match name {
                "page_facts" | "bundle_health" | "trace_links" => {
                    analyze(&store.analysis_input(&id)?, g)?
                }
                "search" => store.search(
                    g,
                    string("query", 180)?,
                    num("limit", 1, 100)?.unwrap_or(30),
                )?,
                "read_page" => store.read(g, string("path", 512)?)?,
                "maintenance_issues" => store.maintenance_issues(
                    &id,
                    num("offset", 0, 9_007_199_254_740_991)?.unwrap_or(0),
                    Some(num("limit", 1, 1000)?.unwrap_or(100)),
                )?,
                "validate" => store.review_page(
                    g,
                    num("offset", 0, 9_007_199_254_740_991)?.unwrap_or(0),
                    num("limit", 1, 1000)?.unwrap_or(100),
                )?,
                "graph" => {
                    let mut graph = store.graph(g)?;
                    graph["freshness"] = json!("not-verified");
                    return self.graph_result(b, graph, graph_format()?);
                }
                _ => return Err("Unknown tool.".into()),
            };
            value["freshness"] = json!("not-verified");
            return Ok(CallToolResult::structured(value));
        }
        let input = bundle.direct()?;
        Ok(match name {
            "page_facts" | "bundle_health" | "trace_links" => {
                CallToolResult::structured(analyze(&input, None)?)
            }
            "search" => CallToolResult::structured(
                input.search(string("query", 180)?, num("limit", 1, 100)?.unwrap_or(30))?,
            ),
            "read_page" => CallToolResult::structured(input.read(string("path", 512)?)?),
            "maintenance_issues" => CallToolResult::structured(okfarium_core::maintenance_issues(
                &input,
                num("offset", 0, 9_007_199_254_740_991)?.unwrap_or(0),
                Some(num("limit", 1, 1000)?.unwrap_or(100)),
            )),
            "validate" => {
                let mut working = (*input).clone();
                working.offset = num("offset", 0, 9_007_199_254_740_991)?;
                working.limit = num("limit", 1, 1000)?;
                CallToolResult::structured(inspect(&working).0)
            }
            "graph" => return self.graph_result(b, inspect(&input).1, graph_format()?),
            _ => return Err("Unknown tool.".into()),
        })
    }

    fn graph_result(&self, owner: &str, graph: Value, format: &str) -> Result<CallToolResult> {
        let (text, mime, name) = match format {
            "json" => (graph.to_string(), "application/json", "OKFarium graph JSON"),
            "html" => (graph_html(&graph)?, "text/html", "OKFarium graph HTML"),
            _ => return Err("Unsupported graph format.".into()),
        };
        if text.len() > 8 * 1024 * 1024 {
            return Err("Graph exceeds 8 MiB; use a smaller bundle.".into());
        }
        let uri = format!(
            "okfarium://graph/{}-{}",
            std::process::id(),
            self.0.next.fetch_add(1, Ordering::Relaxed)
        );
        let mut cache = self
            .0
            .resources
            .lock()
            .map_err(|_| "Graph cache is unavailable")?;
        if cache.len() >= 4 {
            cache.pop_front();
        }
        cache.push_back(GraphAsset {
            owner: owner.to_owned(),
            uri: uri.clone(),
            text,
            mime,
        });
        let payload = json!({"snapshot":graph["snapshot"],"conformant":graph["conformant"],"reviewStatus":graph["reviewStatus"],"capture":graph["capture"],"freshness":graph["freshness"],
     "pages":graph["pages"].as_array().map_or(0,Vec::len),"links":graph["links"].as_array().map_or(0,Vec::len),"omittedOccurrences":graph["omittedOccurrences"]});
        let link = serde_json::from_value(
            json!({"type":"resource_link","uri":uri,"name":name,"mimeType":mime}),
        )
        .map_err(|e| e.to_string())?;
        let mut result = CallToolResult::structured(payload);
        result.content.push(link);
        Ok(result)
    }
}
impl ServerHandler for Host {
    fn get_info(&self) -> ServerConfig {
        let mut info = ServerConfig::new(
            ServerCapabilities::builder()
                .enable_tools()
                .enable_resources()
                .build(),
        );
        info.server_info = Implementation::new("okfarium", super::VERSION);
        info
    }
    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> std::result::Result<ListToolsResult, ErrorData> {
        let mut out = vec![];
        for &(name, description, available, required) in &TOOLS {
            if !self.indexed() && name.starts_with("index_") {
                continue;
            }
            let mut props = Map::new();
            if self.0.saved && name == "list_bundles" {
                props.insert("offset".into(), json!({"type":"integer","minimum":0}));
                props.insert(
                    "limit".into(),
                    json!({"type":"integer","minimum":1,"maximum":100}),
                );
            }
            for &field in available {
                if self.0.saved && field == "bundle" {
                    props.insert("bundle".into(),json!({"type":"string","description":"Use a current ID from list_bundles. Desktop sharing can change during this connection."}));
                    continue;
                }
                if !self.indexed() && field == "generation" {
                    continue;
                }
                props.insert(field.into(),match field{
    "small"|"large"=>json!({"type":"integer","minimum":if field=="small"{0}else{1},"maximum":10000}),
    "direction"=>json!({"type":"string","enum":["incoming","outgoing","both"]}),
    "asOf"=>json!({"type":"string","maxLength":64}),
    "linkReasons"=>json!({"type":"boolean"}),
    "bundle"=>json!({"type":"string","enum":self.0.bundles.iter().map(|(id,_)|id).collect::<Vec<_>>()}),
    "query"=>json!({"type":"string","minLength":1,"maxLength":180}),"path"=>json!({"type":"string","minLength":1,"maxLength":512}),
    "generation"=>json!({"type":"string","pattern":"^[0-9a-f]{64}$"}),"format"=>json!({"type":"string","enum":["json","html"]}),"offset"=>json!({"type":"integer","minimum":0}),
    _=>json!({"type":"integer","minimum":1,"maximum":if name=="search"{100}else{1000}}),
   });
            }
            let tool:Tool=serde_json::from_value(json!({"name":name,"description":description,
    "inputSchema":{"type":"object","properties":props,"required":required,"additionalProperties":false},
    "annotations":{"readOnlyHint":name!="index_refresh","destructiveHint":false,"openWorldHint":false}}))
    .map_err(|e|ErrorData::internal_error(e.to_string(),None))?;
            out.push(tool);
        }
        Ok(ListToolsResult::with_all_items(out))
    }
    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _: RequestContext<RoleServer>,
    ) -> std::result::Result<CallToolResponse, ErrorData> {
        let this = self.clone();
        let answer = tokio::task::spawn_blocking(move || {
            this.summarize(&request.name, &request.arguments.unwrap_or_default())
        })
        .await;
        let result = match answer {
            Ok(Ok(result)) => result,
            Ok(Err(e)) => CallToolResult::error(vec![ContentBlock::text(e)]),
            Err(_) => CallToolResult::error(vec![ContentBlock::text("Local tool failed.")]),
        };
        Ok(result.into())
    }
    async fn read_resource(
        &self,
        r: ReadResourceRequestParams,
        _: RequestContext<RoleServer>,
    ) -> std::result::Result<ReadResourceResponse, ErrorData> {
        let allowed = if self.0.saved {
            Some(
                self.shared()
                    .map_err(|_| ErrorData::invalid_params("Saved library unavailable.", None))?,
            )
        } else {
            None
        };
        let cache = self
            .0
            .resources
            .lock()
            .map_err(|_| ErrorData::internal_error("Graph cache is unavailable", None))?;
        let a = cache
            .iter()
            .find(|a| {
                a.uri == r.uri
                    && allowed
                        .as_ref()
                        .is_none_or(|roots| roots.iter().any(|(id, _)| id == &a.owner))
            })
            .ok_or_else(|| ErrorData::invalid_params("Unknown or expired graph resource", None))?;
        let body: ResourceContents =
            serde_json::from_value(json!({"uri":a.uri,"mimeType":a.mime,"text":a.text}))
                .map_err(|e| ErrorData::internal_error(e.to_string(), None))?;
        Ok(ReadResourceResult::new(vec![body]).into())
    }
}
pub async fn serve(roots: Vec<PathBuf>, saved: bool) -> Result<()> {
    let mut bundles = vec![];
    for (i, path) in roots.iter().enumerate() {
        bundles.push((
            format!("bundle-{}", i + 1),
            Arc::new(Bundle::new(
                std::path::absolute(path).map_err(|_| "Invalid bundle folder.")?,
            )),
        ));
    }
    Host(Arc::new(State {
        #[cfg(all(any(windows, target_os = "linux"), feature = "sqlite-index"))]
        cache: okfarium_core::cache_runtime::Cache::from_env()?,
        bundles,
        saved,
        recent: Default::default(),
        resources: Mutex::new(VecDeque::new()),
        next: AtomicU64::new(1),
    }))
    .serve(rmcp::transport::stdio())
    .await
    .map_err(|e| e.to_string())?
    .waiting()
    .await
    .map_err(|e| e.to_string())?;
    Ok(())
}
