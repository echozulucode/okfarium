//! One ordering and one ID scheme across saved and direct reports.
use crate::{CaptureOmission, Input, hash, review::inspect_for_index};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};

pub fn maintenance_issues(input: &Input, offset: usize, limit: Option<usize>) -> Value {
    let (report, _) = inspect_for_index(input);
    let omitted = input
        .capture
        .as_ref()
        .map(|r| r.omissions())
        .unwrap_or_default();
    from_review(report, omitted, offset, limit)
}

fn advice(reason: &str) -> &'static str {
    match reason {
        "invalid-markdown-encoding" => "Verify the original encoding and save the page as UTF-8.",
        "markdown-size-limit" => {
            "Split the page into files of at most 512 KiB and update incoming links."
        }
        "indirect-entry" => "Replace the link with approved regular content inside the bundle.",
        "not-regular-markdown" => "Provide a regular Markdown file.",
        _ => "Check permissions and the relative path, then retry capture.",
    }
}

pub(crate) fn from_review(
    mut report: Value,
    omitted: &[CaptureOmission],
    offset: usize,
    limit: Option<usize>,
) -> Value {
    let mut entries = report["diagnostics"]
        .as_array_mut()
        .map(std::mem::take)
        .unwrap_or_default();
    let findings = entries.len();
    for item in omitted {
        entries.push(json!({"path":item.path,"ruleId":format!("capture.{}",item.reason),
            "category":"capture","severity":"warning","message":format!("Entry omitted ({})",item.reason),
            "reason":item.reason,"remediation":advice(&item.reason)}));
    }
    // Preserve the review's line/rule ordering within each file.
    entries.sort_by(|a, b| a["path"].as_str().cmp(&b["path"].as_str()));
    let total = entries.len();
    let limit = limit.unwrap_or(total);
    let end = offset.saturating_add(limit);
    let mut files: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    let mut occurrences = HashMap::new();
    for (i, mut issue) in entries.into_iter().take(end).enumerate() {
        let path = issue["path"].as_str().unwrap().to_owned();
        // Lines can move and evaluation dates change. Distinguish repeated evidence by ordinal.
        let message = issue["message"].as_str().unwrap_or_default();
        let evidence = if issue["ruleId"] == "okf.freshness.stale" {
            ""
        } else {
            message
        };
        let key = json!([path, issue["ruleId"], issue["field"], evidence]).to_string();
        let ordinal = occurrences.entry(key.clone()).or_insert(0usize);
        *ordinal += 1;
        if i < offset {
            continue;
        }
        issue["id"] = json!(hash(format!("{key}#{ordinal}").as_bytes()));
        if issue.get("line").is_none() {
            issue["line"] = Value::Null
        }
        files.entry(path).or_default().push(issue);
    }
    let mut snapshot = report["snapshot"].take();
    snapshot["captureDigest"] = json!(hash(
        &serde_json::to_vec(&(&snapshot["digest"], omitted)).unwrap()
    ));
    json!({"schemaVersion":"okf-maintenance/1","snapshot":snapshot,"asOf":report["asOf"],
        "reviewStatus":report["reviewStatus"],"conformant":report["conformant"],
        "captureStatus":report["capture"]["status"],"omittedCount":omitted.len(),
        "findingCount":findings,"files":files,
        "pagination":{"offset":offset,"limit":limit,"total":total,"nextOffset":(end<total).then_some(end)}})
}
