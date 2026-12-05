# Build from the repository root: docker build -f container/Dockerfile -t okfarium-cli:local .
FROM docker.io/library/rust:1.95.0-slim-bookworm AS build
WORKDIR /build
COPY native/ ./native/
COPY src/core/ ./src/core/
RUN cargo install --jobs 2 --locked --path native --root /opt/okfarium

FROM docker.io/library/ubuntu:24.04 AS runtime
COPY --from=build /opt/okfarium/bin/okfarium /usr/local/bin/okfarium
COPY LICENSE NOTICE /usr/share/doc/okfarium/
COPY examples/bench-notes/ /usr/share/okfarium/examples/bench-notes/
RUN groupadd --gid 10001 okfarium \
    && useradd --uid 10001 --gid 10001 --create-home okfarium \
    && install -d -m 0700 -o okfarium -g okfarium /var/cache/okfarium
ENV OKFARIUM_INDEX_HOME=/var/cache/okfarium/index
USER 10001:10001
ENTRYPOINT ["/usr/local/bin/okfarium"]
CMD ["--help"]
