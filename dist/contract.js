import { Type } from "typebox";
import { defineFeatureContract } from "openclaw/plugin-sdk/feature-contract";
/** One launchable romeollmtool fiche, merged with its live Slurm/gateway state. */
const Fiche = Type.Object({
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
    state: Type.String(),
    jobId: Type.Optional(Type.String()),
    jobState: Type.Optional(Type.String()),
    startEstimate: Type.Optional(Type.String()),
    reason: Type.Optional(Type.String()),
}, { additionalProperties: false });
export const contract = defineFeatureContract({
    pluginId: "romeo-models",
    operations: {
        catalog: {
            kind: "query",
            description: "List romeollmtool fiches with their live state on ROMEO.",
            input: Type.Object({ refresh: Type.Optional(Type.Boolean()) }, { additionalProperties: false }),
            output: Type.Object({
                reachable: Type.Boolean(),
                error: Type.Optional(Type.String()),
                projectCode: Type.String(),
                timeLimit: Type.String(),
                provider: Type.String(),
                gateway: Type.Object({
                    running: Type.Boolean(),
                    port: Type.Optional(Type.Integer()),
                    expiresAt: Type.Optional(Type.Number()),
                    ready: Type.Array(Type.String()),
                    error: Type.Optional(Type.String()),
                }, { additionalProperties: false }),
                fiches: Type.Array(Fiche),
                providerModels: Type.Array(Type.String()),
            }, { additionalProperties: false }),
        },
        launch: {
            kind: "action",
            description: "Submit a romeollmtool job for a fiche.",
            input: Type.Object({
                fiche: Type.String({ minLength: 1, maxLength: 128 }),
                projectCode: Type.String({ minLength: 1, maxLength: 64 }),
                timeLimit: Type.String({ pattern: "^[0-9]{1,2}:[0-9]{2}:[0-9]{2}$" }),
            }, { additionalProperties: false }),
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
        logs: {
            kind: "query",
            description: "Tail the Slurm logs of a romeollmtool job.",
            input: Type.Object({ jobId: Type.String({ pattern: "^[0-9]+$" }), lines: Type.Integer({ minimum: 1, maximum: 500 }) }, { additionalProperties: false }),
            output: Type.Object({ text: Type.String() }, { additionalProperties: false }),
        },
        sync_models: {
            kind: "action",
            description: "Declare every catalog fiche in models.providers so OpenClaw can use them.",
            input: Type.Object({}, { additionalProperties: false }),
            output: Type.Object({ count: Type.Integer(), provider: Type.String() }, { additionalProperties: false }),
        },
    },
    events: {},
});
