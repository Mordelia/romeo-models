import { Type } from "typebox";
import { defineFeatureContract } from "openclaw/plugin-sdk/feature-contract";

/** One launchable romeollmtool fiche, merged with its live Slurm/gateway state. */
const Fiche = Type.Object(
  {
    id: Type.String(),
    name: Type.String(),
    engine: Type.String(),
    model: Type.String(),
    servedName: Type.String(),
    nodes: Type.Integer(),
    gpus: Type.Integer(),
    memory: Type.String(),
    verified: Type.String(),
    categories: Type.Array(Type.String()),
    license: Type.String(),
    source: Type.String(),
    chat: Type.Boolean(),
    api: Type.String(),
    state: Type.String(),
    jobId: Type.Optional(Type.String()),
    jobState: Type.Optional(Type.String()),
    startEstimate: Type.Optional(Type.String()),
    reason: Type.Optional(Type.String()),
    verifyAt: Type.Optional(Type.Number()),
  },
  { additionalProperties: false },
);

export const contract = defineFeatureContract({
  pluginId: "romeo-models",
  operations: {
    catalog: {
      kind: "query",
      description: "List romeollmtool fiches with their live state on ROMEO.",
      input: Type.Object({ refresh: Type.Optional(Type.Boolean()) }, { additionalProperties: false }),
      output: Type.Object(
        {
          reachable: Type.Boolean(),
          error: Type.Optional(Type.String()),
          projectCode: Type.String(),
          timeLimit: Type.String(),
          provider: Type.String(),
          tunnel: Type.Object(
            {
              state: Type.String(),
              port: Type.Optional(Type.Integer()),
              since: Type.Optional(Type.Number()),
              error: Type.Optional(Type.String()),
            },
            { additionalProperties: false },
          ),
          gateway: Type.Object(
            {
              running: Type.Boolean(),
              port: Type.Optional(Type.Integer()),
              expiresAt: Type.Optional(Type.Number()),
              ready: Type.Array(Type.String()),
              error: Type.Optional(Type.String()),
            },
            { additionalProperties: false },
          ),
          fiches: Type.Array(Fiche),
          providerModels: Type.Array(Type.String()),
        },
        { additionalProperties: false },
      ),
    },
    projects: {
      kind: "query",
      description: "Slurm accounts the user may bill, from sshare.",
      input: Type.Object({}, { additionalProperties: false }),
      output: Type.Object({ accounts: Type.Array(Type.String()) }, { additionalProperties: false }),
    },
    stats: {
      kind: "query",
      description: "GPU-hours per fiche over the last N days, from sacct.",
      input: Type.Object({ days: Type.Integer({ minimum: 1, maximum: 90 }) }, { additionalProperties: false }),
      output: Type.Object(
        {
          days: Type.Integer(),
          totalGpuHours: Type.Number(),
          byFiche: Type.Array(
            Type.Object(
              { fiche: Type.String(), gpuHours: Type.Number(), jobs: Type.Integer() },
              { additionalProperties: false },
            ),
          ),
        },
        { additionalProperties: false },
      ),
    },
    launch: {
      kind: "action",
      description: "Submit a romeollmtool job for a fiche.",
      input: Type.Object(
        {
          fiche: Type.String({ minLength: 1, maxLength: 128 }),
          projectCode: Type.String({ minLength: 1, maxLength: 64 }),
          timeLimit: Type.String({ pattern: "^[0-9]{1,2}:[0-9]{2}:[0-9]{2}$" }),
          reservation: Type.Optional(Type.String({ maxLength: 128 })),
        },
        { additionalProperties: false },
      ),
      output: Type.Object({ jobId: Type.String() }, { additionalProperties: false }),
    },
    stop: {
      kind: "action",
      description: "Cancel a romeollmtool job by job id.",
      input: Type.Object({ jobId: Type.String({ pattern: "^[0-9]+$" }) }, { additionalProperties: false }),
      output: Type.Object({ ok: Type.Boolean() }, { additionalProperties: false }),
    },
    gateway_start: {
      kind: "action",
      description: "Start the romeollmtool OpenAI-compatible gateway.",
      input: Type.Object({ hours: Type.Integer({ minimum: 1, maximum: 24 }) }, { additionalProperties: false }),
      output: Type.Object({ port: Type.Integer() }, { additionalProperties: false }),
    },
    tunnel_restart: {
      kind: "action",
      description: "Recreate the SSH tunnel towards the ROMEO gateway.",
      input: Type.Object({}, { additionalProperties: false }),
      output: Type.Object(
        {
          state: Type.String(),
          port: Type.Optional(Type.Integer()),
          since: Type.Optional(Type.Number()),
          error: Type.Optional(Type.String()),
        },
        { additionalProperties: false },
      ),
    },
    gateway_stop: {
      kind: "action",
      description: "Stop the gateway; keepJobs keeps the running models alive.",
      input: Type.Object({ keepJobs: Type.Boolean() }, { additionalProperties: false }),
      output: Type.Object({ ok: Type.Boolean() }, { additionalProperties: false }),
    },
    logs: {
      kind: "query",
      description: "Tail the Slurm logs of a romeollmtool job.",
      input: Type.Object(
        { jobId: Type.String({ pattern: "^[0-9]+$" }), lines: Type.Integer({ minimum: 1, maximum: 500 }) },
        { additionalProperties: false },
      ),
      output: Type.Object({ text: Type.String() }, { additionalProperties: false }),
    },
    verify_start: {
      kind: "action",
      description: "Start a detached romeollmtool verify run for a fiche.",
      input: Type.Object(
        {
          fiche: Type.String({ minLength: 1, maxLength: 128 }),
          projectCode: Type.String({ minLength: 1, maxLength: 64 }),
          timeLimit: Type.Optional(Type.String({ pattern: "^[0-9]{1,2}:[0-9]{2}:[0-9]{2}$" })),
        },
        { additionalProperties: false },
      ),
      output: Type.Object({ started: Type.Boolean() }, { additionalProperties: false }),
    },
    verify_status: {
      kind: "query",
      description: "Poll the report of a verify run.",
      input: Type.Object({ fiche: Type.String({ minLength: 1, maxLength: 128 }) }, { additionalProperties: false }),
      output: Type.Object(
        {
          running: Type.Boolean(),
          ok: Type.Optional(Type.Boolean()),
          summary: Type.String(),
        },
        { additionalProperties: false },
      ),
    },
    fiche_get: {
      kind: "query",
      description: "Read the raw YAML of a personal or catalog fiche.",
      input: Type.Object({ id: Type.String({ minLength: 1, maxLength: 128 }) }, { additionalProperties: false }),
      output: Type.Object({ source: Type.String(), yaml: Type.String() }, { additionalProperties: false }),
    },
    fiche_options: {
      kind: "query",
      description: "Engine versions installed on ROMEO and the catalog categories.",
      input: Type.Object({}, { additionalProperties: false }),
      output: Type.Object(
        {
          engines: Type.Record(Type.String(), Type.Array(Type.String())),
          categories: Type.Array(Type.String()),
        },
        { additionalProperties: false },
      ),
    },
    fiche_save: {
      kind: "action",
      description: "Validate and write a personal fiche under ~/.romeollmtool/configs.",
      input: Type.Object(
        { id: Type.String({ minLength: 1, maxLength: 128 }), yaml: Type.String({ maxLength: 200000 }) },
        { additionalProperties: false },
      ),
      output: Type.Object({ path: Type.String() }, { additionalProperties: false }),
    },
    fiche_delete: {
      kind: "action",
      description: "Move a personal fiche aside (never a catalog fiche).",
      input: Type.Object({ id: Type.String({ minLength: 1, maxLength: 128 }) }, { additionalProperties: false }),
      output: Type.Object({ deleted: Type.Boolean(), backup: Type.String() }, { additionalProperties: false }),
    },
    sync_models: {
      kind: "action",
      description: "Declare every catalog fiche in models.providers so OpenClaw can use them.",
      input: Type.Object({}, { additionalProperties: false }),
      output: Type.Object(
        { count: Type.Integer(), provider: Type.String(), models: Type.Array(Type.String()) },
        { additionalProperties: false },
      ),
    },
  },
  events: {},
});
