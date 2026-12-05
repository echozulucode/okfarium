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
    uri: String,
    text: String,
    mime: &'static str,
}
struct State {
    bundles: Vec<(String, Input)>,
    resources: Mutex<VecDeque<GraphAsset>>,
    next: AtomicU64,
}
#[derive(Clone)]
struct Host(Arc<State>);

const TOOLS: [(&str, &str, &[&str], &[&str]); 5] = [
    (
        "list_bundles",
        "List configured captured bundle IDs without returning host paths.",
        &[],
        &[],
    ),
    (
        "search",
        "Search a captured bundle by title, path, and keyword.",
        &["bundle", "query", "limit"],
        &["bundle", "query"],
    ),
    (
        "read_page",
        "Read an exact page inside a captured bundle.",
        &["bundle", "path"],
        &["bundle", "path"],
    ),
    (
        "validate",
        "Review format and links in a captured bundle.",
        &["bundle", "offset", "limit"],
        &["bundle"],
    ),
    (
        "graph",
        "Return a session-scoped link to offline graph JSON or HTML.",
        &["bundle", "format"],
        &["bundle"],
    ),
];
impl Host {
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
                .map(|(id, input)| {
                    let mut s = input.snapshot();
                    s["id"] = json!(id);
                    s["capture"] = input.capture_receipt();
                    s
                })
                .collect::<Vec<_>>();
            return Ok(CallToolResult::structured(json!({"bundles":list})));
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
        let b = string("bundle", 512)?;
        let input = self
            .0
            .bundles
            .iter()
            .find(|(id, _)| id == b)
            .map(|(_, s)| s)
            .ok_or("Unsupported bundle.")?;
        Ok(match name {
            "search" => CallToolResult::structured(
                input.search(string("query", 180)?, num("limit", 1, 100)?.unwrap_or(30))?,
            ),
            "read_page" => CallToolResult::structured(input.read(string("path", 512)?)?),
            "validate" => {
                let mut working = input.clone();
                working.offset = num("offset", 0, 9_007_199_254_740_991)?;
                working.limit = num("limit", 1, 1000)?;
                CallToolResult::structured(inspect(&working).0)
            }
            "graph" => {
                let format = if args.contains_key("format") {
                    string("format", 4)?
                } else {
                    "json"
                };
                let (_, graph) = inspect(input);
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
                    uri: uri.clone(),
                    text,
                    mime,
                });
                let payload = json!({"snapshot":graph["snapshot"],"conformant":graph["conformant"],"reviewStatus":graph["reviewStatus"],"capture":graph["capture"],
     "pages":graph["pages"].as_array().map_or(0,Vec::len),"links":graph["links"].as_array().map_or(0,Vec::len),"omittedOccurrences":graph["omittedOccurrences"]});
                let link = serde_json::from_value(
                    json!({"type":"resource_link","uri":uri,"name":name,"mimeType":mime}),
                )
                .map_err(|e| e.to_string())?;
                let mut result = CallToolResult::structured(payload);
                result.content.push(link);
                result
            }
            _ => return Err("Unknown tool.".into()),
        })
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
            let mut props = Map::new();
            for &field in available {
                props.insert(field.into(),match field{
    "bundle"=>json!({"type":"string","enum":self.0.bundles.iter().map(|(id,_)|id).collect::<Vec<_>>()}),
    "query"=>json!({"type":"string","minLength":1,"maxLength":180}),"path"=>json!({"type":"string","minLength":1,"maxLength":512}),
    "format"=>json!({"type":"string","enum":["json","html"]}),"offset"=>json!({"type":"integer","minimum":0}),
    _=>json!({"type":"integer","minimum":1,"maximum":if name=="search"{100}else{1000}}),
   });
            }
            let tool:Tool=serde_json::from_value(json!({"name":name,"description":description,
    "inputSchema":{"type":"object","properties":props,"required":required,"additionalProperties":false},
    "annotations":{"readOnlyHint":true,"destructiveHint":false,"openWorldHint":false}}))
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
        let cache = self
            .0
            .resources
            .lock()
            .map_err(|_| ErrorData::internal_error("Graph cache is unavailable", None))?;
        let a = cache
            .iter()
            .find(|a| a.uri == r.uri)
            .ok_or_else(|| ErrorData::invalid_params("Unknown or expired graph resource", None))?;
        let body: ResourceContents =
            serde_json::from_value(json!({"uri":a.uri,"mimeType":a.mime,"text":a.text}))
                .map_err(|e| ErrorData::internal_error(e.to_string(), None))?;
        Ok(ReadResourceResult::new(vec![body]).into())
    }
}
pub async fn serve(roots: Vec<PathBuf>) -> Result<()> {
    let mut bundles = vec![];
    for (i, path) in roots.iter().enumerate() {
        bundles.push((format!("bundle-{}", i + 1), Input::capture(path, today())?));
    }
    Host(Arc::new(State {
        bundles,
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
