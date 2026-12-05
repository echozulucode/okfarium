use serde_json::Value;

pub fn project(input: okfarium_core::Input) -> Result<Value, String> {
    let (_, graph) = okfarium_core::inspect(&input.checked()?);
    crate::catalog::validate_graph(graph)
}
