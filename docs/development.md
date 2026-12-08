# Development

## Layout

```
src/
  contract.ts      feature contract: queries, actions, TypeBox schemas
  index.ts         plugin entry: handlers, background sync, CLI registration
  romeo.ts         SSH, catalog parsing, Slurm, gateway, tunnel supervisor, fiche CRUD
  cli.ts           openclaw romeo status|up|sync|down
  control-ui.ts    Control UI page (vanilla DOM)
  editor.ts        fiche editor dialog
  control-ui.css   page and editor styles
test/
  run.mjs          unit tests (node:test) against dist/
  e2e/run.mjs      headless Control UI test
dist/              committed: backend bundle + hashed Control UI assets
```

The backend is compiled by `tsc` and then bundled by `esbuild` into `dist/index.js` (dependencies inlined, `openclaw/*` external), so an install from git needs no `node_modules`. `dist/` is committed because the manifest points at hashed Control UI assets.

## Build and install

```bash
npm install --legacy-peer-deps   # postinstall links the host's openclaw SDK
npm run build                    # tsc + esbuild + openclaw plugins build
openclaw plugins install . --force
```

After a source change: rebuild and reinstall. `openclaw plugins reload romeo-models` is enough when only the backend changed.

## Tests

```bash
npm test          # parsing, quoting, model id, readiness payload, config defaults
npm run e2e       # headless Control UI, read-only
E2E_FULL=1 npm run e2e   # also launch/cancel a fiche and restart the gateway
openclaw plugins validate
```

The unit tests cover the pure functions: catalog parsing and merge, `squeue` parsing, `shellQuote`, the served-model-name rule, the readiness payload, config defaults.

The end-to-end test needs a running Gateway, a working tunnel and at least one ready model. It reads the token from `~/.openclaw/openclaw.json`; see `test/e2e/README.md` for the environment variables.

## Plugin API notes

- Feature handlers run inside the Gateway process. **Never shell out to the `openclaw` CLI from a handler**: the CLI asks the Gateway that is awaiting the handler, and both wait forever. Use `api.config` / `updateConfig` instead.
- `api.config` is a snapshot taken at registration; read the live config through `updateConfig((config) => config)` when freshness matters.
- `registerCli` must be called from `register`, synchronously, with `commands`/`descriptors` so the CLI can lazily load the plugin. The feature definition's `register` is extended in place to keep its authoring metadata.
- Config writes that shrink an array are rejected by the safety guard unless `allowConfigSizeDrop` is set.
- `defineFeaturePlugin` exposes `setup(api)`; the plugin id must match the manifest.

## Adding a fiche field

1. Add it to `toFiche` / `fromFiche` in `src/editor.ts` and to the form.
2. If it changes how the fiche is served, mirror it in `service()` or `modelId()` in `src/romeo.ts`.
3. Add a unit test when the rule is not trivial.
