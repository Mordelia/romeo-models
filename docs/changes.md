# Changes

## Unreleased

- Add docs/web-search.md and deploy/searxng/: a self-hosted SearXNG instance, so the agent actually gets web_search instead of silently answering from memory.

## 0.5.0 — personal fiche editor

- Create, edit, duplicate and delete personal fiches from the Control UI, with a form and a live YAML preview, plus an expert mode that edits the YAML directly.
- Validation before writing (id, model, engine version, wall time, memory, forbidden flags, secrets) and again on the server; atomic write with mode 600.
- Duplicating a catalog fiche opens a personal override and strips catalog verification fields.
- Deleting moves the file to `<id>.yaml.deleted-<timestamp>`.

## 0.4.1 — live config

- The background sync and the page read the provider block from the config file instead of the registration snapshot, so the model list is repaired even without opening the page.

## 0.4.0 — owned tunnel, background sync, CLI

- The plugin opens and supervises the SSH tunnel, with state and a reconnect button in the header.
- Background task keeping the model picker to the ready fiches, even with the page closed.
- `openclaw romeo status|up|sync|down`.
- Persistent errors, launch confirmation, per-fiche GPU-hours, last verify date, logs that keep the scroll position.
- Blocked fiches hidden, responsive table, dependencies bundled, headless end-to-end test in the repo.

## 0.3.0 — picker limited to what serves

- `sync_models` only declares chat-capable fiches that are ready, and the page re-syncs by itself.

## 0.2.4 — readiness

- A model listed by the gateway is not a model that is ready: only `ready: true` counts. The page no longer says `prêt` 30 seconds after launch.

## 0.2.3 — slow starts

- A fiche being started shows the elapsed time and mentions the engine compilation.

## 0.2.2 — single-purpose endpoints

- Chat is only offered for chat-capable fiches; embeddings, rerank, STT, TTS and image fiches show the API they serve. `sync_models` skips them.

## 0.2.1 — first headless run

- The provider list is read from the live config (the CLI deadlocked inside the Gateway, so every fiche looked undeclared).
- `sync_models` writes in-process and returns the new ids.
- Cancelled jobs are reported as `annulé`, not `échec`.

## 0.2.0 — comfort and operations

- Adaptive refresh, ready notification, advanced launch options, failure details with exit code, second instance.
- Slurm account picker, auto-refreshing logs, detached verify, weekly GPU-hours, gateway stop with confirmation.

## 0.1.0 — first version

- Native Control UI page listing the fiches with their live state.
- Launch, stop, gateway start, logs, chat dock.
- Provider sync and unit tests.
