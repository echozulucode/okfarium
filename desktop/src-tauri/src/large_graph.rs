//! Deterministic, bounded Desktop viewport over one exact graph generation.
use crate::catalog::Catalog;
use okfarium_core::sqlite_index::graph::{Direction, GraphStore, Manifest};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::State;

type Result<T> = std::result::Result<T, String>;
type Point = [f64; 2];
type Rect = [f64; 4];
type Segment = [f64; 4];

const LAYOUT: &str = "circular-clusters/1";
const TILE_SIZES: [u32; 3] = [256, 512, 1024];
const NODE_LIMIT: usize = 72;
const LINE_LIMIT: usize = 160;
const GROUP_LIMIT: usize = 56;
const TILE_BYTES: usize = 96 * 1024;

#[derive(Clone, Debug, Serialize)]
struct Group {
    key: String,
    bounds: Rect,
    count: usize,
    #[serde(skip)]
    start: usize,
}
#[derive(Clone, Debug, Serialize)]
struct Node {
    path: String,
    title: String,
    point: Point,
}
struct Stroke {
    id: i64,
    kind: u8,
    endpoints: [usize; 2],
    // A loop has several segments; a regular edge uses one.
    parts: Box<[Segment]>,
}
#[derive(Serialize)]
struct Tile {
    key: [u32; 2],
    groups: Vec<usize>,
    nodes: Vec<usize>,
    lines: Vec<(i64, u8, Segment, bool)>,
    omitted: bool,
}
struct Layout {
    generation: String,
    bounds: Rect,
    groups: Vec<Group>,
    nodes: Vec<Node>,
    by_path: HashMap<String, usize>,
    strokes: Vec<Stroke>,
    summaries: Vec<(usize, usize, u8, u32, u32)>,
    overview_groups: usize,
    overview_edges: usize,
    overview_edge_count: usize,
}

#[derive(Default)]
pub(crate) struct Layouts(VecDeque<(PathBuf, Arc<Layout>)>);
impl Layouts {
    fn get(&self, root: &Path, generation: &str) -> Option<Arc<Layout>> {
        self.0
            .iter()
            .find(|(p, l)| p == root && l.generation == generation)
            .map(|(_, l)| Arc::clone(l))
    }
    fn keep(&mut self, root: PathBuf, layout: Arc<Layout>) {
        self.0
            .retain(|(p, l)| !(p == &root && l.generation == layout.generation));
        self.0.push_back((root, layout));
        while self.0.len() > 2 {
            self.0.pop_front();
        }
    }
}

pub(crate) fn store(root: &Path, create: bool) -> Result<GraphStore> {
    #[cfg(any(windows, target_os = "linux"))]
    if let Some(cache) = okfarium_core::cache_runtime::Cache::from_env()? {
        return cache
            .open(root, create)?
            .map(|s| s.exact_graph())
            .ok_or_else(|| "The local graph cache is unavailable.".into());
    }
    let _ = (root, create);
    Err("This bundle needs the shared local index to show its large graph.".into())
}

pub(crate) fn for_each_page(
    store: &GraphStore,
    generation: &str,
    mut visit: impl FnMut(Value),
) -> Result<()> {
    let mut cursor = None;
    loop {
        let page = store
            .pages(generation, cursor.as_deref(), 200)
            .map_err(|e| e.to_string())?;
        for row in page.rows {
            visit(row);
        }
        cursor = page.next_cursor;
        if cursor.is_none() {
            return Ok(());
        }
    }
}

fn category(path: &str) -> &str {
    path.split_once('/').map_or("(root)", |(head, _)| head)
}
fn touch(a: Rect, b: Rect) -> bool {
    a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
}
fn inside(p: Point, r: Rect) -> bool {
    p[0] >= r[0] && p[0] < r[0] + r[2] && p[1] >= r[1] && p[1] < r[1] + r[3]
}
/// Liang-Barsky clipping. A corner-only touch is not a drawn fragment.
fn clip([x, y, x2, y2]: Segment, [rx, ry, w, h]: Rect) -> Option<Segment> {
    let dx = x2 - x;
    let dy = y2 - y;
    let mut lo: f64 = 0.0;
    let mut hi: f64 = 1.0;
    for (p, q) in [
        (-dx, x - rx),
        (dx, rx + w - x),
        (-dy, y - ry),
        (dy, ry + h - y),
    ] {
        if p == 0.0 {
            if q < 0.0 {
                return None;
            }
        } else {
            let t = q / p;
            if p < 0.0 {
                lo = lo.max(t)
            } else {
                hi = hi.min(t)
            }
        }
    }
    if hi - lo <= 1e-10 || (dx == 0.0 && dy == 0.0) {
        return None;
    }
    // A segment collinear with a right/bottom boundary is owned by the
    // adjacent tile only; ordinary crossings retain shared endpoints.
    if (dx == 0.0 && x == rx + w) || (dy == 0.0 && y == ry + h) {
        return None;
    }
    Some([x + lo * dx, y + lo * dy, x + hi * dx, y + hi * dy].map(|v| (v * 100.0).round() / 100.0))
}

fn edge_kind(k: &str) -> u8 {
    match k {
        "evidence" => 1,
        "replacement" => 2,
        "contents" => 3,
        _ => 0,
    }
}
fn kind_filter(k: Option<u8>, actual: u8) -> bool {
    k.is_none_or(|v| v == actual)
}

type Folder = BTreeMap<String, Vec<(String, String)>>;
impl Layout {
    fn load(store: &GraphStore, manifest: &Manifest) -> Result<Self> {
        let g = &manifest.generation;
        let grouped = std::cell::RefCell::new(Folder::new());
        let mut layout = None;
        let mut summaries = BTreeMap::new();
        store
            .visit_topology(
                g,
                |path, title| {
                    grouped
                        .borrow_mut()
                        .entry(category(path).into())
                        .or_default()
                        .push((path.into(), title.into()));
                    Ok(())
                },
                |edge| {
                    let Some(edge) = edge else {
                        layout = Some(Self::pack(g.clone(), grouped.take()));
                        return Ok(());
                    };
                    let layout = layout.as_mut().expect("layout initialized");
                    let (Some(&a), Some(&b)) =
                        (layout.by_path.get(&edge.from), layout.by_path.get(&edge.to))
                    else {
                        return Ok(());
                    };
                    let endpoints = [a, b];
                    let a = layout.nodes[a].point;
                    let b = layout.nodes[b].point;
                    let k = edge_kind(&edge.kind);
                    let parts: Box<[Segment]> = if a == b {
                        let [x, y] = a;
                        Box::new([
                            [x, y, x + 13.0, y - 11.0],
                            [x + 13.0, y - 11.0, x + 13.0, y + 11.0],
                            [x + 13.0, y + 11.0, x, y],
                        ])
                    } else {
                        Box::new([[a[0], a[1], b[0], b[1]]])
                    };
                    layout.strokes.push(Stroke {
                        id: edge.id,
                        kind: k,
                        endpoints,
                        parts,
                    });
                    let from = layout
                        .groups
                        .binary_search_by(|r| r.key.as_str().cmp(category(&edge.from)))
                        .expect("group");
                    let to = layout
                        .groups
                        .binary_search_by(|r| r.key.as_str().cmp(category(&edge.to)))
                        .expect("group");
                    let totals = summaries.entry((from, to, k)).or_insert((0u32, 0u32));
                    totals.0 += 1;
                    totals.1 += edge.occurrences;
                    Ok(())
                },
            )
            .map_err(|e| e.to_string())?;
        let mut layout = layout.ok_or("Graph topology was not initialized.")?;
        if layout.nodes.len() != manifest.concepts as usize {
            return Err("Could not reconcile the exact graph concept count.".into());
        }
        if layout.strokes.len() != manifest.concept_edges as usize {
            return Err("Could not reconcile the exact graph edge count.".into());
        }
        layout.overview_edge_count = summaries.iter().filter(|((a, b, _), _)| a != b).count();
        let mut summaries: Vec<_> = summaries
            .into_iter()
            .filter_map(|((a, b, k), (n, o))| {
                (a != b && a < layout.overview_groups && b < layout.overview_groups)
                    .then_some((a, b, k, n, o))
            })
            .collect();
        summaries.sort_unstable_by_key(|(a, b, k, n, _)| (std::cmp::Reverse(*n), *a, *b, *k));
        summaries.truncate(300);
        layout.overview_edges = summaries.len();
        layout.summaries = summaries;
        Ok(layout)
    }

    fn pack(generation: String, mut folders: Folder) -> Self {
        const GAP: f64 = 36.0;
        let diameter =
            |n: usize| 2.0 * (17.0 * (n.saturating_sub(1) as f64).sqrt() + 22.0).max(58.0);
        let area: f64 = folders
            .values()
            .map(|vs| {
                let d = diameter(vs.len()) + GAP;
                d * d
            })
            .sum();
        let row_width = (area.sqrt() * 1.55).max(500.0);
        let (mut x, mut y, mut row, mut width) = (GAP, GAP, 0.0f64, 0.0f64);
        let mut groups = Vec::new();
        let mut nodes = Vec::new();
        let mut by_path = HashMap::new();
        let mut row_index = 0;
        for (key, items) in &mut folders {
            items.sort_unstable_by(|a, b| a.0.cmp(&b.0));
            let w = diameter(items.len());
            let h = w;
            if x > GAP && x + w > row_width {
                y += row + GAP;
                row_index += 1;
                x = GAP + (row_index % 2) as f64 * 55.0;
                row = 0.0;
            }
            groups.push(Group {
                key: key.clone(),
                bounds: [x, y, w, h],
                count: items.len(),
                start: nodes.len(),
            });
            for (i, (path, title)) in items.drain(..).enumerate() {
                // Golden-angle packing keeps a stable center and fills the disk, not its box.
                let angle = i as f64 * 2.399_963_229_728_653;
                let radius = 17.0 * (i as f64).sqrt();
                let point = [
                    x + w * 0.5 + radius * angle.cos(),
                    y + h * 0.5 + radius * angle.sin(),
                ];
                by_path.insert(path.clone(), nodes.len());
                nodes.push(Node { path, title, point });
            }
            width = width.max(x + w + GAP);
            x += w + GAP;
            row = row.max(h);
        }
        let overview_groups = groups.len().min(320);
        Self {
            generation,
            bounds: [0.0, 0.0, width.max(1.0), y + row + GAP],
            groups,
            nodes,
            by_path,
            overview_groups,
            overview_edges: 0,
            overview_edge_count: 0,
            strokes: Vec::new(),
            summaries: Vec::new(),
        }
    }

    fn tile(
        &self,
        key: [u32; 2],
        size: u32,
        kind: Option<u8>,
        selected: Option<i64>,
        focus: Option<usize>,
    ) -> Tile {
        let size = f64::from(size);
        let rect = [
            f64::from(key[0]) * size,
            f64::from(key[1]) * size,
            size,
            size,
        ];
        let mut out = Tile {
            key,
            groups: Vec::new(),
            nodes: Vec::new(),
            lines: Vec::new(),
            omitted: false,
        };
        for (i, _) in self
            .groups
            .iter()
            .enumerate()
            .filter(|(_, g)| touch(g.bounds, rect))
        {
            if out.groups.len() == GROUP_LIMIT {
                out.omitted = true;
                break;
            }
            out.groups.push(i);
        }
        for (i, _) in self
            .nodes
            .iter()
            .enumerate()
            .filter(|(_, n)| inside(n.point, rect))
        {
            if out.nodes.len() == NODE_LIMIT {
                out.omitted = true;
                break;
            }
            out.nodes.push(i);
        }
        let related = |s: &Stroke| focus.is_some_and(|i| s.endpoints.contains(&i));
        let all = self
            .strokes
            .iter()
            .filter(|s| kind_filter(kind, s.kind) && Some(s.id) != selected);
        let priority = selected
            .and_then(|id| self.strokes.binary_search_by_key(&id, |e| e.id).ok())
            .map(|i| &self.strokes[i]);
        let nearby = all.clone().filter(|s| related(s));
        for stroke in priority
            .into_iter()
            .chain(nearby)
            .chain(all.filter(|s| !related(s)))
        {
            for piece in stroke.parts.iter().filter_map(|&s| clip(s, rect)) {
                if out.lines.len() == LINE_LIMIT {
                    out.omitted = true;
                    return out;
                }
                out.lines
                    .push((stroke.id, stroke.kind, piece, related(stroke)));
            }
        }
        out
    }

    fn encode_tile(&self, mut tile: Tile) -> Result<Value> {
        loop {
            let value = json!({"key":tile.key,
                "groups":tile.groups.iter().map(|&i|&self.groups[i]).collect::<Vec<_>>(),
                "nodes":tile.nodes.iter().map(|&i|&self.nodes[i]).collect::<Vec<_>>(),
                "lines":tile.lines,"limited":tile.omitted});
            if serde_json::to_vec(&value).map_err(|e| e.to_string())?.len() <= TILE_BYTES {
                return Ok(value);
            }
            tile.omitted = true;
            if !tile.nodes.is_empty() {
                tile.nodes.truncate(tile.nodes.len() / 2)
            } else if !tile.groups.is_empty() {
                tile.groups.truncate(tile.groups.len() / 2)
            } else {
                return Err("Viewport tile exceeded its payload budget.".into());
            }
        }
    }
}

// Paging is independent of the canvas overview cap. Both record count and IPC bytes
// are bounded, and the caller binds every request to its published generation.
fn bounded_map_page<T: Serialize>(rows: &[T], offset: usize, batch: usize) -> Result<Value> {
    if offset > rows.len() {
        return Err("Invalid group map offset.".into());
    }
    let mut count = (rows.len() - offset).min(batch);
    loop {
        let end = offset + count;
        let value = json!({"rows": &rows[offset..end], "total": rows.len(),
            "nextOffset": (end < rows.len()).then_some(end)});
        if serde_json::to_vec(&value).map_err(|e| e.to_string())?.len() <= TILE_BYTES {
            return Ok(value);
        }
        if count <= 1 {
            return Err("A group map entry exceeded its payload budget.".into());
        }
        count /= 2;
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "op",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Query {
    Tiles {
        level: usize,
        keys: Vec<[u32; 2]>,
        kind: Option<u8>,
        selected: Option<i64>,
        focus: Option<String>,
    },
    MapGroups {
        offset: usize,
    },
    MapPages {
        group: String,
        offset: usize,
    },
    Find {
        query: String,
    },
    Neighbors {
        path: String,
        direction: Direction,
        cursor: Option<String>,
    },
    Evidence {
        edge: i64,
        cursor: Option<String>,
    },
}

async fn background<T: Send + 'static>(
    run: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(run)
        .await
        .map_err(|e| e.to_string())?
}

pub(crate) fn prepare(root: &Path, refresh: bool, layouts: &Mutex<Layouts>) -> Result<Value> {
    let store = store(root, true)?;
    let manifest = if refresh {
        store.refresh(&okfarium_core::today(), || Ok(()))?
    } else {
        store.ensure(&okfarium_core::today())?
    }
    .manifest;
    let cached = layouts
        .lock()
        .map_err(|_| "Graph view is unavailable.")?
        .get(root, &manifest.generation);
    let layout = if let Some(layout) = cached {
        layout
    } else {
        let layout = Arc::new(Layout::load(&store, &manifest)?);
        layouts
            .lock()
            .map_err(|_| "Graph view is unavailable.")?
            .keep(root.to_owned(), Arc::clone(&layout));
        layout
    };
    Ok(
        json!({"schemaVersion":"okfarium-tiled/1","categories":store.category_titles(&manifest.generation).map_err(|e|e.to_string())?,"layout":LAYOUT,"generation":layout.generation,
        "bounds":layout.bounds,"groups":&layout.groups[..layout.overview_groups],
        "totalGroups":layout.groups.len(),"summaries":layout.summaries,
        "overviewEdgeCount":layout.overview_edge_count,"overviewDrawn":layout.overview_edges,
        "tileSizes":TILE_SIZES,"counts":manifest}),
    )
}

#[tauri::command]
pub(crate) async fn refresh_tiled_graph(
    app: tauri::AppHandle,
    state: State<'_, Mutex<Catalog>>,
    repo_id: usize,
) -> Result<Value> {
    use tauri::Manager;
    let root = state
        .lock()
        .map_err(|_| "Bundle catalog is unavailable.")?
        .root(repo_id)?;
    background(move || prepare(&root, true, &app.state::<Mutex<Layouts>>())).await
}

#[tauri::command]
pub(crate) async fn tiled_graph_query(
    state: State<'_, Mutex<Catalog>>,
    layouts: State<'_, Mutex<Layouts>>,
    repo_id: usize,
    generation: String,
    request: Query,
) -> Result<Value> {
    let root = state
        .lock()
        .map_err(|_| "Bundle catalog is unavailable.")?
        .root(repo_id)?;
    let layout = layouts
        .lock()
        .map_err(|_| "Graph view is unavailable.")?
        .get(&root, &generation);
    background(move||{
        let layout=layout.ok_or("This graph view expired. Reopen Full Graph.")?;
        match request {
            Query::Tiles{level,keys,kind,selected,focus}=>{
                let size=*TILE_SIZES.get(level).ok_or("Invalid graph tile level.")?;
                if keys.is_empty()||keys.len()>8 || kind.is_some_and(|k|k>3) {
                    return Err("Request up to eight graph tiles at a time.".into());
                }
                let focus=focus.as_ref().and_then(|p|layout.by_path.get(p)).copied();
                let mut tiles=Vec::new();
                for key in keys {
                    if key.iter().any(|&k|k>1024) {return Err("Graph tile is out of bounds.".into())}
                    tiles.push(layout.encode_tile(layout.tile(key,size,kind,selected,focus))?);
                }
                Ok(json!({"tiles":tiles}))
            }
            Query::MapGroups{offset}=>bounded_map_page(&layout.groups, offset, 144),
            Query::MapPages{group,offset}=>{
                let i=layout.groups.binary_search_by(|g|g.key.as_str().cmp(&group))
                    .map_err(|_|"Group not found in this bundle.")?;
                let g=&layout.groups[i];
                bounded_map_page(&layout.nodes[g.start..g.start+g.count], offset, 48)
            }
            Query::Find{query}=>{
                if query.chars().count()>160 {return Err("Use up to 160 characters.".into());}
                let q=query.trim().to_lowercase();
                let words:Vec<_>=q.split_whitespace().take(12).collect();
                if words.is_empty(){return Ok(json!({"total":0,"hits":[]}))}
                let mut hits=layout.nodes.iter().filter_map(|n|{
                    let title=n.title.to_lowercase();let path=n.path.to_lowercase();
                    words.iter().all(|w|title.contains(w)||path.contains(w)).then_some((title==q,title.starts_with(&q),n))
                }).collect::<Vec<_>>();
                hits.sort_unstable_by(|(a,b,c),(d,e,f)|d.cmp(a).then(e.cmp(b)).then(c.path.cmp(&f.path)));
                Ok(json!({"total":hits.len(),"hits":hits.iter().take(40).map(|(_,_,n)|*n).collect::<Vec<_>>()}))
            }
            Query::Neighbors{path,direction,cursor}=>{
                let store=store(&root,false)?;
                let page=store.neighbors(&generation,&path,direction,cursor.as_deref(),24).map_err(|e|e.to_string())?;
                let rows=page.rows.iter().map(|edge|{
                    let other=if direction==Direction::Incoming{&edge.from}else{&edge.to};
                    let related=layout.by_path.get(other).map(|&i|&layout.nodes[i].title);
                    json!({"id":edge.id,"from":edge.from,"to":edge.to,"kind":edge.kind,
                        "occurrences":edge.occurrences,"relatedTitle":related})
                }).collect::<Vec<_>>();
                Ok(json!({"generation":page.generation,"rows":rows,"nextCursor":page.next_cursor}))
            }
            Query::Evidence{edge,cursor}=>{
                let store=store(&root,false)?;
                let page=store.evidence(&generation,edge,cursor.as_deref(),12).map_err(|e|e.to_string())?;
                let edge=store.edge(&generation,edge).map_err(|e|e.to_string())?
                    .ok_or("Link not found in this graph.")?;
                Ok(json!({"generation":page.generation,"rows":page.rows,"nextCursor":page.next_cursor,"edge":edge}))
            }
        }
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn offscreen_bridge_and_reentry_clip_without_duplicate_identity() {
        let a = [0., 0., 1., 1.];
        let b = [1., 0., 1., 1.];
        let stroke = [-1., 0.5, 3., 0.5];
        assert_eq!(clip(stroke, a), Some([0., 0.5, 1., 0.5]));
        assert_eq!(clip(stroke, b), Some([1., 0.5, 2., 0.5]));
        assert!(clip([-1., 0.4, 0.4, 2.], a).is_none());
        assert!(clip([-1., 1., 0., 0.], a).is_none());
        assert!(clip([1., 0., 1., 1.], a).is_none());
        let route = [
            [-1., 0.2, 0.5, 0.2],
            [0.5, 0.2, 2., 0.2],
            [2., 0.2, 2., 0.8],
            [2., 0.8, 0.5, 0.8],
            [0.5, 0.8, -1., 0.8],
        ];
        let parts = route
            .into_iter()
            .filter_map(|s| clip(s, a))
            .collect::<Vec<_>>();
        assert_eq!(parts.len(), 4);
        assert_ne!(parts[1][2..], parts[2][..2]);
        let mut layout = Layout::pack("a".into(), BTreeMap::new());
        layout.strokes.push(Stroke {
            id: 42,
            kind: 0,
            endpoints: [0, 0],
            parts: Box::new([[-100., 50., 700., 50.]]),
        });
        let one = layout.tile([0, 0], 256, None, None, None);
        let two = layout.tile([1, 0], 256, None, None, None);
        assert_eq!(one.lines[0].0, two.lines[0].0);
        assert_eq!(one.lines[0].2[2..], two.lines[0].2[..2]);
    }
    #[test]
    fn flat_hotspot_has_deterministic_coordinates_and_bounded_tile() {
        let items = (0..2400)
            .map(|i| (format!("flat/p{i:04}.md"), "x".repeat(200)))
            .collect::<Vec<_>>();
        let folders = BTreeMap::from([("flat".into(), items)]);
        let mut l = Layout::pack("a".into(), folders.clone());
        let l2 = Layout::pack("a".into(), folders);
        assert_eq!(
            l.nodes.last().unwrap().point,
            l2.nodes.last().unwrap().point
        );
        for id in 1..=1800 {
            l.strokes.push(Stroke {
                id,
                kind: 0,
                endpoints: [0, 0],
                parts: Box::new([[0., 50., 1200., 50.]]),
            });
        }
        let tile = l.tile([0, 0], 1024, None, Some(1800), None);
        assert!(tile.omitted);
        assert_eq!(tile.lines.len(), LINE_LIMIT);
        assert_eq!(tile.lines[0].0, 1800);
        let v = l.encode_tile(tile).unwrap();
        assert!(serde_json::to_vec(&v).unwrap().len() <= TILE_BYTES);
    }
}
