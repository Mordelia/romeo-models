# How it works

Nothing is reimplemented: the plugin reads the same sources as `romeollmtool` and calls its CLI. That is what keeps it honest when the cluster changes.

## Data sources

| Data | Source |
|---|---|
| Fiches | `/apps/romeotools/romeollmtool/catalog/*.yaml` and `~/.romeollmtool/configs/*.yaml`, read over SSH; a personal fiche with the same id overrides the catalog one |
| Job state | `squeue -h -u "$USER" -o "%i\|%j\|%T\|%N\|%k\|%S"`; the job name is `romeollmtool-<fiche>` and the comment carries fiche, model and engine |
| Failures | `sacct` over 24 h, with exit code; `CANCELLED` is reported as `annulé`, not as a failure |
| Ready models | `GET /v1/models` on the gateway, counting only `ready: true` (it lists loading models too) |
| Gateway lifetime | `~/.romeollmtool/gateway.json` |
| GPU-hours | `sacct -o JobName,ElapsedRaw,AllocTRES`, `gres/gpu=N × elapsed` |
| Slurm accounts | `sshare -U -o Account` |
| Verify reports | `~/.romeollmtool/verify/*.json` (mtime for the date, contents for the report) |

Everything is read in one SSH round trip per refresh (`SNAPSHOT_CMD`), plus one for the fiches. The page polls every 5 s while a job is pending or starting, 15 s otherwise, and pauses when it is not presented.

## The tunnel

The plugin owns `ssh -N -L 127.0.0.1:<local>:127.0.0.1:<remote> <sshHost>`:

- **local port** comes from `baseUrl` (`http://127.0.0.1:11361/v1` → 11361);
- **remote port** comes from `gateway.json`, so a gateway that moved is picked up on the next restart;
- `BatchMode=yes`, `ExitOnForwardFailure=yes`, `ServerAliveInterval=30`, `ServerAliveCountMax=3`;
- a supervisor checks the local port every 10 s and restarts the tunnel with backoff (2, 5, 15, 30 s, then `failed`);
- if something already listens on the local port, it is adopted and left alone.

State is exposed in the header: `tunnel 11361`, `tunnel en cours…`, `tunnel en échec (…)`. **Reconnecter le tunnel** forces a fresh one.

## Background sync

Every 30 s, while the Gateway runs, the plugin reads the ready set, compares it to `models.providers.<id>.models`, and rewrites that list when it differs. It reads the provider block from the config file, not from the registration snapshot, because `api.config` lags behind config changes.

Guards: nothing is written when the gateway is unreachable (a restart cannot wipe the list), the write allows the intentional size drop that the config guard otherwise rejects, and the same signature is not written twice within a minute.

## Actions

| Action | Command |
|---|---|
| Launch | `romeollmtool launch <fiche> --project-code <code> --time <t> [--reservation <r>] --no-wait` |
| Stop | `romeollmtool stop <job>` |
| Gateway | `romeollmtool gateway start --hours 24` / `gateway stop --keep-jobs` |
| Logs | `romeollmtool logs <job> -n <lines>` |
| Verify | `nohup romeollmtool verify <fiche> --account <code>` on the login node, then the report is polled |
| Sync | in-process config write through the plugin SDK |

`--no-wait` matters: without it the CLI blocks until the model answers, which would freeze the page for minutes.

## What the plugin does not do

- No wake-on-request proxy: a model must be launched from the page (or `romeo up`).
- No admin: catalog fiches are never modified, only personal overrides are written.
- No model in the loop: every action is a direct call, never an agent decision.

## Security notes

- The tunnel binds `127.0.0.1` only; nothing is exposed on the LAN.
- The gateway key is read from `~/.romeollmtool/secrets/gateway.key` on ROMEO and written into the provider config; it never appears in the UI or in logs.
- Fiches are executed by Slurm under your account; the editor refuses secrets and reserved flags, but a fiche is still code you choose to run.
- Deleting a personal fiche moves it aside, it never removes it.
