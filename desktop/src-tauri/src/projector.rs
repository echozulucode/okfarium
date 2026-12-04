use serde_json::Value;

pub fn project(mut snapshot: Value) -> Result<Value, String> {
    snapshot["asOf"] = Value::String(okfarium_core::today());
    let input: okfarium_core::Input =
        serde_json::from_value(snapshot).map_err(|e| e.to_string())?;
    let (_, graph) = okfarium_core::inspect(&input.checked()?);
    crate::catalog::validate_graph(graph)
}
