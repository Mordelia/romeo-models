import { parse as parseYaml, stringify as toYaml } from "yaml";
const ENGINES = ["vllm", "sglang", "llamaserver"];
const TASKS = [
    ["", "chat (défaut)"],
    ["embed", "embeddings"],
    ["score", "rerank / score"],
    ["transcription", "transcription audio"],
    ["image", "génération d'images"],
];
function blankDraft() {
    return {
        id: "",
        display_name: "",
        engine: "vllm",
        version: "",
        model: "",
        served_model_name: "",
        task: "",
        omni: false,
        category: ["general"],
        license: "",
        license_usage: "open",
        nodes: 1,
        gpus: 1,
        cpus: 8,
        memory: "64G",
        time: "24:00:00",
        extra_args: "",
        env: "",
        download_to: "",
    };
}
function fromFiche(doc) {
    const engine = ENGINES.includes(doc?.engine) ? doc.engine : "vllm";
    const section = doc?.[engine] ?? {};
    return {
        id: String(doc?.id ?? ""),
        display_name: String(doc?.display_name ?? ""),
        engine,
        version: String(section.version ?? ""),
        model: String(section.model ?? ""),
        served_model_name: String(section.served_model_name ?? ""),
        task: String(section.task ?? ""),
        omni: section.omni === true,
        category: Array.isArray(doc?.category) ? doc.category.map(String) : [],
        license: String(doc?.license ?? ""),
        license_usage: String(doc?.license_usage ?? ""),
        nodes: Number(doc?.slurm?.nodes ?? 1),
        gpus: Number(doc?.slurm?.gpus ?? 1),
        cpus: Number(doc?.slurm?.cpus ?? 8),
        memory: String(doc?.slurm?.memory ?? "64G"),
        time: String(doc?.slurm?.time ?? "24:00:00"),
        extra_args: Array.isArray(section.extra_args) ? section.extra_args.join("\n") : "",
        env: Object.entries(doc?.env ?? {}).map(([key, value]) => `${key}=${value}`).join("\n"),
        download_to: String(section.download_to ?? ""),
    };
}
function toFiche(draft, base) {
    const fiche = { ...(base ?? {}) };
    fiche.id = draft.id;
    fiche.display_name = draft.display_name || draft.id;
    fiche.engine = draft.engine;
    fiche.category = draft.category.length ? draft.category : ["general"];
    if (draft.license)
        fiche.license = draft.license;
    else
        delete fiche.license;
    if (draft.license_usage)
        fiche.license_usage = draft.license_usage;
    else
        delete fiche.license_usage;
    // Verification belongs to the shared catalog; a personal fiche must not inherit it.
    for (const key of ["verified", "verified_at", "verified_by", "verified_note"])
        delete fiche[key];
    const section = { ...(base?.[draft.engine] ?? {}) };
    section.version = draft.version;
    section.model = draft.model;
    if (draft.served_model_name)
        section.served_model_name = draft.served_model_name;
    else
        delete section.served_model_name;
    if (draft.task)
        section.task = draft.task;
    else
        delete section.task;
    if (draft.omni)
        section.omni = true;
    else
        delete section.omni;
    if (draft.download_to)
        section.download_to = draft.download_to;
    else
        delete section.download_to;
    const args = draft.extra_args.split("\n").map((line) => line.trim()).filter(Boolean);
    if (args.length)
        section.extra_args = args;
    else
        delete section.extra_args;
    fiche[draft.engine] = section;
    for (const engine of ENGINES)
        if (engine !== draft.engine)
            delete fiche[engine];
    fiche.slurm = {
        ...(base?.slurm ?? {}),
        time: draft.time,
        nodes: draft.nodes,
        gpus: draft.gpus,
        cpus: draft.cpus,
        memory: draft.memory,
        constraint: "armgpu",
    };
    const env = {};
    for (const line of draft.env.split("\n")) {
        const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
        if (match)
            env[match[1]] = match[2];
    }
    if (Object.keys(env).length)
        fiche.env = env;
    else
        delete fiche.env;
    return fiche;
}
function localErrors(draft) {
    const errors = [];
    if (!/^[a-z0-9][a-z0-9._-]{0,80}$/.test(draft.id)) {
        errors.push("identifiant : minuscules, chiffres, point, tiret (il devient le nom du fichier)");
    }
    if (!draft.model.trim())
        errors.push("le modèle est obligatoire (identifiant HuggingFace ou chemin absolu)");
    if (!draft.version.trim())
        errors.push("la version du moteur est obligatoire");
    if (!/^\d{1,2}:\d{2}:\d{2}$/.test(draft.time))
        errors.push("durée au format HH:MM:SS");
    else {
        const [h, m, s] = draft.time.split(":").map(Number);
        if (h > 24 || (h === 24 && (m > 0 || s > 0)))
            errors.push("durée maximale : 24:00:00");
    }
    if (!Number.isInteger(draft.gpus) || draft.gpus < 1)
        errors.push("au moins un GPU");
    if (!Number.isInteger(draft.nodes) || draft.nodes < 1)
        errors.push("au moins un nœud");
    if (!/^\d+[GMT]$/i.test(draft.memory))
        errors.push("mémoire au format 64G");
    if (draft.extra_args.split("\n").some((line) => /^\s*--(api-key|port|host)\b/.test(line))) {
        errors.push("--api-key, --port et --host sont interdits dans les arguments");
    }
    return errors;
}
let optionsCache = null;
export async function openEditor(api, id) {
    const { el, call } = api;
    if (!optionsCache) {
        const fetched = await call("fiche_options", {});
        optionsCache = fetched ?? { engines: {}, categories: [] };
    }
    const options = optionsCache;
    let base = {};
    let source = "none";
    if (id) {
        const got = await call("fiche_get", { id });
        if (!got)
            return;
        source = got.source;
        try {
            base = parseYaml(got.yaml) ?? {};
        }
        catch (error) {
            api.fail(`fiche illisible : ${error instanceof Error ? error.message : String(error)}`);
            return;
        }
    }
    let draft = id ? fromFiche(base) : blankDraft();
    if (!id)
        draft.id = "";
    const dialog = el("dialog", "romeo-dialog romeo-editor");
    const title = el("h2");
    title.textContent = id ? `Modifier ${id}` : "Nouvelle fiche";
    const subtitle = el("p", "romeo-editor-sub", source === "catalog"
        ? "Cette fiche vient du catalogue partagé : l'enregistrer crée une surcharge personnelle, le catalogue n'est pas modifié."
        : "Écrite dans ~/.romeollmtool/configs/ ; elle apparaît aussitôt dans la liste.");
    const form = el("div", "romeo-editor-form");
    const yamlBox = el("textarea", "romeo-editor-yaml");
    yamlBox.spellcheck = false;
    const yamlDetails = el("details", "romeo-editor-yaml-details");
    const yamlSummary = el("summary", undefined, "YAML généré");
    const expertToggle = el("input");
    expertToggle.type = "checkbox";
    expertToggle.id = "romeo-editor-expert";
    const expertLabel = el("label", "romeo-editor-expert");
    expertLabel.append(expertToggle, document.createTextNode(" modifier le YAML à la main"));
    yamlDetails.append(yamlSummary, expertLabel, yamlBox);
    const messages = el("div", "romeo-editor-messages");
    const footer = el("div", "romeo-dialog-footer");
    const cancel = el("button", "romeo-btn", "Annuler");
    const save = el("button", "romeo-btn romeo-primary", "Enregistrer");
    save.type = "button";
    const remove = el("button", "romeo-btn romeo-danger", "Supprimer");
    if (!id || source !== "perso")
        remove.hidden = true;
    footer.append(remove, cancel, save);
    const grid = el("div", "romeo-editor-grid");
    form.append(grid);
    dialog.append(title, subtitle, form, yamlDetails, messages, footer);
    // --- field helpers -------------------------------------------------------
    const input = (type = "text") => {
        const node = el("input");
        node.type = type;
        return node;
    };
    const field = (label, control, hint) => {
        const wrap = el("label", "romeo-field");
        wrap.append(el("span", "romeo-field-label", label), control);
        if (hint)
            wrap.append(el("span", "romeo-field-hint", hint));
        return wrap;
    };
    const section = (legend) => {
        const box = el("fieldset", "romeo-editor-section");
        box.append(el("legend", undefined, legend));
        return box;
    };
    const idInput = input();
    idInput.value = draft.id;
    idInput.readOnly = Boolean(id);
    idInput.oninput = () => {
        draft.id = idInput.value.trim();
        renderYaml();
    };
    const nameInput = input();
    nameInput.value = draft.display_name;
    nameInput.oninput = () => {
        draft.display_name = nameInput.value;
        renderYaml();
    };
    const engineSelect = el("select");
    for (const engine of ENGINES) {
        const option = el("option", undefined, engine);
        option.value = engine;
        engineSelect.append(option);
    }
    engineSelect.value = draft.engine;
    const versionSelect = el("select");
    const fillVersions = () => {
        versionSelect.replaceChildren();
        const versions = options.engines[draft.engine] ?? [];
        if (!versions.length) {
            const option = el("option", undefined, draft.version || "(aucune version installée)");
            option.value = draft.version;
            versionSelect.append(option);
            return;
        }
        if (draft.version && !versions.includes(draft.version)) {
            const option = el("option", undefined, `${draft.version} (non installée)`);
            option.value = draft.version;
            versionSelect.append(option);
        }
        for (const version of versions) {
            const option = el("option", undefined, version);
            option.value = version;
            versionSelect.append(option);
        }
        versionSelect.value = draft.version || versions[versions.length - 1];
        draft.version = versionSelect.value;
    };
    engineSelect.onchange = () => {
        draft.engine = engineSelect.value;
        draft.version = "";
        fillVersions();
        renderYaml();
    };
    versionSelect.onchange = () => {
        draft.version = versionSelect.value;
        renderYaml();
    };
    fillVersions();
    const modelInput = input();
    modelInput.placeholder = "org/modele ou /scratch_p/…";
    modelInput.value = draft.model;
    modelInput.oninput = () => {
        draft.model = modelInput.value;
        renderYaml();
    };
    const servedInput = input();
    servedInput.placeholder = "optionnel (défaut : identifiant du modèle)";
    servedInput.value = draft.served_model_name;
    servedInput.oninput = () => {
        draft.served_model_name = servedInput.value;
        renderYaml();
    };
    const taskSelect = el("select");
    for (const [value, label] of TASKS) {
        const option = el("option", undefined, label);
        option.value = value;
        taskSelect.append(option);
    }
    taskSelect.value = draft.task;
    taskSelect.onchange = () => {
        draft.task = taskSelect.value;
        renderYaml();
    };
    const omniBox = input("checkbox");
    omniBox.checked = draft.omni;
    omniBox.onchange = () => {
        draft.omni = omniBox.checked;
        renderYaml();
    };
    const omniLabel = el("label", "romeo-check");
    omniLabel.append(omniBox, document.createTextNode(" moteur vllm-omni (TTS)"));
    const categoryBoxes = [];
    const categoryWrap = el("div", "romeo-check-grid");
    for (const category of options.categories) {
        const box = input("checkbox");
        box.checked = draft.category.includes(category);
        box.onchange = () => {
            draft.category = categoryBoxes.filter((entry) => entry.box.checked).map((entry) => entry.value);
            renderYaml();
        };
        categoryBoxes.push({ value: category, box });
        const label = el("label", "romeo-check");
        label.append(box, document.createTextNode(` ${category}`));
        categoryWrap.append(label);
    }
    const number = (value, min = 1) => {
        const node = input("number");
        node.min = String(min);
        node.value = String(value);
        return node;
    };
    const nodesInput = number(draft.nodes);
    nodesInput.oninput = () => {
        draft.nodes = Number(nodesInput.value);
        renderYaml();
    };
    const gpusInput = number(draft.gpus);
    gpusInput.oninput = () => {
        draft.gpus = Number(gpusInput.value);
        renderYaml();
    };
    const cpusInput = number(draft.cpus);
    cpusInput.oninput = () => {
        draft.cpus = Number(cpusInput.value);
        renderYaml();
    };
    const memoryInput = input();
    memoryInput.value = draft.memory;
    memoryInput.oninput = () => {
        draft.memory = memoryInput.value;
        renderYaml();
    };
    const timeInput = input();
    timeInput.value = draft.time;
    timeInput.oninput = () => {
        draft.time = timeInput.value;
        renderYaml();
    };
    const licenseInput = input();
    licenseInput.placeholder = "MIT, Apache 2.0, …";
    licenseInput.value = draft.license;
    licenseInput.oninput = () => {
        draft.license = licenseInput.value;
        renderYaml();
    };
    const argsArea = el("textarea", "romeo-editor-args");
    argsArea.placeholder = "--max-model-len 131072\n--gpu-memory-utilization 0.9";
    argsArea.value = draft.extra_args;
    argsArea.oninput = () => {
        draft.extra_args = argsArea.value;
        renderYaml();
    };
    const envArea = el("textarea", "romeo-editor-args");
    envArea.placeholder = "NCCL_IB_HCA=mlx5_0,mlx5_1";
    envArea.value = draft.env;
    envArea.oninput = () => {
        draft.env = envArea.value;
        renderYaml();
    };
    const downloadInput = input();
    downloadInput.placeholder = "/scratch_p/<login>/modeles";
    downloadInput.value = draft.download_to;
    downloadInput.oninput = () => {
        draft.download_to = downloadInput.value;
        renderYaml();
    };
    const identity = section("Identité");
    const identityRow = el("div", "romeo-field-row");
    identityRow.append(field("Identifiant", idInput, "nom du fichier, minuscules"), field("Nom affiché", nameInput));
    identity.append(identityRow, field("Catégories", categoryWrap));
    const modelSection = section("Modèle");
    const engineRow = el("div", "romeo-field-row");
    engineRow.append(field("Moteur", engineSelect), field("Version", versionSelect));
    modelSection.append(engineRow, field("Modèle", modelInput), field("Nom servi par l'API", servedInput), field("Type de service", taskSelect), omniLabel);
    const resources = section("Ressources");
    const resourceRow = el("div", "romeo-field-row");
    resourceRow.append(field("Nœuds", nodesInput), field("GPU par nœud", gpusInput), field("CPU", cpusInput));
    const resourceRow2 = el("div", "romeo-field-row");
    resourceRow2.append(field("Mémoire", memoryInput, "ex. 128G"), field("Durée max", timeInput, "24:00:00 au plus"));
    resources.append(resourceRow, resourceRow2);
    const advanced = el("details", "romeo-editor-section");
    advanced.append(el("summary", undefined, "Avancé"));
    advanced.append(field("Arguments du moteur", argsArea, "un par ligne"), field("Variables d'environnement", envArea, "UNE=VALEUR par ligne"));
    const advRow = el("div", "romeo-field-row");
    advRow.append(field("Télécharger le modèle dans", downloadInput), field("Licence", licenseInput));
    advanced.append(advRow);
    grid.append(identity, modelSection, resources, advanced);
    // --- YAML preview / expert mode -----------------------------------------
    let expert = false;
    function renderYaml() {
        if (expert)
            return;
        try {
            yamlBox.value = toYaml(toFiche(draft, base), { lineWidth: 0 });
        }
        catch {
            yamlBox.value = "";
        }
    }
    function refreshDisabled() {
        for (const node of [idInput, nameInput, engineSelect, versionSelect, modelInput, servedInput, taskSelect, omniBox, nodesInput, gpusInput, cpusInput, memoryInput, timeInput, licenseInput, argsArea, envArea, downloadInput, ...categoryBoxes.map((entry) => entry.box)]) {
            node.disabled = expert;
        }
    }
    expertToggle.onchange = () => {
        expert = expertToggle.checked;
        if (expert) {
            renderYaml();
        }
        else {
            try {
                const parsed = parseYaml(yamlBox.value);
                if (parsed && typeof parsed === "object") {
                    base = parsed;
                    draft = fromFiche(parsed);
                    idInput.value = draft.id;
                    nameInput.value = draft.display_name;
                    modelInput.value = draft.model;
                    servedInput.value = draft.served_model_name;
                    argsArea.value = draft.extra_args;
                    envArea.value = draft.env;
                    downloadInput.value = draft.download_to;
                }
            }
            catch (error) {
                showMessages([`YAML invalide : ${error instanceof Error ? error.message : String(error)}`], []);
                expertToggle.checked = true;
                expert = true;
            }
        }
        refreshDisabled();
        renderYaml();
    };
    refreshDisabled();
    renderYaml();
    function showMessages(errors, warnings) {
        messages.replaceChildren();
        for (const error of errors)
            messages.append(el("div", "romeo-msg romeo-msg-error", `✗ ${error}`));
        for (const warning of warnings)
            messages.append(el("div", "romeo-msg romeo-msg-warn", `! ${warning}`));
    }
    // --- actions -------------------------------------------------------------
    const close = () => {
        dialog.close();
        dialog.remove();
    };
    cancel.onclick = close;
    save.onclick = async () => {
        const yamlText = expert ? yamlBox.value : toYaml(toFiche(draft, base), { lineWidth: 0 });
        const ficheId = draft.id.trim();
        if (!ficheId) {
            showMessages(["identifiant obligatoire"], []);
            return;
        }
        if (!expert) {
            const errors = localErrors({ ...draft, id: ficheId });
            if (errors.length) {
                showMessages(errors, []);
                return;
            }
        }
        save.disabled = true;
        const result = await call("fiche_save", { id: ficheId, yaml: yamlText }, true);
        save.disabled = false;
        if (!result)
            return;
        close();
        await api.onSaved();
    };
    remove.onclick = async () => {
        if (!confirm(`Supprimer la fiche « ${draft.id} » ?\nLe fichier est déplacé en .deleted-… (réversible).`))
            return;
        remove.disabled = true;
        const result = await call("fiche_delete", { id: draft.id }, true);
        remove.disabled = false;
        if (!result)
            return;
        close();
        if (result.deleted)
            api.fail(`fiche supprimée, sauvegarde dans ${result.backup}`);
        await api.onSaved();
    };
    document.body.append(dialog);
    dialog.showModal();
    idInput.focus();
}
