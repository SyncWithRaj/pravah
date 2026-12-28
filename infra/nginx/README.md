# Edge reverse proxy

Local Compose publishes the Mumbai proxy at `http://localhost:8000`. The other two regions use their direct edge ports. See [deployment](../../docs/deployment.md) for the complete topology and upgrade steps.

## Routing and readiness

[Compose](../docker/docker-compose.edge.yml) builds Nginx with [compose-upstream.conf](compose-upstream.conf). Docker DNS resolves `edge-app:3001` every five seconds. The proxy has its own port mapping so it can survive replacement of the Mumbai container. A request can fail briefly while the new upstream starts.

```sh
curl -fsS http://localhost:8000/healthz
curl -fsS http://localhost:8000/health
docker compose ps edge-app edge-proxy
```

The first URL checks Nginx itself. The second reaches the Fastify health handler through Nginx. If only the first works, inspect upstream health, Docker networking and name resolution.

The default standalone Docker build uses [local-upstream.conf](local-upstream.conf) for shared network namespaces. The separate mock test in `scripts/dev/test_nginx_proxy.sh` uses that configuration and checks caching of synthetic public streams.

## Cache boundaries

- Signed `/edge/content/` requests always reach the edge for authorization, expiry and invalidation. Nginx reports `X-Proxy-Cache: BYPASS`. The edge reports `X-Cache`. A request missing both a signature and service or peer headers is rejected before forwarding. The presence of a header alone does not grant access at the edge.
- Other public video paths can use segment caching or one-second playlist caching. Cache locks limit duplicate fills. These cache zones are outside the file purge protocol. Do not expose private media at public stream paths.
- JSON access logs use the normalized path without query strings. Restrict access to logs, diagnostic endpoints and the raw Docker socket.

On an isolated development stack, [the media regression](../../docs/live-testing.md) reads signed manifests and a segment through the Mumbai proxy before and after a file purge. It checks both the proxy bypass and the edge cache result.
