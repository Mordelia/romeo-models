import { defineControlUiPlugin } from "openclaw/plugin-sdk/control-ui";
import { createFeatureClient } from "openclaw/plugin-sdk/feature-contract";
import { contract } from "./contract.js";
import { openEditor } from "./editor.js";
import "./control-ui.css";
const STATE_LABEL = {
    stopped: "arrêté",
    pending: "en file",
    starting: "démarrage",
    ready: "prêt",
    failed: "échec",
    cancelled: "annulé",
};
const STATE_ORDER = { ready: 0, starting: 1, pending: 2, failed: 3, cancelled: 4, stopped: 5 };
const CODE_KEY = "romeo-models.projectCode";
const TIME_KEY = "romeo-models.timeLimit";
const RESA_KEY = "romeo-models.reservation";
function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className)
        node.className = className;
    if (text !== undefined)
        node.textContent = text;
    return node;
}
function hoursLeft(expiresAt) {
    if (!expiresAt)
        return "";
    const hours = Math.max(0, Math.round((expiresAt - Date.now() / 1000) / 360) / 10);
    return `${hours} h restantes`;
}
function mount(container, context) {
    const feature = createFeatureClient(contract, context.host);
    let presented = context.presented;
    let timer = null;
    let statsTimer = null;
    let snapshot = null;
    let stats = null;
    let search = "";
    let category = "";
    let busy = false;
    const previous = new Map();
    let lastSynced = "";
    let lastSyncAt = 0;
    const root = el("section", "romeo-page");
    const head = el("header", "romeo-head");
    const title = el("h1", undefined, "ROMEO");
    const status = el("p", "romeo-status", "connexion…");
    const controls = el("div", "romeo-controls");
    const projectSelect = el("select", "romeo-code");
    projectSelect.setAttribute("aria-label", "Code projet Slurm");
    projectSelect.onchange = () => localStorage.setItem(CODE_KEY, projectSelect.value);
    const projectInput = el("input", "romeo-code");
    projectInput.placeholder = "code projet";
    projectInput.setAttribute("aria-label", "Code projet Slurm");
    projectInput.value = localStorage.getItem(CODE_KEY) ?? "";
    projectInput.oninput = () => localStorage.setItem(CODE_KEY, projectInput.value.trim());
    const advanced = el("details", "romeo-advanced");
    advanced.append(el("summary", undefined, "Options avancées"));
    const advancedBody = el("div", "romeo-advanced-body");
    const timeInput = el("input", "romeo-code");
    timeInput.placeholder = "durée (24:00:00)";
    timeInput.setAttribute("aria-label", "Durée du job");
    timeInput.value = localStorage.getItem(TIME_KEY) ?? "";
    timeInput.oninput = () => localStorage.setItem(TIME_KEY, timeInput.value.trim());
    const resaInput = el("input", "romeo-code");
    resaInput.placeholder = "réservation (optionnel)";
    resaInput.setAttribute("aria-label", "Réservation Slurm");
    resaInput.value = localStorage.getItem(RESA_KEY) ?? "";
    resaInput.oninput = () => localStorage.setItem(RESA_KEY, resaInput.value.trim());
    advancedBody.append(timeInput, resaInput);
    advanced.append(advancedBody);
    const newFicheButton = el("button", "romeo-btn", "Nouvelle fiche");
    const tunnelButton = el("button", "romeo-btn", "Reconnecter le tunnel");
    const gatewayButton = el("button", "romeo-btn", "Démarrer la gateway");
    const gatewayStopButton = el("button", "romeo-btn", "Arrêter la gateway");
    const syncButton = el("button", "romeo-btn", "Synchroniser les modèles");
    controls.append(projectSelect, projectInput, advanced, newFicheButton, tunnelButton, gatewayButton, gatewayStopButton, syncButton);
    const banner = el("p", "romeo-banner");
    banner.hidden = true;
    const bannerClose = el("button", "romeo-banner-close", "×");
    bannerClose.setAttribute("aria-label", "Masquer le message");
    bannerClose.onclick = () => {
        banner.hidden = true;
    };
    banner.append(bannerClose);
    const filters = el("div", "romeo-filters");
    const searchInput = el("input", "romeo-search");
    searchInput.placeholder = "filtrer…";
    searchInput.setAttribute("aria-label", "Filtrer les fiches");
    searchInput.oninput = () => {
        search = searchInput.value.trim().toLowerCase();
        render();
    };
    const categorySelect = el("select", "romeo-category");
    categorySelect.setAttribute("aria-label", "Catégorie");
    categorySelect.onchange = () => {
        category = categorySelect.value;
        render();
    };
    filters.append(searchInput, categorySelect);
    const table = el("table", "romeo-table");
    const tbody = el("tbody");
    const thead = el("thead");
    const headerRow = el("tr");
    for (const label of ["Fiche", "Moteur", "Ressources", "État", "Actions"])
        headerRow.append(el("th", undefined, label));
    thead.append(headerRow);
    table.append(thead, tbody);
    const tableWrap = el("div", "romeo-table-wrap");
    tableWrap.append(table);
    const dialog = el("dialog", "romeo-dialog");
    const dialogTitle = el("h2");
    const dialogBody = el("pre", "romeo-logs");
    const dialogFooter = el("div", "romeo-dialog-footer");
    const dialogClose = el("button", "romeo-btn", "Fermer");
    dialogFooter.append(dialogClose);
    dialog.append(dialogTitle, dialogBody, dialogFooter);
    dialogClose.onclick = () => dialog.close();
    const statsDetails = el("details", "romeo-stats");
    statsDetails.append(el("summary", undefined, "GPU·h (7 j)"));
    const statsBody = el("div", "romeo-stats-body", "chargement…");
    statsDetails.append(statsBody);
    head.append(title, status, controls, statsDetails, banner);
    root.append(head, filters, tableWrap, dialog);
    container.append(root);
    let dialogTimer = null;
    dialog.addEventListener("close", () => {
        if (dialogTimer)
            clearInterval(dialogTimer);
        dialogTimer = null;
    });
    function fail(message) {
        banner.textContent = message;
        banner.append(bannerClose);
        banner.hidden = false;
    }
    function clearError() {
        banner.hidden = true;
    }
    function projectCode() {
        const code = (projectSelect.hidden ? projectInput.value : projectSelect.value).trim();
        if (!code)
            throw new Error("renseigne le code projet Slurm");
        return code;
    }
    /** Reads are never blocked; writes are serialised and pause the background refresh. */
    async function call(operation, input, write = false) {
        if (write && busy)
            return null;
        if (write)
            busy = true;
        try {
            const result = (await feature.invoke(operation, input));
            if (write)
                clearError();
            return result;
        }
        catch (error) {
            fail(error instanceof Error ? error.message : String(error));
            return null;
        }
        finally {
            if (write)
                busy = false;
        }
    }
    const editorApi = {
        el,
        call,
        fail,
        onSaved: async () => {
            await refresh();
        },
    };
    newFicheButton.onclick = () => void openEditor(editorApi, undefined);
    function notify(fiche) {
        fail(`${fiche.name} est prêt — « Ouvrir le chat » est disponible.`);
        if ("Notification" in window && Notification.permission === "granted") {
            try {
                new Notification("ROMEO", { body: `${fiche.name} est prêt` });
            }
            catch {
                // notifications are best effort
            }
        }
    }
    async function refresh() {
        const next = await call("catalog", {});
        if (!next || context.signal.aborted)
            return;
        snapshot = next;
        if (!projectInput.value && next.projectCode)
            projectInput.value = next.projectCode;
        for (const fiche of next.fiches) {
            const before = previous.get(fiche.id);
            if (before && before !== "ready" && fiche.state === "ready")
                notify(fiche);
            previous.set(fiche.id, fiche.state);
        }
        render();
        schedule();
        void maybeSyncReady();
    }
    /** Keep the OpenClaw model picker to what is actually serving right now. */
    async function maybeSyncReady() {
        if (!snapshot || busy || !snapshot.gateway.running)
            return;
        const desired = snapshot.fiches
            .filter((fiche) => fiche.chat && fiche.state === "ready")
            .map((fiche) => fiche.servedName)
            .sort();
        const signature = desired.join(",");
        if (!lastSynced)
            lastSynced = [...snapshot.providerModels].sort().join(",");
        if (signature === lastSynced)
            return;
        if (Date.now() - lastSyncAt < 15000)
            return;
        lastSynced = signature;
        lastSyncAt = Date.now();
        const result = await call("sync_models", {}, true);
        if (result && snapshot) {
            snapshot.providerModels = result.models;
            render();
        }
    }
    async function refreshStats() {
        const next = await call("stats", { days: 7 });
        if (next && !context.signal.aborted) {
            stats = next;
            statsBody.replaceChildren();
            if (!next.byFiche.length)
                statsBody.append(el("div", "romeo-sub", "aucun job sur la période"));
            for (const row of next.byFiche.slice(0, 10)) {
                const line = el("div", "romeo-stats-row");
                line.append(el("span", undefined, row.fiche));
                line.append(el("span", "romeo-sub", `${row.gpuHours} GPU·h · ${row.jobs} job(s)`));
                statsBody.append(line);
            }
            render();
        }
    }
    async function loadProjects() {
        const result = await call("projects", {});
        if (!result)
            return;
        const saved = localStorage.getItem(CODE_KEY) ?? "";
        projectSelect.replaceChildren();
        for (const account of result.accounts) {
            const option = el("option", undefined, account);
            option.value = account;
            projectSelect.append(option);
        }
        projectSelect.hidden = result.accounts.length === 0;
        projectInput.hidden = result.accounts.length > 0;
        if (saved)
            projectSelect.value = saved;
        if (projectSelect.value)
            localStorage.setItem(CODE_KEY, projectSelect.value);
    }
    function schedule() {
        if (timer)
            clearInterval(timer);
        const active = snapshot?.fiches.some((f) => f.state === "pending" || f.state === "starting");
        timer = setInterval(() => {
            if (presented && !busy)
                void refresh();
        }, active ? 5000 : 15000);
    }
    function render() {
        if (!snapshot)
            return;
        const gateway = snapshot.gateway;
        const statsText = stats ? ` · ${stats.totalGpuHours} GPU·h / ${stats.days} j` : "";
        const tunnel = snapshot.tunnel;
        const tunnelText = tunnel.state === "up"
            ? `tunnel ${tunnel.port ?? ""}`
            : tunnel.state === "restarting"
                ? "tunnel en cours…"
                : tunnel.state === "failed"
                    ? `tunnel en échec${tunnel.error ? ` (${tunnel.error.slice(0, 60)})` : ""}`
                    : "tunnel arrêté";
        status.textContent = snapshot.reachable
            ? gateway.running
                ? `gateway ${gateway.port ?? ""} · ${hoursLeft(gateway.expiresAt)} · ${gateway.ready.length} prêt(s) · ${tunnelText}${statsText}`
                : `gateway arrêtée — lance-la pour rendre les modèles accessibles · ${tunnelText}${statsText}`
            : "ROMEO injoignable";
        gatewayButton.hidden = gateway.running;
        gatewayStopButton.hidden = !gateway.running;
        tunnelButton.hidden = tunnel.state === "up";
        const categories = [...new Set(snapshot.fiches.flatMap((f) => f.categories))].sort();
        if (categorySelect.options.length !== categories.length + 1) {
            categorySelect.replaceChildren(el("option", undefined, "toutes catégories"));
            categorySelect.options[0].value = "";
            for (const value of categories) {
                const option = el("option", undefined, value);
                option.value = value;
                categorySelect.append(option);
            }
            categorySelect.value = category;
        }
        const declared = new Set(snapshot.providerModels);
        const rows = snapshot.fiches
            .filter((f) => !search || `${f.name} ${f.id} ${f.model}`.toLowerCase().includes(search))
            .filter((f) => !category || f.categories.includes(category))
            .sort((a, b) => (STATE_ORDER[a.state] ?? 9) - (STATE_ORDER[b.state] ?? 9) || a.name.localeCompare(b.name));
        tbody.replaceChildren();
        for (const fiche of rows) {
            const row = el("tr", `romeo-row romeo-${fiche.state}`);
            const nameCell = el("td");
            nameCell.append(el("strong", undefined, fiche.name));
            if (fiche.verified && fiche.verified !== "true")
                nameCell.append(el("span", "romeo-badge", fiche.verified));
            if (fiche.state === "ready" && !declared.has(fiche.servedName)) {
                nameCell.append(el("span", "romeo-badge romeo-warn", "non déclaré"));
            }
            nameCell.append(el("div", "romeo-sub", fiche.id));
            const engineCell = el("td");
            engineCell.append(el("div", undefined, fiche.engine));
            engineCell.append(el("div", "romeo-sub", fiche.model.split("/").pop() ?? fiche.model));
            const resources = el("td", undefined, `${fiche.nodes}×${fiche.gpus} GPU · ${fiche.memory}`);
            const stateCell = el("td");
            stateCell.append(el("span", `romeo-state romeo-${fiche.state}`, STATE_LABEL[fiche.state] ?? fiche.state));
            if (fiche.jobId)
                stateCell.append(el("div", "romeo-sub", `job ${fiche.jobId}`));
            if (fiche.startEstimate && fiche.state === "pending") {
                stateCell.append(el("div", "romeo-sub", `début estimé ${fiche.startEstimate.slice(11)}`));
            }
            if (fiche.startEstimate && fiche.state === "starting") {
                const started = Date.parse(fiche.startEstimate.replace(" ", "T"));
                if (Number.isFinite(started)) {
                    const minutes = Math.max(0, Math.round((Date.now() - started) / 60000));
                    stateCell.append(el("div", "romeo-sub", `depuis ${minutes} min${minutes >= 5 ? " · compilation du moteur, c'est normal" : ""}`));
                }
            }
            if (fiche.reason)
                stateCell.append(el("div", "romeo-sub", fiche.reason));
            const actions = el("td", "romeo-actions");
            const launch = (label, second) => {
                const button = el("button", `romeo-btn ${second ? "" : "romeo-primary"}`, label);
                button.onclick = async () => {
                    button.disabled = true;
                    try {
                        const code = projectCode();
                        const time = timeInput.value.trim() || snapshot.timeLimit;
                        const reservation = resaInput.value.trim() || undefined;
                        const summary = `${fiche.nodes}×${fiche.gpus} GPU, ${time}`;
                        if (!confirm(`Lancer « ${fiche.name} » sur ${summary} ?\nCompte ${code}${reservation ? `, réservation ${reservation}` : ""}.`)) {
                            button.disabled = false;
                            return;
                        }
                        const result = await call("launch", {
                            fiche: fiche.id,
                            projectCode: code,
                            timeLimit: time,
                            reservation,
                        }, true);
                        if (result)
                            await refresh();
                    }
                    catch (error) {
                        fail(error instanceof Error ? error.message : String(error));
                    }
                    finally {
                        button.disabled = false;
                    }
                };
                actions.append(button);
            };
            if (fiche.state === "stopped")
                launch("Lancer", false);
            if (fiche.state === "failed" || fiche.state === "cancelled")
                launch("Relancer", false);
            if (fiche.state === "ready" || fiche.state === "starting")
                launch("2ᵉ instance", true);
            if (fiche.jobId && fiche.state !== "failed" && fiche.state !== "cancelled") {
                const stopButton = el("button", "romeo-btn", "Annuler");
                stopButton.onclick = async () => {
                    if (!confirm(`Annuler le job ${fiche.jobId} ?`))
                        return;
                    stopButton.disabled = true;
                    if (await call("stop", { jobId: fiche.jobId }, true))
                        await refresh();
                    stopButton.disabled = false;
                };
                actions.append(stopButton);
            }
            if (fiche.state === "ready" && !fiche.chat) {
                actions.append(el("span", "romeo-api", `API ${fiche.api}`));
            }
            if (fiche.state === "ready" && fiche.chat) {
                const chatButton = el("button", "romeo-btn romeo-primary", "Ouvrir le chat");
                chatButton.onclick = async () => {
                    chatButton.disabled = true;
                    try {
                        await openChat(fiche);
                    }
                    catch (error) {
                        fail(error instanceof Error ? error.message : String(error));
                    }
                    finally {
                        chatButton.disabled = false;
                    }
                };
                actions.append(chatButton);
            }
            if (fiche.jobId) {
                const logsButton = el("button", "romeo-btn", "Logs");
                logsButton.onclick = () => openLogs(fiche);
                actions.append(logsButton);
            }
            const editButton = el("button", "romeo-btn", fiche.source === "perso" ? "Éditer" : "Dupliquer");
            editButton.onclick = () => void openEditor(editorApi, fiche.id);
            actions.append(editButton);
            const verifyButton = el("button", "romeo-btn", "Vérifier");
            if (fiche.verifyAt) {
                verifyButton.title = `Dernier verify : ${new Date(fiche.verifyAt).toLocaleString()}`;
                verifyButton.append(el("span", "romeo-verify-date", new Date(fiche.verifyAt).toLocaleDateString()));
            }
            verifyButton.onclick = () => openVerify(fiche);
            actions.append(verifyButton);
            row.append(nameCell, engineCell, resources, stateCell, actions);
            tbody.append(row);
        }
        if (!rows.length) {
            const row = el("tr");
            const cell = el("td", "romeo-empty", "aucune fiche");
            cell.colSpan = 5;
            row.append(cell);
            tbody.append(row);
        }
    }
    function openLogs(fiche) {
        dialogTitle.textContent = `Logs · ${fiche.name}`;
        dialogBody.textContent = "chargement…";
        dialogFooter.replaceChildren(dialogClose);
        dialog.showModal();
        const load = async () => {
            const result = await call("logs", { jobId: fiche.jobId, lines: 120 });
            if (!result || !dialog.open)
                return;
            const atBottom = dialogBody.scrollTop + dialogBody.clientHeight >= dialogBody.scrollHeight - 24;
            dialogBody.textContent = result.text || "(vide)";
            if (atBottom)
                dialogBody.scrollTop = dialogBody.scrollHeight;
        };
        void load();
        if (dialogTimer)
            clearInterval(dialogTimer);
        dialogTimer = setInterval(() => {
            if (dialog.open)
                void load();
        }, 2000);
    }
    function openVerify(fiche) {
        let code;
        try {
            code = projectCode();
        }
        catch (error) {
            fail(error instanceof Error ? error.message : String(error));
            return;
        }
        if (!confirm(`Vérifier « ${fiche.name} » ?\nUn vrai job Slurm est lancé puis arrêté (plusieurs minutes).`))
            return;
        dialogTitle.textContent = `Vérification · ${fiche.name}`;
        dialogBody.textContent = "démarrage…";
        const cancel = el("button", "romeo-btn", "Fermer");
        cancel.onclick = () => dialog.close();
        dialogFooter.replaceChildren(cancel);
        dialog.showModal();
        if (dialogTimer)
            clearInterval(dialogTimer);
        let poll = null;
        const stop = () => {
            if (poll)
                clearInterval(poll);
            poll = null;
        };
        dialog.addEventListener("close", stop, { once: true });
        void (async () => {
            const started = await call("verify_start", { fiche: fiche.id, projectCode: code }, true);
            if (!started) {
                dialogBody.textContent = "impossible de démarrer la vérification";
                return;
            }
            poll = setInterval(async () => {
                if (!dialog.open)
                    return stop();
                const result = await call("verify_status", {
                    fiche: fiche.id,
                });
                if (!result)
                    return;
                dialogBody.textContent = result.summary;
                if (!result.running) {
                    stop();
                    dialogTitle.textContent = `${result.ok ? "✓" : "✗"} Vérification · ${fiche.name}`;
                }
            }, 3000);
        })();
    }
    async function openChat(fiche) {
        const agentId = context.host.agents.defaultId ?? context.host.agents.selectedId;
        if (!agentId)
            throw new Error("aucun agent sélectionné");
        const model = `${snapshot.provider}/${fiche.servedName}`;
        const sessionKey = await context.host.sessions.create({ agentId, displayName: `ROMEO · ${fiche.name}` });
        if (!sessionKey)
            throw new Error("création de session refusée");
        await context.host.sessions.patch({ sessionKey, agentId }, { model });
        if (context.host.dock) {
            context.host.dock.openSession({ sessionKey, agentId, label: fiche.name, context: { page: "romeo" } });
        }
        else {
            context.host.sessions.open({ sessionKey, agentId });
        }
    }
    tunnelButton.onclick = async () => {
        tunnelButton.disabled = true;
        if (await call("tunnel_restart", {}, true))
            await refresh();
        tunnelButton.disabled = false;
    };
    gatewayButton.onclick = async () => {
        gatewayButton.disabled = true;
        if (await call("gateway_start", { hours: 24 }, true))
            await refresh();
        gatewayButton.disabled = false;
    };
    gatewayStopButton.onclick = async () => {
        if (!confirm("Arrêter la gateway ?\nLes modèles lancés restent en cours (--keep-jobs)."))
            return;
        gatewayStopButton.disabled = true;
        if (await call("gateway_stop", { keepJobs: true }, true))
            await refresh();
        gatewayStopButton.disabled = false;
    };
    syncButton.onclick = async () => {
        syncButton.disabled = true;
        const result = await call("sync_models", {}, true);
        syncButton.disabled = false;
        if (result) {
            if (snapshot)
                snapshot.providerModels = result.models;
            fail(`${result.count} modèles déclarés dans OpenClaw.`);
            await refresh();
        }
    };
    void loadProjects();
    void refresh();
    void refreshStats();
    statsTimer = setInterval(() => {
        if (presented && !busy)
            void refreshStats();
    }, 60000);
    return {
        update(next) {
            presented = next.presented;
            if (presented)
                void refresh();
        },
        dispose() {
            if (timer)
                clearInterval(timer);
            if (statsTimer)
                clearInterval(statsTimer);
            if (dialogTimer)
                clearInterval(dialogTimer);
            root.remove();
        },
    };
}
export default defineControlUiPlugin({
    id: contract.pluginId,
    activate(host) {
        host.ui.registerNavigation({ id: "romeo", label: "ROMEO", page: { id: "romeo" }, icon: "terminal" });
        host.ui.registerPage({ id: "romeo", label: "ROMEO", mount });
    },
});
