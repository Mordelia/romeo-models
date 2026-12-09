# Web search

OpenClaw does not ship a search backend. When none is configured, `web_search`
is not merely broken: it is absent from the agent's tool list, and
`openclaw config get tools.web` answers `not set`. The agent then answers from
memory, which looks like a silent failure.

This page describes the setup used alongside this plugin: a self-hosted
[SearXNG](https://docs.searxng.org) instance, reachable on loopback only, wired
to OpenClaw through the official SearXNG plugin.

## Why self-hosted SearXNG

- No API key, no quota, no account, no per-request cost.
- One container, a few dozen MB of RAM, no state to back up.
- DuckDuckGo's HTML endpoint is not a substitute: it answers `202` with a bot
  challenge (`Unfortunately, bots use DuckDuckGo too`), and the OpenClaw docs
  mark that provider experimental.

## 1. Start SearXNG

The ready-to-run files live in [`deploy/searxng/`](../deploy/searxng/).

```bash
cd deploy/searxng
cp settings.yml.example settings.yml
# edit settings.yml: replace secret_key (openssl rand -hex 32)
docker compose up -d
```

Two details decide whether this works:

| Setting | Why |
|---|---|
| `search.formats` contains `json` | the stock image only serves `html`; the plugin needs the JSON API and gets a `403` without it (verified against the stock image) |
| published port is `127.0.0.1:8888:8080` | the JSON API is unauthenticated; never bind it to `0.0.0.0` on the host |

`restart: unless-stopped` keeps it up across reboots and Docker restarts.
`settings.yml` is git-ignored: the copy carries the instance secret, the
`.example` template stays in the repository.

Check the instance itself, before OpenClaw is involved:

```bash
curl -s "http://127.0.0.1:8888/search?q=openclaw&format=json" | head -c 200
```

A JSON object with a `results` array means the search backend is fine.

## 2. Point OpenClaw at it

```bash
openclaw plugins install @openclaw/searxng-plugin
openclaw config set tools.web.search.provider searxng
openclaw config set plugins.entries.searxng.enabled true
openclaw config set plugins.entries.searxng.config.webSearch.baseUrl http://127.0.0.1:8888
openclaw config validate
```

The change applies without restarting the Gateway, but the tool list is
assembled when a turn starts: an already-running turn does not gain
`web_search`, a new turn or a new session does.

## 3. Verify

Ask for a search that needs the network, for example *"search the web for the
SearXNG documentation and give me the URL"*. A working setup returns real URLs
in well under a second. The same proof without an agent:

```bash
openclaw config get tools.web          # {"search":{"provider":"searxng"}}
curl -s "http://127.0.0.1:8888/search?q=test&format=json" -o /dev/null -w '%{http_code}\n'
```

## Troubleshooting

| Symptom | Cause |
|---|---|
| `web_search` missing from the tool list | `tools.web` not set, or the plugin disabled: `openclaw config get tools.web`, `openclaw plugins list` |
| `403` from SearXNG, or an HTML page instead of JSON | `search.formats` does not contain `json` |
| `Connection refused` on `127.0.0.1:8888` | container down: `docker compose ps`, `docker compose logs searxng` |
| Empty `results` | upstream engines rate-limiting or blocking the container's IP; check `docker compose logs searxng` and try another query |
| `web_search` present but every call fails | wrong `baseUrl` (scheme, port, no trailing `/search`) |

`limiter: false` in the settings is deliberate: the instance only listens on
loopback, and the bot limiter rejects the plugin's requests otherwise.

## Security notes

- Keep the instance on loopback. It has no authentication; exposing the port
  exposes an open proxy for search queries.
- `secret_key` only signs the instance's own cookies, but it must not be a
  shared default: generate one per host and keep it out of Git.
- SearXNG forwards queries to public engines. Anything typed into a search is
  therefore public by nature; do not put secrets in a query.
