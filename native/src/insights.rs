//! Read-only reports. Traverse resolved occurrences without the visualization's link cap.
use crate::{
    Input, Result, instant,
    review::{ProjectionPolicy, valid_actor},
};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet};

#[derive(Clone, Copy)]
pub struct Health {
    pub small: usize,
    pub large: usize,
    pub reasons: bool,
}
impl Default for Health {
    fn default() -> Self {
        Self {
            small: 2,
            large: 50,
            reasons: false,
        }
    }
}
impl Health {
    pub fn validate(&self) -> Result<()> {
        if self.small >= self.large || self.large > 10000 {
            return Err("Use 0 <= small < large <= 10000.".into());
        }
        Ok(())
    }
}

// OKF 0.3 section 5.3. Keep historical checks, but never promote them to current evidence.
fn trust(fm: &Value) -> (&'static str, Option<&str>) {
    let generated = fm.get("generated");
    let revision = fm["generated"]["at"]
        .as_str()
        .filter(|s| s.len() > 10)
        .and_then(instant);
    let verified = &fm["verified"];
    let events = verified
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_else(|| std::slice::from_ref(verified));
    let mut best = None;
    for event in events {
        let Some(at) = event["at"].as_str().filter(|s| s.len() > 10) else {
            continue;
        };
        let Some(time) = instant(at) else { continue };
        if !valid_actor(&event["by"], true)
            || generated.is_some() && revision.is_none_or(|t| time < t)
        {
            continue;
        }
        let human = event["by"]
            .as_str()
            .is_some_and(|s| s.starts_with("human:"));
        best = best.max(Some((human, time, at)));
    }
    match best {
        Some((true, _, date)) => ("human-reviewed", Some(date)),
        Some((false, _, date)) => ("machine-confirmed", Some(date)),
        None => ("unverified", None),
    }
}

pub fn page(
    input: &Input,
    generation: Option<&str>,
    mut rows: Vec<Value>,
    offset: usize,
    limit: Option<usize>,
) -> Result<Value> {
    if limit.is_some_and(|n| !(1..=1000).contains(&n)) {
        return Err("Use a page limit of 1-1000.".into());
    }
    let mut snapshot = input.snapshot();
    if let Some(g) = generation {
        snapshot["generation"] = json!(g)
    }
    let total = rows.len();
    let limit = limit.unwrap_or(total);
    let end = offset.saturating_add(limit);
    rows.truncate(end);
    let results = rows.into_iter().skip(offset).collect::<Vec<_>>();
    Ok(
        json!({"snapshot":snapshot,"asOf":input.as_of,"capture":input.capture_receipt(),"results":results,
        "pagination":{"offset":offset,"limit":limit,"total":total,"nextOffset":(end<total).then_some(end)}}),
    )
}

fn policy(input: &Input) -> ProjectionPolicy {
    ProjectionPolicy::new(
        input
            .files
            .iter()
            .find(|f| f.path == "index.md")
            .map(|f| f.content.as_str()),
    )
}

pub fn report(
    input: &Input,
    generation: Option<&str>,
    health: Option<Health>,
    as_of: Option<&str>,
    offset: usize,
    limit: Option<usize>,
) -> Result<Value> {
    if let Some(opts) = health {
        opts.validate()?
    }
    let as_of = as_of.unwrap_or(&input.as_of);
    let now = instant(as_of).ok_or("Use an ISO evaluation date or timestamp.")?;
    let policy = policy(input);
    let targets = input
        .files
        .iter()
        .map(|f| f.path.as_str())
        .collect::<HashSet<_>>();
    let mut incoming = BTreeMap::<String, usize>::new();
    let mut categories = BTreeMap::<&str, usize>::new();
    let mut authored = HashSet::new();
    let mut rows = vec![];
    let mut issues = vec![];
    for file in &input.files {
        let path = file.path.as_str();
        let source = policy.source(path, &file.content);
        let fm = source.metadata();
        let mut fact=source.page().unwrap_or_else(||json!({"path":path,"title":crate::page_title(file),"type":null,"kind":if path.rsplit('/').next()==Some("log.md"){"log"}else{"markdown"}}));
        let category = path.split_once('/').map_or("(root)", |x| x.0);
        let concept = fact["kind"] == "concept";
        let (tier, date) = trust(fm);
        let stale = fm["stale_after"]
            .as_str()
            .and_then(instant)
            .is_some_and(|t| now >= t);
        let mut outgoing = 0;
        let mut lines = None;
        source.references(&targets,|link|{
            if let Some((to,_,line,field))=link{
                outgoing+=1;
                *incoming.entry(to.to_owned()).or_default()+=1;
                if concept && path!=to{authored.insert(to.to_owned());}
                if health.is_some_and(|h|h.reasons) && concept && field.is_none(){
                    let text=lines.get_or_insert_with(||file.content.lines().collect::<Vec<_>>()).get(line.saturating_sub(1)).copied().unwrap_or_default();
                    if !text.rsplit_once(')').is_some_and(|(_,after)|after.chars().any(char::is_alphanumeric)){
                        issues.push(json!({"ruleId":"health.link_reason","path":path,"line":line,"target":to}));
                    }
                }
            }
            Ok(())
        },||{})?;
        fact["category"] = json!(category);
        fact["tags"] = fm.get("tags").cloned().unwrap_or(json!([]));
        fact["status"] = fm["status"].clone();
        fact["reviewDate"] = json!(date);
        fact["trustTier"] = if concept { json!(tier) } else { Value::Null };
        fact["staleAfter"] = fm["stale_after"].clone();
        fact["stale"] = json!(stale);
        fact["outgoing"] = json!(outgoing);
        if concept {
            *categories.entry(category).or_default() += 1;
            if health.is_some() {
                for (flag, rule) in [
                    (stale, "health.stale"),
                    (tier == "unverified", "health.unverified"),
                    (fm["status"] == "draft", "health.draft"),
                ] {
                    if flag {
                        issues.push(json!({"path":path,"ruleId":rule}));
                    }
                }
            }
        } else if fact["kind"] == "index" && category != "(root)" {
            categories.entry(category).or_default();
        }
        rows.push(fact);
    }
    for row in &mut rows {
        let path = row["path"].as_str().unwrap();
        if health.is_some() && row["kind"] == "concept" && !authored.contains(path) {
            issues.push(json!({"path":path,"ruleId":"health.orphan"}));
        }
        row["incoming"] = json!(incoming.get(path).copied().unwrap_or(0));
    }
    if let Some(opts) = health {
        for (category, count) in categories {
            if count <= opts.small || count >= opts.large {
                issues.push(json!({"category":category,"conceptCount":count,"ruleId":if count<=opts.small{"health.small_category"}else{"health.large_category"}}));
            }
        }
        let mut result = page(input, generation, issues, offset, limit)?;
        result["asOf"] = json!(as_of);
        result["schemaVersion"] = json!("okf-health/1");
        result["thresholds"] = json!({"smallAtMost":opts.small,"largeAtLeast":opts.large,"staleOnOrBefore":as_of,"checkLinkReasons":opts.reasons,"orphan":"no incoming links from other concepts"});
        result["advisoryOnly"] = json!(true);
        Ok(result)
    } else {
        let mut result = page(input, generation, rows, offset, limit)?;
        result["asOf"] = json!(as_of);
        result["schemaVersion"] = json!("okf-page-facts/1");
        Ok(result)
    }
}

/// Scan actual references so the graph export's occurrence cap never hides a neighbor.
/// Only store source excerpts for the requested window.
pub fn trace(
    input: &Input,
    generation: Option<&str>,
    path: &str,
    direction: &str,
    offset: usize,
    limit: usize,
) -> Result<Value> {
    if !matches!(direction, "incoming" | "outgoing" | "both") || !(1..=1000).contains(&limit) {
        return Err("Use incoming, outgoing or both and a limit of 1-1000.".into());
    }
    let targets = input
        .files
        .iter()
        .map(|f| f.path.as_str())
        .collect::<HashSet<_>>();
    if !targets.contains(path) {
        return Err("Page not found in captured bundle.".into());
    }
    let policy = policy(input);
    let mut results = Vec::new();
    let mut total = 0usize;
    for file in &input.files {
        let from = file.path.as_str();
        if direction == "outgoing" && from != path {
            continue;
        }
        let source = policy.source(from, &file.content);
        let mut lines = None;
        source.references(&targets,|link|{
            let Some((to,kind,line,field))=link else{return Ok(())};
            let incoming=to==path;
            let outgoing=from==path;
            if !(incoming && direction!="outgoing" || outgoing && direction!="incoming"){return Ok(())}
            total+=1;
            if total<=offset || results.len()==limit{return Ok(())}
            let excerpt=lines.get_or_insert_with(||file.content.lines().collect::<Vec<_>>()).get(line.saturating_sub(1)).copied().unwrap_or_default();
            let side=if incoming && outgoing{"self"}else if incoming{"incoming"}else{"outgoing"};
            results.push(json!({"direction":side,"from":from,"to":to,"line":line,"kind":kind,"field":field,
                "excerpt":crate::clip(excerpt,512),"excerptTruncated":excerpt.encode_utf16().count()>512}));
            Ok(())
        },||{})?;
    }
    let mut snapshot = input.snapshot();
    if let Some(g) = generation {
        snapshot["generation"] = json!(g)
    }
    let end = offset.saturating_add(limit);
    Ok(
        json!({"schemaVersion":"okf-links/1","snapshot":snapshot,"capture":input.capture_receipt(),
        "path":path,"direction":direction,"results":results,
        "pagination":{"offset":offset,"limit":limit,"total":total,"nextOffset":(end<total).then_some(end)}}),
    )
}
