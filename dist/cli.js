import * as romeo from "./romeo.js";
function providerModels(ctx, providerId) {
    return ctx.config?.models?.providers?.[providerId];
}
/** `openclaw romeo …` — the deterministic entry point for scripts and cron. */
export function registerCli(ctx, getConfig) {
    const root = ctx.program.command("romeo").description("ROMEO romeollmtool models: tunnel, gateway, launch");
    root
        .command("status")
        .description("Show the tunnel, the gateway and the models that are ready")
        .action(async () => {
        const cfg = getConfig();
        const state = await romeo.status(cfg);
        console.log(`tunnel    ${state.tunnel.state} (port ${state.tunnel.port})`);
        console.log(`gateway   ${state.gateway.running ? "running" : "stopped"}${state.gateway.port ? ` (port ${state.gateway.port})` : ""}`);
        console.log(`ready     ${state.ready.length ? state.ready.join(", ") : "(none)"}`);
    });
    root
        .command("up")
        .description("Ensure the gateway and the tunnel, optionally launch a fiche")
        .option("--fiche <id>", "fiche to launch")
        .option("--project <code>", "Slurm project code")
        .option("--time <hh:mm:ss>", "wall time for the launched job")
        .action(async (options) => {
        const cfg = getConfig();
        let port = await romeo.remoteGatewayPort(cfg);
        if (port === null) {
            console.log("gateway arrêtée : démarrage");
            port = (await romeo.gateway_start(cfg, 24)).port;
        }
        const tunnel = await romeo.ensureTunnel(cfg, port);
        console.log(`tunnel ${tunnel.state} sur ${tunnel.port}${tunnel.error ? ` (${tunnel.error})` : ""}`);
        if (options.fiche) {
            const project = options.project || cfg.projectCode;
            if (!project)
                throw new Error("code projet manquant (--project ou plugin config)");
            const result = await romeo.launch(cfg, options.fiche, project, options.time || cfg.timeLimit);
            console.log(`job ${result.jobId} soumis pour ${options.fiche}`);
        }
    });
    root
        .command("down")
        .description("Stop the gateway (running jobs are kept)")
        .action(async () => {
        const cfg = getConfig();
        await romeo.gateway_stop(cfg, true);
        console.log("gateway arrêtée, jobs conservés ; le tunnel reste en place");
    });
    root
        .command("sync")
        .description("Declare the models that are ready in OpenClaw")
        .action(async () => {
        const cfg = getConfig();
        const result = await romeo.sync_models(cfg, providerModels(ctx, cfg.providerId));
        console.log(`${result.count} modèle(s) déclaré(s) : ${result.models.join(", ") || "(aucun)"}`);
    });
}
