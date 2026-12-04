use rmcp::{
    ServerHandler, ServiceExt,
    handler::server::router::tool::ToolRouter,
    model::{CallToolResult, ServerCapabilities, ServerConfig},
    tool, tool_handler, tool_router,
};
use std::{io, path::PathBuf};

#[derive(Clone)]
struct Probe {
    #[expect(dead_code, reason = "used by the handler macro")]
    tool_router: ToolRouter<Self>,
}

#[tool_router]
impl Probe {
    #[tool(description = "List the explicitly configured local demo bundle.")]
    fn list_bundles(&self) -> CallToolResult {
        CallToolResult::structured(serde_json::json!({ "bundles": [{"id":"bundle-1"}] }))
    }
}

#[tool_handler]
impl ServerHandler for Probe {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_instructions("Transport proof only; no search, validation or graph.")
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(std::ffi::OsStr::new("--bundle")) {
        return Err(io::Error::other("Supply --bundle with a local folder").into());
    }
    let root = PathBuf::from(
        args.next()
            .ok_or_else(|| io::Error::other("Missing bundle path"))?,
    )
    .canonicalize()?;
    if args.next().is_some()
        || !std::fs::symlink_metadata(root.join("index.md"))?
            .file_type()
            .is_file()
    {
        return Err(io::Error::other("Expected one local bundle with a regular index.md").into());
    }
    Probe {
        tool_router: Probe::tool_router(),
    }
    .serve(rmcp::transport::stdio())
    .await?
    .waiting()
    .await?;
    Ok(())
}
