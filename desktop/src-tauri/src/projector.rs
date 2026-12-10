use serde_json::Value;

pub fn project(input: okfarium_core::Input) -> Result<Value, String> {
    let (_, graph) = okfarium_core::inspect(&input.checked()?);
    Ok(graph)
}
