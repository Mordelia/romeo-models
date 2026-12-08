import { execFile, spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import { promisify } from "node:util";
import { parse as parseYaml, stringify as toYaml } from "yaml";
import { updateConfig } from "openclaw/plugin-sdk/config-mutation";

const exec = promisify(execFile);

export type RomeoConfig = {
  sshHost: string;
  projectCode: string;
  timeLimit: string;
  tool: string;
  providerId: string;
  baseUrl: string;
  refreshSeconds: number;
  showBlocked: boolean;
};

export type Fiche = {
  id: string;
  name: string;
  engine: string;
  model: string;
  servedName: string;
  nodes: number;
  gpus: number;
  memory: string;
  verified: string;
  categories: string[];
  license: string;
  source: string;
  chat: boolean;
  api: string;
  state: string;
  jobId?: string;
  jobState?: string;
  startEstimate?: string;
  reason?: string;
  verifyAt?: number;
};

export type TunnelState = {
  state: "down" | "up" | "restarting" | "failed";
  port?: number;
  since?: number;
  error?: string;
};

export type Snapshot = {
  reachable: boolean;
  error?: string;
  projectCode: string;
  timeLimit: string;
  provider: string;
  tunnel: TunnelState;
  gateway: {
    running: boolean;
    port?: number;
    expiresAt?: number;
    ready: string[];
    error?: string;
  };
  fiches: Fiche[];
  providerModels: string[];
};

const DEFAULTS: RomeoConfig = {
  sshHost: "romeo1",
  projectCode: "",
  timeLimit: "24:00:00",
  tool: "/apps/romeotools/romeollmtool/romeollmtool",
  providerId: "vllm",
  baseUrl: "http://127.0.0.1:11361/v1",
  refreshSeconds: 8,
  showBlocked: false,
};

export function readConfig(raw: Record<string, unknown> | undefined): RomeoConfig {
  const cfg = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS) as (keyof RomeoConfig)[]) {
    const value = raw?.[key];
    if (value === undefined || value === null) continue;
    if (typeof value === typeof DEFAULTS[key]) (cfg as Record<string, unknown>)[key] = value;
  }
  return cfg;
}

/** Single-quote a value for a POSIX shell, used because the remote side runs through ssh. */
export function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, `'\\''`) + "'";
}

async function run(command: string, args: string[], options: { timeoutMs?: number } = {}) {
  const { stdout } = await exec(command, args, {
    timeout: options.timeoutMs ?? 30000,
    maxBuffer: 8 * 1024 * 1024,
  });
  return stdout;
}

export async function ssh(cfg: RomeoConfig, remote: string, timeoutMs = 30000): Promise<string> {
  return run(
    "ssh",
    ["-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "LogLevel=ERROR", cfg.sshHost, remote],
    { timeoutMs },
  );
}

const CATALOG_CMD =
  'for f in /apps/romeotools/romeollmtool/catalog/*.yaml "$HOME"/.romeollmtool/configs/*.yaml; do ' +
  '[ -f "$f" ] || continue; echo "@@@ $f"; cat "$f"; done';

/** Parse the "@@@ path" delimited stream produced by CATALOG_CMD. */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Local port the tunnel must listen on, taken from the gateway URL OpenClaw uses. */
export function localPort(baseUrl: string): number {
  try {
    return Number(new URL(baseUrl).port) || 80;
  } catch {
    return 11361;
  }
}

export function portOpen(port: number, timeoutMs = 1200): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

type Supervisor = {
  key: string;
  cfg: RomeoConfig;
  local: number;
  remote: number | null;
  child: ChildProcess | null;
  state: TunnelState["state"];
  since: number;
  error?: string;
  attempts: number;
  busy: boolean;
  timer: ReturnType<typeof setInterval> | null;
};

let supervisor: Supervisor | null = null;

function publicTunnel(): TunnelState {
  if (!supervisor) return { state: "down" };
  const state: TunnelState = { state: supervisor.state, port: supervisor.local };
  if (supervisor.since) state.since = supervisor.since;
  if (supervisor.error) state.error = supervisor.error;
  return state;
}

function stopSupervisor() {
  if (!supervisor) return;
  if (supervisor.timer) clearInterval(supervisor.timer);
  if (supervisor.child) {
    supervisor.child.kill();
    supervisor.child = null;
  }
  supervisor = null;
}

async function startTunnel(s: Supervisor) {
  if (s.busy || s.remote === null) return;
  s.busy = true;
  try {
    if (s.child) {
      s.child.kill();
      s.child = null;
    }
    s.state = "restarting";
    s.error = undefined;
    const args = [
      "-N",
      "-o", "BatchMode=yes",
      "-o", "ExitOnForwardFailure=yes",
      "-o", "ServerAliveInterval=30",
      "-o", "ServerAliveCountMax=3",
      "-o", "ConnectTimeout=8",
      "-o", "LogLevel=ERROR",
      "-L", `127.0.0.1:${s.local}:127.0.0.1:${s.remote}`,
      s.cfg.sshHost,
    ];
    const child = spawn("ssh", args, { stdio: ["ignore", "ignore", "pipe"] });
    s.child = child;
    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      if (stderr.length < 600) stderr += String(chunk);
    });
    child.on("exit", (code) => {
      if (s.child !== child) return;
      s.child = null;
      if (s.state === "up" || s.state === "restarting") s.state = "down";
      s.error = stderr.trim() || `ssh s'est arrêté (${code})`;
    });
    for (let i = 0; i < 10; i++) {
      await sleep(300);
      if (await portOpen(s.local)) {
        s.state = "up";
        s.since = Date.now();
        s.attempts = 0;
        s.error = undefined;
        return;
      }
      if (child.exitCode !== null) break;
    }
    s.attempts += 1;
    s.error = stderr.trim() || "le tunnel n'a pas ouvert le port local";
    s.state = s.attempts >= 4 ? "failed" : "down";
  } finally {
    s.busy = false;
  }
}

/**
 * Keep an SSH tunnel alive towards the ROMEO gateway. The remote port comes from
 * the caller (already read from gateway.json), so the supervisor never shells out
 * on its own.
 */
export async function ensureTunnel(cfg: RomeoConfig, remotePort: number | null): Promise<TunnelState> {
  const local = localPort(cfg.baseUrl);
  const key = `${cfg.sshHost}|${local}`;
  if (!supervisor || supervisor.key !== key) {
    stopSupervisor();
    supervisor = {
      key,
      cfg,
      local,
      remote: remotePort,
      child: null,
      state: "down",
      since: 0,
      attempts: 0,
      busy: false,
      timer: null,
    };
    const s = supervisor;
    s.timer = setInterval(() => {
      void tickTunnel(s);
    }, 10000);
    s.timer.unref?.();
  }
  const s = supervisor;
  s.cfg = cfg;
  s.remote = remotePort;
  if (remotePort === null) {
    if (s.child) {
      s.child.kill();
      s.child = null;
    }
    s.state = "down";
    s.error = "gateway arrêtée";
    return publicTunnel();
  }
  if (s.state === "failed") return publicTunnel();
  if (await portOpen(local)) {
    if (s.state !== "up") {
      s.state = "up";
      s.since = Date.now();
      s.attempts = 0;
      s.error = undefined;
    }
    return publicTunnel();
  }
  if (s.state === "up") s.state = "down";
  void startTunnel(s);
  return publicTunnel();
}

async function tickTunnel(s: Supervisor) {
  if (s !== supervisor) return;
  if (s.remote === null) return;
  if (await portOpen(s.local)) {
    if (s.state !== "up") {
      s.state = "up";
      s.since = Date.now();
      s.attempts = 0;
      s.error = undefined;
    }
    return;
  }
  if (s.state === "up" || s.state === "restarting") s.state = "down";
  if (s.attempts >= 4) {
    s.state = "failed";
    return;
  }
  void startTunnel(s);
}

export async function remoteGatewayPort(cfg: RomeoConfig): Promise<number | null> {
  try {
    const out = await ssh(cfg, `cat "$HOME/.romeollmtool/gateway.json" 2>/dev/null || true`, 15000);
    const port = Number(/"port": *(\d+)/.exec(out)?.[1] ?? 0);
    return port || null;
  } catch {
    return null;
  }
}

/** Read-only view for `openclaw romeo status`: starts nothing. */
export async function status(cfg: RomeoConfig) {
  const [ready, port, open] = await Promise.all([
    readReady(cfg),
    remoteGatewayPort(cfg),
    portOpen(localPort(cfg.baseUrl)),
  ]);
  return {
    gateway: { running: ready !== null, port: port ?? undefined },
    tunnel: { state: open ? "up" : "down", port: localPort(cfg.baseUrl) },
    ready: ready ?? [],
  };
}

/** Force a fresh tunnel after a failure (or after the gateway moved). */
export async function tunnelRestart(cfg: RomeoConfig): Promise<TunnelState> {
  const remote = await remoteGatewayPort(cfg);
  stopSupervisor();
  return ensureTunnel(cfg, remote);
}

export function tunnelStatus(): TunnelState {
  return publicTunnel();
}

export function parseCatalog(stream: string): Map<string, Record<string, any>> {
  const fiches = new Map<string, Record<string, any>>();
  let path: string | null = null;
  let buffer: string[] = [];
  const flush = () => {
    if (path === null) return;
    const id = path.split("/").pop()!.replace(/\.yaml$/, "");
    try {
      const doc = parseYaml(buffer.join("\n"));
      if (doc && typeof doc === "object") fiches.set(id, { ...doc, id, __source: path.includes("/.romeollmtool/configs/") ? "perso" : "catalog" });
    } catch {
      // A malformed fiche must not hide the rest of the catalog.
    }
  };
  for (const line of stream.split("\n")) {
    if (line.startsWith("@@@ ")) {
      flush();
      path = line.slice(4).trim();
      buffer = [];
    } else {
      buffer.push(line);
    }
  }
  flush();
  return fiches;
}

/** Mirrors engines/common.py::model_id so the plugin and romeollmtool agree on the served name. */
export function modelId(cfg: Record<string, any>): string {
  const engine = cfg.engine ?? "vllm";
  const section = cfg[engine] ?? {};
  if (section.served_model_name) return String(section.served_model_name);
  const model = String(section.model ?? "");
  if (!model.startsWith("/") && !model.startsWith("~")) return model;
  const name = model.split("/").filter(Boolean).pop() ?? model;
  return name.endsWith(".gguf") ? name.slice(0, -5) : name;
}

/** What the fiche actually serves; romeollmtool routes by `task` and `omni`. */
export function service(doc: Record<string, any>): { chat: boolean; api: string } {
  const engine = String(doc.engine ?? "vllm");
  const section = doc[engine] ?? {};
  const categories: string[] = Array.isArray(doc.category) ? doc.category.map(String) : [];
  const task = String(section.task ?? "");
  if (task === "embed") return { chat: false, api: "embeddings" };
  if (task === "score") return { chat: false, api: "rerank" };
  if (task === "transcription") return { chat: false, api: "transcription" };
  if (task === "image") return { chat: false, api: "images" };
  if (task && task !== "chat") return { chat: false, api: task };
  if (section.omni === true) {
    const instruct = categories.some((category) => ["general", "tools", "reasoning"].includes(category));
    return { chat: instruct, api: instruct ? "chat + tts" : "tts" };
  }
  return { chat: true, api: "chat" };
}

function maxModelLen(cfg: Record<string, any>): number {
  const args: string[] = (cfg[cfg.engine ?? "vllm"]?.extra_args ?? []) as string[];
  const index = args.indexOf("--max-model-len");
  const value = index >= 0 ? Number(args[index + 1]) : NaN;
  return Number.isFinite(value) && value > 0 ? value : 131072;
}

type Job = { jobId: string; fiche: string; state: string; node: string; start: string };

export function parseJobs(section: string): Map<string, Job> {
  const jobs = new Map<string, Job>();
  for (const line of section.split("\n")) {
    const [jobId, name, state, node, comment, start] = line.split("|");
    if (!jobId || !name) continue;
    const fiche = /;id=([^;]+)/.exec(comment ?? "")?.[1] ?? name.replace(/^romeollmtool-/, "");
    jobs.set(fiche, { jobId, fiche, state: state ?? "", node: node ?? "", start: start ?? "" });
  }
  return jobs;
}

function sections(output: string): Record<string, string> {
  const result: Record<string, string> = {};
  let current = "";
  for (const line of output.split("\n")) {
    const marker = /^@@([A-Z]+)$/.exec(line.trim());
    if (marker) {
      current = marker[1];
      result[current] = "";
      continue;
    }
    result[current] = (result[current] ?? "") + line + "\n";
  }
  return result;
}

const SNAPSHOT_CMD = [
  `echo @@JOBS; squeue -h -u "$USER" -o "%i|%j|%T|%N|%k|%S" 2>/dev/null`,
  `echo @@FAILED; sacct -u "$USER" -S now-1day -n -P -o JobID,JobName,State,ExitCode 2>/dev/null | awk -F"|" '$1 !~ /[.]/ {print $1"|"$2"|"$3"|"$4}' | tail -200`,
  `echo @@VERIFY; for f in "$HOME"/.romeollmtool/verify/*.json; do [ -f "$f" ] && stat -c "%Y %n" "$f"; done 2>/dev/null || true`,
  `echo @@GATEWAY; cat "$HOME/.romeollmtool/gateway.json" 2>/dev/null || true; echo`,
  `P=$(sed -n 's/.*"port": *\\([0-9]*\\).*/\\1/p' "$HOME/.romeollmtool/gateway.json" 2>/dev/null)`,
  `if [ -n "$P" ]; then K=$(cat "$HOME/.romeollmtool/secrets/gateway.key" 2>/dev/null); curl -s --max-time 3 -H "Authorization: Bearer $K" "http://127.0.0.1:$P/v1/models" || true; fi`,
].join("\n");

/** /v1/models lists every routed model, ready or not: only `ready: true` counts. */
export function readyFiches(payload: any): string[] {
  if (!Array.isArray(payload?.data)) return [];
  return payload.data.filter((model: any) => model?.ready === true).flatMap((model: any) => model.fiches ?? []);
}

export async function snapshot(cfg: RomeoConfig, providerModels: string[]): Promise<Snapshot> {
  const base: Snapshot = {
    reachable: false,
    projectCode: cfg.projectCode,
    timeLimit: cfg.timeLimit,
    provider: cfg.providerId,
    tunnel: { state: "down" },
    gateway: { running: false, ready: [] },
    fiches: [],
    providerModels: [],
  };
  base.providerModels = providerModels;
  let output: string;
  try {
    output = await ssh(cfg, SNAPSHOT_CMD, 30000);
  } catch (error) {
    base.error = error instanceof Error ? error.message : String(error);
    return base;
  }

  const parts = sections(output);
  const jobs = parseJobs(parts.JOBS ?? "");
  const failed = new Map<string, string>();
  const cancelled = new Set<string>();
  for (const line of (parts.FAILED ?? "").split("\n")) {
    const [jobId, name, state, exitCode] = line.split("|");
    if (!jobId || !name) continue;
    const fiche = name.replace(/^romeollmtool-/, "");
    if (!/^(FAILED|CANCELLED|TIMEOUT|NODE_FAIL|OUT_OF_MEMORY)/.test(state ?? "")) continue;
    if (/^CANCELLED/.test(state ?? "")) {
      cancelled.add(fiche);
      failed.set(fiche, `annulé · job ${jobId}`);
      continue;
    }
    const exit = exitCode && exitCode !== "0:0" ? ` · exit ${exitCode}` : "";
    failed.set(fiche, `${state} · job ${jobId}${exit}`);
  }

  const verifyTimes = new Map<string, number>();
  for (const line of (parts.VERIFY ?? "").split("\n")) {
    const match = /^(\d+) .*\/([^/]+)\.json$/.exec(line.trim());
    if (match) verifyTimes.set(match[2]!, Number(match[1]) * 1000);
  }

  let gatewayJson: any = null;
  const rawGateway = (parts.GATEWAY ?? "").trim();
  const firstLine = rawGateway.split("\n")[0] ?? "";
  try {
    gatewayJson = firstLine.startsWith("{") ? JSON.parse(firstLine) : null;
  } catch {
    gatewayJson = null;
  }
  const modelsRaw = rawGateway.split("\n").slice(1).join("\n").trim();
  let ready: string[] = [];
  try {
    ready = readyFiches(JSON.parse(modelsRaw || "{}"));
  } catch {
    ready = [];
  }
  base.gateway = compact({
    running: ready.length > 0 || modelsRaw.startsWith("{"),
    port: gatewayJson?.port,
    expiresAt: gatewayJson?.expires_at,
    ready,
  });
  if (gatewayJson && base.gateway.running === false) base.gateway.error = "gateway injoignable";
  base.tunnel = await ensureTunnel(cfg, base.gateway.port ?? null);

  let catalog: Map<string, Record<string, any>>;
  try {
    catalog = parseCatalog(await ssh(cfg, CATALOG_CMD, 30000));
  } catch (error) {
    base.error = error instanceof Error ? error.message : String(error);
    return base;
  }

  const sources = new Map<string, string>();
  for (const [id, doc] of catalog) if (doc.__source) sources.set(id, String(doc.__source));

  base.reachable = true;
  base.fiches = [...catalog.entries()]
    .filter(([, doc]) => cfg.showBlocked || doc.verified !== "blocked")
    .map(([id, doc]) => {
    const job = jobs.get(id);
    const isReady = ready.includes(id);
    const engine = String(doc.engine ?? "vllm");
    const section = doc[engine] ?? {};
    const state = job
      ? job.state === "PENDING"
        ? "pending"
        : isReady
          ? "ready"
          : "starting"
      : cancelled.has(id)
        ? "cancelled"
        : failed.has(id)
          ? "failed"
          : "stopped";
    const fiche: Fiche = {
      id,
      name: String(doc.display_name ?? id),
      engine,
      model: String(section.model ?? ""),
      servedName: modelId(doc),
      nodes: Number(doc.slurm?.nodes ?? 1),
      gpus: Number(doc.slurm?.gpus ?? 1),
      memory: String(doc.slurm?.memory ?? ""),
      verified: String(doc.verified ?? ""),
      categories: Array.isArray(doc.category) ? doc.category.map(String) : [],
      license: String(doc.license ?? ""),
      source: sources.get(id) ?? "catalog",
      chat: service(doc).chat,
      api: service(doc).api,
      state,
      jobId: job?.jobId,
      jobState: job?.state,
      startEstimate: job?.start && job.start !== "N/A" ? job.start.replace("T", " ").slice(0, 16) : undefined,
      reason: state === "failed" ? failed.get(id) : undefined,
      verifyAt: verifyTimes.get(id),
    };
    return compact(fiche);
  });
  base.fiches.sort((a, b) => a.name.localeCompare(b.name));
  return base;
}

/** TypeBox rejects explicit undefined for optional keys, so drop them before returning. */
function compact<T extends Record<string, any>>(value: T): T {
  for (const key of Object.keys(value)) if (value[key] === undefined) delete value[key];
  return value;
}

function jobIdFrom(stdout: string): string {
  return /job\s+(\d+)/i.exec(stdout)?.[1] ?? /\b(\d{5,})\b/.exec(stdout)?.[1] ?? "";
}

function assertId(value: string, what: string) {
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(value)) throw new Error(`${what} invalide`);
}

export async function launch(
  cfg: RomeoConfig,
  fiche: string,
  projectCode: string,
  timeLimit: string,
  reservation?: string,
) {
  assertId(fiche, "fiche");
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(projectCode)) throw new Error("code projet invalide");
  // --no-wait: the UI must return as soon as Slurm accepted the job, not after the model loads.
  const args = [cfg.tool, "launch", fiche, "--project-code", projectCode, "--time", timeLimit, "--no-wait"];
  if (reservation) {
    assertId(reservation, "réservation");
    args.push("--reservation", reservation);
  }
  const remote = args.map(shellQuote).join(" ");
  const stdout = await ssh(cfg, remote, 60000);
  return { jobId: jobIdFrom(stdout) };
}

export async function stop(cfg: RomeoConfig, jobId: string) {
  await ssh(cfg, [cfg.tool, "stop", jobId].map(shellQuote).join(" "), 30000);
  return { ok: true };
}

export async function gateway_start(cfg: RomeoConfig, hours: number) {
  // gateway.json survives a crash, so probe /health before trusting it.
  const current = await ssh(cfg, `cat "$HOME/.romeollmtool/gateway.json" 2>/dev/null || true`, 15000);
  const knownPort = Number(/"port": *(\d+)/.exec(current)?.[1] ?? 0);
  if (knownPort) {
    const code = await ssh(
      cfg,
      `curl -s -o /dev/null -w "%{http_code}" --max-time 3 http://127.0.0.1:${knownPort}/health || true`,
      15000,
    );
    if (code.trim() === "200") return { port: knownPort };
  }
  await ssh(cfg, [cfg.tool, "gateway", "start", "--hours", String(hours)].map(shellQuote).join(" "), 90000);
  const after = await ssh(cfg, `cat "$HOME/.romeollmtool/gateway.json"`, 15000);
  const port = Number(/"port": *(\d+)/.exec(after)?.[1] ?? 0);
  return { port };
}

export async function logs(cfg: RomeoConfig, jobId: string, lines: number) {
  const remote = [cfg.tool, "logs", jobId, "-n", String(lines)].map(shellQuote).join(" ");
  return { text: await ssh(cfg, remote, 30000) };
}

/** Build the models.providers entry for every fiche, keeping the existing baseUrl/apiKey. */
export async function buildProviderPatch(
  cfg: RomeoConfig,
  fiches: Map<string, Record<string, any>>,
  existing: any = {},
  serving?: Set<string>,
) {
  const remoteKey = (await ssh(cfg, `cat "$HOME/.romeollmtool/secrets/gateway.key"`, 15000)).trim();
  // `openclaw config get` redacts secrets, so never copy its apiKey back into the config.
  const existingKey =
    typeof existing?.apiKey === "string" && !existing.apiKey.startsWith("__OPENCLAW") ? existing.apiKey : "";
  const apiKey = remoteKey || existingKey;
  const seen = new Set<string>();
  const models = [...fiches.entries()]
    .filter(([id, doc]) => service(doc).chat && (!serving || serving.has(id)))
    .map(([id, doc]) => {
      const engine = String(doc.engine ?? "vllm");
      const categories: string[] = Array.isArray(doc.category) ? doc.category.map(String) : [];
      // The fiche may advertise 1M tokens; a client budget that large floods the KV cache.
      const contextWindow = Math.min(maxModelLen(doc), 131072);
      return {
        id: modelId(doc),
        name: String(doc.display_name ?? id),
        reasoning: categories.includes("reasoning"),
        input: categories.includes("vision") ? ["text", "image"] : ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow,
        maxTokens: Math.min(32768, Math.floor(contextWindow / 4)),
      };
    })
    // Two fiches can serve the same model id (several engines): keep the first declaration.
    .filter((model) => !seen.has(model.id) && (seen.add(model.id), true));
  return {
    models: {
      mode: "merge",
      providers: {
        [cfg.providerId]: {
          baseUrl: existing?.baseUrl ?? cfg.baseUrl,
          apiKey,
          api: "openai-completions" as const,
          timeoutSeconds: 600,
          models,
        },
      },
    },
  };
}

export async function readReady(cfg: RomeoConfig): Promise<string[] | null> {
  const remote =
    `P=$(sed -n 's/.*"port": *\\([0-9]*\\).*/\\1/p' "$HOME/.romeollmtool/gateway.json" 2>/dev/null); ` +
    `[ -n "$P" ] || exit 0; ` +
    `K=$(cat "$HOME/.romeollmtool/secrets/gateway.key" 2>/dev/null); ` +
    `curl -s --max-time 5 -H "Authorization: Bearer $K" "http://127.0.0.1:$P/v1/models" || true`;
  try {
    const raw = (await ssh(cfg, remote, 20000)).trim();
    return raw ? readyFiches(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** Declare only the fiches that are chat-capable AND ready right now. */
export async function sync_models(cfg: RomeoConfig, existing: any = {}) {
  const [catalog, ready] = await Promise.all([parseCatalog(await ssh(cfg, CATALOG_CMD, 30000)), readReady(cfg)]);
  // An unreachable gateway must not wipe the declared list.
  if (ready === null) throw new Error("gateway injoignable : liste des modèles inchangée");
  const serving = new Set(ready);
  const patch = await buildProviderPatch(cfg, catalog, existing, serving);
  const provider = patch.models.providers[cfg.providerId]!;
  // In-process write: shelling out to `openclaw config patch` deadlocks inside the Gateway,
  // because the CLI asks the very Gateway that is awaiting this operation.
  await updateConfig(
    (config) => {
      const models = { ...(config.models ?? {}) };
      models.mode = "merge";
      models.providers = { ...(models.providers ?? {}), [cfg.providerId]: provider as any };
      return { ...config, models };
    },
    undefined,
    undefined,
    // Shrinking the list when a model stops is the whole point of this write.
    { allowConfigSizeDrop: true },
  );
  return { count: provider.models.length, provider: cfg.providerId, models: provider.models.map((m) => m.id) };
}

let providerCache: { at: number; provider: string; value: any } = { at: 0, provider: "", value: undefined };

/** Live provider block, read from the config file (api.config can lag behind). */
export async function liveProvider(cfg: RomeoConfig): Promise<any> {
  if (providerCache.provider === cfg.providerId && Date.now() - providerCache.at < 3000) {
    return providerCache.value;
  }
  try {
    const live: any = await updateConfig((config) => config);
    const value = live?.models?.providers?.[cfg.providerId];
    providerCache = { at: Date.now(), provider: cfg.providerId, value };
    return value;
  } catch {
    return providerCache.value;
  }
}

/** Slurm accounts the user can bill. `default` is not a project. */
export async function projects(cfg: RomeoConfig) {
  const out = await ssh(cfg, `sshare -U -o Account -P -n 2>/dev/null | sort -u`, 20000);
  const accounts = out
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && line !== "default" && !line.includes("|"));
  return { accounts };
}

/** GPU-hours per fiche, computed from sacct so no rich table has to be parsed. */
export async function stats(cfg: RomeoConfig, days: number) {
  const out = await ssh(
    cfg,
    `sacct -u "$USER" -S now-${days}days -n -P -o JobName,ElapsedRaw,AllocTRES 2>/dev/null`,
    30000,
  );
  const byFiche = new Map<string, { gpuHours: number; jobs: number }>();
  for (const line of out.split("\n")) {
    const [name, elapsedRaw, tres] = line.split("|");
    if (!name || !name.startsWith("romeollmtool-")) continue;
    const gpus = Number(/gres\/gpu=(\d+)/.exec(tres ?? "")?.[1] ?? 0);
    const seconds = Number(elapsedRaw ?? 0);
    if (!gpus || !Number.isFinite(seconds) || seconds <= 0) continue;
    const fiche = name.replace(/^romeollmtool-/, "");
    const entry = byFiche.get(fiche) ?? { gpuHours: 0, jobs: 0 };
    entry.gpuHours += (gpus * seconds) / 3600;
    entry.jobs += 1;
    byFiche.set(fiche, entry);
  }
  const round = (value: number) => Math.round(value * 10) / 10;
  const rows = [...byFiche.entries()]
    .map(([fiche, value]) => ({ fiche, gpuHours: round(value.gpuHours), jobs: value.jobs }))
    .sort((a, b) => b.gpuHours - a.gpuHours);
  return { days, totalGpuHours: round(rows.reduce((sum, row) => sum + row.gpuHours, 0)), byFiche: rows };
}

/** Stopping the gateway cancels every romeollmtool job unless keepJobs is set. */
export async function gateway_stop(cfg: RomeoConfig, keepJobs: boolean) {
  const args = [cfg.tool, "gateway", "stop"];
  if (keepJobs) args.push("--keep-jobs");
  await ssh(cfg, args.map(shellQuote).join(" "), 60000);
  return { ok: true };
}

const VERIFY_DIR = "$HOME/.romeollmtool/verify";

/** verify blocks for minutes, so run it detached and poll its report instead. */
export async function verify_start(
  cfg: RomeoConfig,
  fiche: string,
  projectCode: string,
  timeLimit?: string,
) {
  assertId(fiche, "fiche");
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(projectCode)) throw new Error("code projet invalide");
  const args = [cfg.tool, "verify", fiche, "--account", projectCode];
  if (timeLimit) args.push("--time", timeLimit);
  const command = args.map(shellQuote).join(" ");
  // The sentinel tells verify_status that the run ended, even when no report was written.
  const wrapped = shellQuote(`${command}; echo __ROMEO_VERIFY_DONE__ $?`);
  const remote = [
    `mkdir -p ${VERIFY_DIR}`,
    `rm -f ${VERIFY_DIR}/${fiche}.json`,
    `nohup sh -c ${wrapped} > ${VERIFY_DIR}/${fiche}.log 2>&1 </dev/null &`,
    `echo started`,
  ].join("\n");
  await ssh(cfg, remote, 30000);
  return { started: true };
}

export async function verify_status(cfg: RomeoConfig, fiche: string) {
  assertId(fiche, "fiche");
  const remote =
    `if [ -f ${VERIFY_DIR}/${fiche}.json ]; then echo @@REPORT; cat ${VERIFY_DIR}/${fiche}.json; ` +
    `elif [ -f ${VERIFY_DIR}/${fiche}.log ]; then echo @@LOG; tail -14 ${VERIFY_DIR}/${fiche}.log; ` +
    `else echo @@NONE; fi`;
  const out = await ssh(cfg, remote, 20000);
  if (out.startsWith("@@REPORT")) {
    try {
      const report = JSON.parse(out.slice("@@REPORT".length).trim());
      const checks: Array<{ name: string; ok: boolean; detail: string }> = report.checks ?? [];
      const summary = checks.length
        ? checks.map((check) => `${check.ok ? "✓" : "✗"} ${check.name} — ${check.detail}`).join("\n")
        : String(report.error ?? "aucun contrôle");
      return { running: false, ok: Boolean(report.passed ?? report.ok), summary };
    } catch (error) {
      return { running: false, ok: false, summary: `rapport illisible : ${String(error)}` };
    }
  }
  const log = out.slice("@@LOG".length).trim();
  const done = /__ROMEO_VERIFY_DONE__\s+(\d+)/.exec(log);
  if (done) {
    return { running: false, ok: false, summary: `vérification interrompue (code ${done[1]})\n${log}` };
  }
  return { running: true, summary: log || "démarrage…" };
}

// ---------------------------------------------------------------------------
// Personal fiche editor
// ---------------------------------------------------------------------------

const CONFIG_DIR = "$HOME/.romeollmtool/configs";
const CATALOG_DIR = "/apps/romeotools/romeollmtool/catalog";
export const ENGINE_IDS = ["vllm", "sglang", "llamaserver"] as const;
export const CATEGORIES = [
  "general", "reasoning", "tools", "vision", "long-context", "moe",
  "embedding", "ranking", "stt", "tts", "image", "code",
];

/** Like ssh(), but feeds stdin (used to write a fiche without quoting it). */
export function sshInput(cfg: RomeoConfig, remote: string, input: string, timeoutMs = 30000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "ssh",
      ["-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "LogLevel=ERROR", cfg.sshHost, remote],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`timeout après ${timeoutMs} ms`));
    }, timeoutMs);
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr.trim() || `exit ${code}`));
    });
    child.stdin.end(input);
  });
}

export async function ficheGet(cfg: RomeoConfig, id: string) {
  assertId(id, "identifiant");
  const remote =
    `if [ -f ${CONFIG_DIR}/${id}.yaml ]; then echo @@PERSO; cat ${CONFIG_DIR}/${id}.yaml; ` +
    `elif [ -f ${CATALOG_DIR}/${id}.yaml ]; then echo @@CATALOG; cat ${CATALOG_DIR}/${id}.yaml; ` +
    `else echo @@NONE; fi`;
  const out = await ssh(cfg, remote, 20000);
  if (out.startsWith("@@PERSO")) return { source: "perso", yaml: out.slice("@@PERSO".length).trimStart() };
  if (out.startsWith("@@CATALOG")) return { source: "catalog", yaml: out.slice("@@CATALOG".length).trimStart() };
  return { source: "none", yaml: "" };
}

let optionsCache: { at: number; value: { engines: Record<string, string[]>; categories: string[] } } | null = null;

export async function ficheOptions(cfg: RomeoConfig) {
  if (optionsCache && Date.now() - optionsCache.at < 300000) return optionsCache.value;
  const out = await ssh(cfg, `ls -d /apps/romeotools/llmvenvs/*/ 2>/dev/null | sed 's#.*/llmvenvs/##; s#/$##'`, 20000);
  const engines: Record<string, string[]> = { vllm: [], sglang: [], llamaserver: [] };
  for (const line of out.split("\n")) {
    const name = line.trim();
    if (!name) continue;
    const engine = ENGINE_IDS.find((id) => name.startsWith(`${id}-`));
    if (engine) engines[engine]!.push(name.slice(engine.length + 1));
  }
  for (const list of Object.values(engines)) list.sort();
  const value = { engines, categories: [...CATEGORIES] };
  optionsCache = { at: Date.now(), value };
  return value;
}

const FORBIDDEN_KEYS = ["api_key", "hf_token", "token"];
const FORBIDDEN_ARGS = ["--api-key", "--port", "--host"];

/** Same rules as romeollmtool, checked before anything is written. */
export function validateFiche(yamlText: string): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  let doc: any;
  try {
    doc = parseYaml(yamlText);
  } catch (error) {
    return { errors: [`YAML invalide : ${error instanceof Error ? error.message : String(error)}`], warnings };
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return { errors: ["la fiche doit être un objet YAML"], warnings };
  }
  const engine = String(doc.engine ?? "");
  if (!ENGINE_IDS.includes(engine as any)) errors.push("engine doit être vllm, sglang ou llamaserver");
  const section = doc[engine] ?? {};
  if (!section.model) errors.push("le modèle (model:) est obligatoire");
  if (!section.version && !section.engine_dir) errors.push("version: (moteur partagé) ou engine_dir: est obligatoire");
  for (const key of FORBIDDEN_KEYS) {
    if (doc[key] !== undefined) errors.push(`${key} n'a pas sa place dans une fiche`);
  }
  const args: unknown[] = Array.isArray(section.extra_args) ? section.extra_args : [];
  for (const flag of FORBIDDEN_ARGS) {
    if (args.some((arg) => String(arg).startsWith(flag))) errors.push(`${flag} est interdit dans extra_args`);
  }
  const time = doc.slurm?.time;
  if (time !== undefined) {
    const match = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(String(time));
    if (!match) errors.push("slurm.time doit être au format HH:MM:SS");
    else if (Number(match[1]) > 24 || (Number(match[1]) === 24 && (Number(match[2]) > 0 || Number(match[3]) > 0))) {
      errors.push("slurm.time ne peut pas dépasser 24:00:00");
    }
  } else {
    warnings.push("slurm.time absent : la valeur par défaut de romeollmtool s'appliquera");
  }
  if (doc.slurm?.constraint && doc.slurm.constraint !== "armgpu") {
    warnings.push("constraint n'est pas armgpu : les modèles tournent sur les nœuds GPU");
  }
  if (doc.slurm?.memory && !/^\d+[GMT]$/i.test(String(doc.slurm.memory))) {
    errors.push("slurm.memory doit ressembler à 128G");
  }
  if (doc.verified !== undefined && doc.verified !== "experimental") {
    warnings.push("verified est réservé au catalogue partagé ; laisse « experimental » sur une fiche perso");
  }
  return { errors, warnings };
}

export async function ficheSave(cfg: RomeoConfig, id: string, yamlText: string) {
  assertId(id, "identifiant");
  let doc: any;
  try {
    doc = parseYaml(yamlText);
  } catch (error) {
    throw new Error(`YAML invalide : ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new Error("la fiche doit être un objet YAML");
  doc.id = id;
  const cleaned = toYaml(doc, { lineWidth: 0 });
  const { errors } = validateFiche(cleaned);
  if (errors.length) throw new Error(errors.join(" · "));
  const path = `${CONFIG_DIR}/${id}.yaml`;
  const remote =
    `mkdir -p ${CONFIG_DIR} && umask 077 && cat > ${path}.tmp && ` +
    `chmod 600 ${path}.tmp && mv ${path}.tmp ${path} && echo ok`;
  await sshInput(cfg, remote, cleaned.endsWith("\n") ? cleaned : `${cleaned}\n`);
  return { path: `~/.romeollmtool/configs/${id}.yaml` };
}

export async function ficheDelete(cfg: RomeoConfig, id: string) {
  assertId(id, "identifiant");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const remote =
    `if [ -f ${CONFIG_DIR}/${id}.yaml ]; then mv ${CONFIG_DIR}/${id}.yaml ${CONFIG_DIR}/${id}.yaml.deleted-${stamp}; echo moved; ` +
    `else echo absent; fi`;
  const out = await ssh(cfg, remote, 20000);
  return { deleted: out.trim() === "moved", backup: out.trim() === "moved" ? `~/.romeollmtool/configs/${id}.yaml.deleted-${stamp}` : "" };
}
