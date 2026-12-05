# Install OKFarium CLI and MCP in Ubuntu containers

Target: Ubuntu 24.04 container runtime. Desktop stays on Windows. The Linux executable provides the CLI and local stdio MCP together. SQLite is bundled; the runtime does not need a SQLite service, Node, a dedicated listener, or an OKFarium account. Build from the repository root. These are build-from-source/local deployment options, not a published image.

## Option A: Add the binary to the OpenCode container

Build the image locally:

    docker build -f container/Dockerfile -t okfarium-cli:local .

For Podman, use the same command with the explicit context filter:

    podman build --ignorefile container/Dockerfile.dockerignore -f container/Dockerfile -t okfarium-cli:local .

The context is allowlisted to source, license files and the fictional Bench Notes demo. Don't include real knowledge bundles.

Add this to the Dockerfile for the Ubuntu 24.04 image that runs OpenCode:

    COPY --from=okfarium-cli:local /usr/local/bin/okfarium /usr/local/bin/okfarium

The image name must resolve to the artifact stage/image in your builder. If using a remote Buildx builder that cannot see the local tag, add the Rust build stage to your own Dockerfile or build/copy the binary through your approved internal registry. The standalone image runs as UID/GID 10001; when copying into your own image, run OpenCode and OKFarium as your existing non-root application user. Provision a cache path owned by that user, or omit the explicit index setting to use the user's default cache directory. No extra capabilities, port exposure, or Docker socket are required.

For independent CLI smoke (network disabled at runtime):

    docker run --rm --network none okfarium-cli:local --version
    docker run --rm --network none okfarium-cli:local validate /usr/share/okfarium/examples/bench-notes
    docker run --rm --network none okfarium-cli:local search /usr/share/okfarium/examples/bench-notes "Cold Start"

To verify the image with the repository's host-side test client, run npm ci in the checkout and then:

    node scripts/test-ubuntu-container.mjs okfarium-cli:local

Set OKFARIUM_CONTAINER_RUNTIME=podman and use localhost/okfarium-cli:local for a locally tagged Podman image. The test starts a temporary non-root container with no network, exercises CLI and stdio, then removes it. Node is only a test prerequisite on the build host.

## Option B: Install from the source checkout inside Ubuntu

With a C compiler/linker available, use Rust 1.95.0 explicitly. For a rustup-managed toolchain:

    rustup toolchain install 1.95.0 --profile minimal
    cargo +1.95.0 install --locked --path native --root "$HOME/.local"
    "$HOME/.local/bin/okfarium" --version

On a fresh Ubuntu build stage the typical system prerequisites are build-essential and ca-certificates. Install a pinned Rust toolchain through your approved Rust distribution/mirror. Build on the same Ubuntu base or ABI floor you intend to run, then copy only the resulting executable into the runtime stage. Runtime is not a Rust development environment. Use its actual absolute path in OpenCode.

## Mount the knowledge and cache separately

Read-only bundle mount example, using a local named cache volume:

    docker run --rm --network none \
      --mount type=bind,src=/host/path/bench-notes,dst=/knowledge/bench-notes,readonly \
      --mount type=volume,src=okfarium-index,dst=/var/cache/okfarium \
      okfarium-cli:local search /knowledge/bench-notes "Cold Start"

Apply the same mounts to the **OpenCode** container when OpenCode launches the binary itself. Use a private per-user cache on a supported local filesystem. For the stock image, the named volume must be writable by UID 10001; a fresh Docker volume normally inherits the existing destination content and ownership. For an existing mount, verify it explicitly instead of running OpenCode as root or making the directory world-writable. With Podman, if using rootless host-volume mappings, configure the intended UID mapping explicitly. If your OpenCode image uses a different UID, choose a volume and provisioning step for that UID.

Cache defaults are OKFARIUM_INDEX_HOME if configured, otherwise $XDG_CACHE_HOME/okfarium/index/v1 or $HOME/.cache/okfarium/index/v1. An existing leaf cache directory must be owned by the runtime UID with no group/other access; let the executable create a new private leaf or pre-create it with mode 0700. Never point the index at the source directory, an SMB/NFS mount, or separate hosts sharing a network volume. Keep one stable in-container bundle path per cache; a differently mounted path is a different identity. Multiple MCP processes in one container can reuse the same saved index. Separate containers need an explicitly shared **local** cache volume, the same runtime UID and bundle path, and the same source content/authorization. Do not share between projects that happen to use the same mount name for different data. Use a separate cache volume per trust boundary. The cache includes Markdown copies.

Use OKFARIUM_NO_INDEX=1 for sensitive bundles or configurations without a supported writable local cache. It keeps direct/session-only access and does not create a persistent index. CLI validate and graph still inspect the selected source by default; add --indexed only when you intend to use the saved snapshot. To verify changes explicitly, use okfarium index-refresh or the index_refresh MCP tool. Nothing polls or fetches the bundle on a schedule.

## OpenCode 2.x CLI

Check opencode --version. Save or merge the [example configuration](../container/opencode.example.json) into opencode.json or opencode.jsonc **in the project directory inside the container**. Use the Linux executable and bundle paths the OpenCode process can see. The V2 local server is nested under mcp.servers and the command is a list of individual arguments. For OpenCode 1.x, use the [V1 example](../container/opencode.v1.example.json) instead: the entry is directly under mcp, not mcp.servers. See [OpenCode V1 MCP configuration](https://opencode.ai/v1/docs/mcp-servers/#local). The example does not need pooling, special protocol overrides, or a token. If OpenCode itself runs on Windows, keep the same version-specific configuration shape but use the Windows okfarium.exe and Windows bundle paths (forward slashes work in JSON). Omit the Linux cache override to use Local AppData.

    opencode mcp list
    opencode

In the interactive client, /mcps shows connections. On a cold start, OpenCode 2.4.5 initially reported "No MCP servers configured" in our Ubuntu smoke, then connected on retry from the same directory. Wait a few seconds and repeat opencode mcp list before editing the config. If it still fails, opencode debug config checks whether your project file was discovered. If the server won't connect, run /usr/local/bin/okfarium --version from the same container and account; verify the bundle is mounted under the Linux path you configured. Don't run this stdio server in a detached container and expect OpenCode to discover a port.

Suggested prompt:

    Use only the OKFarium MCP server. List configured bundles and use its returned ID for Bench Notes. Search for "one observation", open the exact result, and cite the line. Validate the captured bundle and report its declared OKF version and structural status. Request a JSON graph and use OpenCode V2 read_mcp_resource with server okfarium and the exact returned URI in the same session. Report an article-to-article edge and its source line from the resource body. Report whether each tool and the resource read worked. Do not use shell or workspace file reads as a fallback.

Expected for the demo: concepts/cold-start.md line 8, OKF 0.3 structural pass, three graph pages and four links. If the graph call passes but the client cannot open the resource, report those separately. Receiving a link or the summary alone does not pass the resource check. If OpenCode V2 denies the read, inspect the [resource permission](https://opencode.ai/docs/mcp-servers/#resources) action opencode_read_mcp_resource for okfarium:<exact URI>; do not broaden a workspace policy just for this test. An inline graph is not required. For no-cache testing, set environment.OKFARIUM_NO_INDEX to "1". For near-limit tests, prebuild with index-refresh and verify status before asking several clients to run graph/validation together.

References: [OpenCode MCP server configuration](https://opencode.ai/docs/mcp-servers/), [Docker multi-stage builds](https://docs.docker.com/build/building/multi-stage/), [Docker volume behavior](https://docs.docker.com/engine/storage/volumes/), [XDG cache path](https://specifications.freedesktop.org/basedir/latest/).
