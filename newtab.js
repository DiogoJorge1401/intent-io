const DELAY_MS = 1500;

function storageGet(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function storageSet(items) {
    return new Promise((resolve) => chrome.storage.local.set(items, resolve));
}

function sendMessage(message) {
    return new Promise((resolve) => chrome.runtime.sendMessage(message, resolve));
}

async function initGate() {
    try {
        await sendMessage({ type: "initGate" });
    } catch {
        // ignore
    }
}

const PRESETS = [
    {
        id: "video",
        label: "Ver vídeo",
        requiresDetail: true,
        detailLabel: "Qual vídeo/canal?",
        detailPlaceholder: "Ex.: vídeo X, canal Y",
        hint: "Se for só um vídeo, escreva qual."
    },
    {
        id: "read",
        label: "Ler livro/manga",
        requiresDetail: true,
        detailLabel: "Qual livro/manga?",
        detailPlaceholder: "Ex.: capítulo 12 de ...",
        hint: "Torna a intenção específica (e mais difícil de virar fuga)."
    },
    {
        id: "research",
        label: "Fazer pesquisa",
        requiresDetail: false,
        detailLabel: "Sobre o quê? (opcional)",
        detailPlaceholder: "Ex.: API do Stripe / OAuth",
        hint: "Opcional, mas ajuda a manter foco."
    },
    {
        id: "email",
        label: "Responder e-mails",
        requiresDetail: false,
        detailLabel: "Qual e-mail? (opcional)",
        detailPlaceholder: "Ex.: cliente X / trabalho",
        hint: "Opcional."
    },
    {
        id: "docs",
        label: "Ler documentação",
        requiresDetail: false,
        detailLabel: "Qual doc? (opcional)",
        detailPlaceholder: "Ex.: MDN fetch / React hooks",
        hint: "Opcional."
    }
];

function normalize(s) {
    return String(s ?? "").trim().toLowerCase();
}

function withDetail(base, detail) {
    const d = String(detail ?? "").trim();
    return d ? `${base} — ${d}` : base;
}

function isVagueIntent(text) {
    const t = String(text ?? "").trim();
    if (!t) return false;

    // Regra simples: menos de duas palavras => intenção vaga.
    const words = t.match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9]+/g) || [];
    return words.length < 2;
}

async function getRecentIntents() {
    const { recentIntents = [] } = await storageGet(["recentIntents"]);
    return Array.isArray(recentIntents) ? recentIntents.filter((x) => typeof x === "string") : [];
}

async function pushRecentIntent(intentText) {
    const t = String(intentText ?? "").trim();
    if (!t) return;
    const existing = await getRecentIntents();
    const deduped = [t, ...existing.filter((x) => normalize(x) !== normalize(t))].slice(0, 10);
    await storageSet({ recentIntents: deduped });
}

function pad2(n) {
    return String(n).padStart(2, "0");
}

function nowLabel(date = new Date()) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function yyyyMmDd(date = new Date()) {
    const y = date.getFullYear();
    const m = pad2(date.getMonth() + 1);
    const d = pad2(date.getDate());
    return `${y}-${m}-${d}`;
}

function addDays(date, deltaDays) {
    const d = new Date(date);
    d.setDate(d.getDate() + deltaDays);
    return d;
}

function lastNDaysKeys(n, endDate = new Date()) {
    const out = [];
    for (let i = 0; i < n; i++) {
        out.push(yyyyMmDd(addDays(endDate, -i)));
    }
    return out;
}

function minutesLabel(value) {
    if (value === "free") return "livre";
    const n = Number(value);
    return Number.isFinite(n) ? `${n} min` : "?";
}

function safeHost(url) {
    try {
        return new URL(url).host;
    } catch {
        return "(sem site)";
    }
}

async function getTodayLogs() {
    const dayKey = yyyyMmDd();
    const { logsByDay = {} } = await storageGet(["logsByDay"]);
    return { dayKey, entries: Array.isArray(logsByDay[dayKey]) ? logsByDay[dayKey] : [] };
}

async function getLogsForDayKeys(dayKeys) {
    const { logsByDay = {} } = await storageGet(["logsByDay"]);
    const entries = [];
    for (const k of dayKeys) {
        const list = Array.isArray(logsByDay[k]) ? logsByDay[k] : [];
        for (const e of list) entries.push({ ...e, dayKey: k });
    }
    return entries;
}

function fmtDuration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return "—";
    const minutes = Math.round(ms / 60000);
    if (minutes < 60) return `${minutes} min`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h}h ${m}m`;
}

function dateTimeLabel(ts) {
    if (!Number.isFinite(ts)) return "—";
    const d = new Date(ts);
    return `${yyyyMmDd(d)} ${nowLabel(d)}`;
}

function entryDurationMs(e, now = Date.now()) {
    const startedAt = Number(e?.startedAt ?? NaN);
    if (!Number.isFinite(startedAt)) return 0;

    const endedAt = Number(e?.endedAt ?? NaN);
    if (Number.isFinite(endedAt)) return Math.max(0, endedAt - startedAt);

    // Sessão ainda aberta: mostra "até agora".
    return Math.max(0, now - startedAt);
}

function clampText(s, max = 72) {
    const t = String(s ?? "").trim();
    if (!t) return "—";
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function escapeHtml(text) {
    return String(text ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

function computeSummary(entries) {
    const now = Date.now();
    let totalMs = 0;
    let count = 0;

    const byHost = new Map();
    const byIntent = new Map();
    const byDay = new Map();

    for (const e of entries) {
        const ms = entryDurationMs(e, now);
        totalMs += ms;
        count += 1;

        const host = e.finalHost || e.lastHost || "(sem site)";
        const intent = clampText(e.intent, 120);

        const hostAgg = byHost.get(host) || { host, ms: 0, count: 0 };
        hostAgg.ms += ms;
        hostAgg.count += 1;
        byHost.set(host, hostAgg);

        const intentAgg = byIntent.get(intent) || { intent, ms: 0, count: 0 };
        intentAgg.ms += ms;
        intentAgg.count += 1;
        byIntent.set(intent, intentAgg);

        const dayKey = e.dayKey || "";
        if (dayKey) {
            const dayAgg = byDay.get(dayKey) || { dayKey, ms: 0, count: 0 };
            dayAgg.ms += ms;
            dayAgg.count += 1;
            byDay.set(dayKey, dayAgg);
        }
    }

    const topHosts = [...byHost.values()].sort((a, b) => b.ms - a.ms).slice(0, 8);
    const topIntents = [...byIntent.values()].sort((a, b) => b.ms - a.ms).slice(0, 8);
    const days = [...byDay.values()].sort((a, b) => (a.dayKey < b.dayKey ? 1 : -1)).slice(0, 7);

    return { totalMs, count, topHosts, topIntents, days };
}

function renderSummary(container, summary, rangeLabel) {
    container.innerHTML = "";

    const grid = document.createElement("div");
    grid.className = "summaryGrid";

    const a = document.createElement("div");
    a.className = "summaryBox";
    a.innerHTML = `
    <p class="summaryTitle">Resumo (${rangeLabel})</p>
    <div class="summaryList">
      <div class="summaryRow"><span>tempo total</span><span class="strong">${fmtDuration(summary.totalMs)}</span></div>
      <div class="summaryRow"><span>sessões</span><span class="strong">${summary.count}</span></div>
    </div>
  `;

    const b = document.createElement("div");
    b.className = "summaryBox";

    const hosts = summary.topHosts
        .map((h) => `<div class="summaryRow"><span>${h.host}</span><span class="strong">${fmtDuration(h.ms)}</span></div>`)
        .join("");

    b.innerHTML = `
    <p class="summaryTitle">Top domínios</p>
    <div class="summaryList">${hosts || "—"}</div>
  `;

    const c = document.createElement("div");
    c.className = "summaryBox";

    const intents = summary.topIntents
        .map((i) => `<div class="summaryRow"><span>${i.intent}</span><span class="strong">${fmtDuration(i.ms)}</span></div>`)
        .join("");

    c.innerHTML = `
    <p class="summaryTitle">Top intenções</p>
    <div class="summaryList">${intents || "—"}</div>
  `;

    const d = document.createElement("div");
    d.className = "summaryBox";

    const days = summary.days
        .map((x) => `<div class="summaryRow"><span>${x.dayKey}</span><span class="strong">${fmtDuration(x.ms)}</span></div>`)
        .join("");

    d.innerHTML = `
    <p class="summaryTitle">Por dia</p>
    <div class="summaryList">${days || "—"}</div>
  `;

    grid.appendChild(a);
    grid.appendChild(b);
    grid.appendChild(c);
    grid.appendChild(d);
    container.appendChild(grid);
}

function renderToday(container, entries, { showDay = false } = {}) {
    container.innerHTML = "";
    if (!entries.length) {
        container.textContent = "Nenhum registro ainda.";
        return;
    }

    for (const e of entries) {
        const details = document.createElement("details");
        details.className = "logItem";

        const summary = document.createElement("summary");
        summary.className = "logSummary";

        const left = document.createElement("div");
        left.className = "logLeft";

        const top = document.createElement("div");
        const host = e.finalHost || e.lastHost || "(sem site)";
        const extCount = Array.isArray(e.extensions) ? e.extensions.length : 0;
        const extBadge = extCount > 0 ? ` <span class="badge">+${extCount}</span>` : "";
        top.innerHTML = `<span class="strong">${host}</span> <span class="badge">${minutesLabel(e.planned)}</span>${extBadge}`;

        const bottom = document.createElement("div");
        const intent = (e.intent || "").trim();
        bottom.textContent = intent ? `intenção: “${clampText(intent, 90)}”` : "intenção: —";

        left.appendChild(top);
        left.appendChild(bottom);

        const right = document.createElement("div");
        right.className = "logRight";

        const state = document.createElement("div");
        if (e.endedAt) {
            state.textContent = fmtDuration((e.endedAt ?? 0) - (e.startedAt ?? 0));
        } else if (e.expiredAt) {
            state.textContent = "tempo acabou";
        } else {
            state.textContent = "em andamento";
        }

        const meta = document.createElement("div");
        const baseMeta = e.startedAt ? `início ${nowLabel(new Date(e.startedAt))}` : "";
        meta.textContent = showDay && e.dayKey ? `${e.dayKey} · ${baseMeta}` : baseMeta;

        right.appendChild(state);
        right.appendChild(meta);

        summary.appendChild(left);
        summary.appendChild(right);

        const body = document.createElement("div");
        body.className = "logDetails";

        const row1 = document.createElement("div");
        row1.className = "logDetailsRow";
        row1.innerHTML = `<span>início</span><span class="mono">${dateTimeLabel(Number(e.startedAt ?? NaN))}</span>`;

        const row2 = document.createElement("div");
        row2.className = "logDetailsRow";
        row2.innerHTML = `<span>fim</span><span class="mono">${Number.isFinite(Number(e.endedAt ?? NaN)) ? dateTimeLabel(Number(e.endedAt)) : "—"}</span>`;

        const row3 = document.createElement("div");
        row3.className = "logDetailsRow";
        row3.innerHTML = `<span>intenção</span><span class="mono">${escapeHtml(intent || "—")}</span>`;

        body.appendChild(row1);
        body.appendChild(row2);
        body.appendChild(row3);

        if (e.clarification) {
            const row4 = document.createElement("div");
            row4.className = "logDetailsRow";
            row4.innerHTML = `<span>clareza</span><span class="mono">${escapeHtml(String(e.clarification))}</span>`;
            body.appendChild(row4);
        }

        if (Array.isArray(e.extensions) && e.extensions.length) {
            const title = document.createElement("div");
            title.className = "logDetailsRow";
            title.innerHTML = `<span>extensões</span><span class="mono">${e.extensions.length}</span>`;
            body.appendChild(title);

            for (const ex of e.extensions.slice(-5).reverse()) {
                const r = document.createElement("div");
                r.className = "logDetailsRow";
                const at = Number(ex?.at ?? NaN);
                const mins = Number(ex?.minutes ?? NaN);
                const reason = String(ex?.reason ?? "").trim() || "—";
                r.innerHTML = `<span class="mono">+${Number.isFinite(mins) ? mins : 5}m</span><span class="mono">${dateTimeLabel(at)} · ${escapeHtml(clampText(reason, 80))}</span>`;
                body.appendChild(r);
            }
        }

        details.appendChild(summary);
        details.appendChild(body);
        container.appendChild(details);
    }
}

async function main() {
    await initGate();

    const openedAt = document.getElementById("openedAt");
    const subtitle = document.getElementById("subtitle");
    const delay = document.getElementById("delay");
    const form = document.getElementById("form");
    const intent = document.getElementById("intent");
    const duration = document.getElementById("duration");
    const onTimeout = document.getElementById("onTimeout");
    const start = document.getElementById("start");
    const presetsEl = document.getElementById("presets");
    const recentsEl = document.getElementById("recents");
    const detailWrap = document.getElementById("detailWrap");
    const detailLabel = document.getElementById("detailLabel");
    const detail = document.getElementById("detail");
    const detailHint = document.getElementById("detailHint");
    const clarifyWrap = document.getElementById("clarifyWrap");
    const clarifyLabel = document.getElementById("clarifyLabel");
    const clarify = document.getElementById("clarify");
    const clarifyHint = document.getElementById("clarifyHint");
    const activeSessionsWrap = document.getElementById("activeSessionsWrap");
    const activeSessionsEl = document.getElementById("activeSessions");
    const today = document.getElementById("today");
    const summaryEl = document.getElementById("summary");
    const refresh = document.getElementById("refresh");
    const range = document.getElementById("range");
    const logFilter = document.getElementById("logFilter");
    const clearFilter = document.getElementById("clearFilter");
    const logCount = document.getElementById("logCount");
    const showMore = document.getElementById("showMore");

    openedAt.textContent = `Você abriu uma nova aba às ${nowLabel()}.`;

    const params = new URLSearchParams(location.search);
    if (params.get("blocked") === "1") {
        subtitle.textContent = "Sem intenção explícita, não existe navegação.";
    } else if (params.get("timeout") === "1") {
        subtitle.textContent = "Você disse que ficaria só um tempo.";
    } else {
        subtitle.textContent = "Atrapalhar o impulso é o produto.";
    }

    delay.textContent = "(pausa intencional…)";
    let delayDone = false;

    let activeSessions = [];

    let allLogEntries = [];
    let listLimit = 30;

    function applyLogFilter(entries, q) {
        const query = String(q || "").trim().toLowerCase();
        if (!query) return entries;
        return entries.filter((e) => {
            const host = String(e.finalHost || e.lastHost || "(sem site)").toLowerCase();
            const intent = String(e.intent || "").toLowerCase();
            const dayKey = String(e.dayKey || "").toLowerCase();
            return host.includes(query) || intent.includes(query) || dayKey.includes(query);
        });
    }

    function renderLogList() {
        const mode = range?.value || "today";
        const showDay = mode === "7d";
        const q = logFilter?.value || "";

        const sorted = [...allLogEntries].sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
        const filtered = applyLogFilter(sorted, q);
        const visible = filtered.slice(0, listLimit);

        if (logCount) {
            const label = filtered.length === 1 ? "item" : "itens";
            const shown = Math.min(listLimit, filtered.length);
            logCount.textContent = filtered.length ? `${shown}/${filtered.length} ${label}` : "0 itens";
        }

        renderToday(today, visible, { showDay });

        if (showMore) {
            const remaining = filtered.length - visible.length;
            showMore.hidden = remaining <= 0;
            if (remaining > 0) {
                showMore.textContent = `mostrar mais (+${Math.min(20, remaining)})`;
            }
        }
    }

    let selectedPresetId = null;

    function getSelectedPreset() {
        return PRESETS.find((p) => p.id === selectedPresetId) || null;
    }

    function currentIntentText() {
        const base = (intent.value || "").trim();
        const p = getSelectedPreset();
        const d = (detail?.value || "").trim();

        if (!p) return base;

        // Só força detalhe se o texto ainda estiver "no trilho" do preset.
        // Se o usuário editar completamente, a intenção manual prevalece.
        const baseIsPreset = normalize(base) === normalize(p.label) || normalize(base).startsWith(normalize(p.label) + " ") || normalize(base).startsWith(normalize(p.label) + "—");
        if (!baseIsPreset) return base;

        return withDetail(p.label, d);
    }

    function needsClarificationNow() {
        return isVagueIntent(currentIntentText());
    }

    function updateClarifyVisibility() {
        const need = needsClarificationNow();
        if (!clarifyWrap) return;
        if (!need) {
            clarifyWrap.hidden = true;
            return;
        }

        clarifyWrap.hidden = false;
        clarifyLabel.textContent = "Seja específico: o que você quer obter?";
        clarifyHint.textContent = "Intenções vagas viram piloto automático. Uma linha só.";
    }

    function presetNeedsDetailNow() {
        const p = getSelectedPreset();
        if (!p) return false;
        const base = (intent.value || "").trim();
        const baseIsPreset = normalize(base) === normalize(p.label) || normalize(base).startsWith(normalize(p.label));
        return Boolean(p.requiresDetail && baseIsPreset);
    }

    function updateDetailVisibility() {
        const p = getSelectedPreset();
        if (!p) {
            detailWrap.hidden = true;
            return;
        }

        // Mostra o campo quando o preset tem detalhe (obrigatório ou opcional)
        detailWrap.hidden = false;
        detailLabel.textContent = p.detailLabel;
        detail.placeholder = p.detailPlaceholder;
        detailHint.textContent = p.hint || "";
    }

    function updateButton() {
        const text = currentIntentText();
        const okText = text.trim().length > 0;

        let okDetail = true;
        if (presetNeedsDetailNow()) {
            okDetail = (detail.value || "").trim().length > 0;
        }

        let okClarify = true;
        if (needsClarificationNow()) {
            okClarify = (clarify?.value || "").trim().length > 0;
        }

        const ok = delayDone && okText && okDetail && okClarify;
        start.disabled = !ok;
    }

    function renderActiveSessions() {
        if (!activeSessionsWrap || !activeSessionsEl) return;
        activeSessionsEl.innerHTML = "";

        if (!Array.isArray(activeSessions) || activeSessions.length === 0) {
            activeSessionsWrap.hidden = true;
            return;
        }

        activeSessionsWrap.hidden = false;
        for (const s of activeSessions.slice(0, 3)) {
            const item = document.createElement("div");
            item.className = "activeItem";

            const left = document.createElement("div");
            left.className = "activeLeft";

            const title = document.createElement("div");
            title.className = "activeTitle";
            title.textContent = clampText(s.intent || "(sem intenção)", 60);

            const meta = document.createElement("div");
            meta.className = "activeMeta";
            const host = s.lastHost || "(sem site)";
            const since = s.startedAt ? nowLabel(new Date(s.startedAt)) : "";
            meta.textContent = since ? `${host} · desde ${since}` : host;

            left.appendChild(title);
            left.appendChild(meta);

            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "chip chipSmall";
            btn.textContent = "retomar";
            btn.addEventListener("click", async () => {
                await sendMessage({ type: "focusSessionTab", tabId: s.tabId });
            });

            item.appendChild(left);
            item.appendChild(btn);
            activeSessionsEl.appendChild(item);
        }
    }

    async function loadActiveSessions() {
        try {
            const res = await sendMessage({ type: "getActiveSessions" });
            activeSessions = Array.isArray(res?.sessions) ? res.sessions : [];
        } catch {
            activeSessions = [];
        }
        renderActiveSessions();
    }

    function setActiveChip(container, activeId) {
        if (!container) return;
        for (const btn of container.querySelectorAll("button[data-id]")) {
            const isActive = btn.getAttribute("data-id") === activeId;
            btn.classList.toggle("chipActive", isActive);
        }
    }

    function addChip(container, { id, label, onClick }) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chip";
        btn.textContent = label;
        if (id) btn.setAttribute("data-id", id);
        btn.addEventListener("click", onClick);
        container.appendChild(btn);
        return btn;
    }

    async function renderRecents() {
        if (!recentsEl) return;
        recentsEl.innerHTML = "";
        const recents = await getRecentIntents();
        if (!recents.length) {
            addChip(recentsEl, { id: null, label: "(vazio)", onClick: () => { } }).disabled = true;
            return;
        }

        for (const r of recents.slice(0, 8)) {
            addChip(recentsEl, {
                id: null,
                label: clampText(r, 36),
                onClick: () => {
                    selectedPresetId = null;
                    updateDetailVisibility();
                    intent.value = r;
                    setActiveChip(presetsEl, null);
                    updateButton();
                    intent.focus();
                }
            });
        }
    }

    function renderPresets() {
        if (!presetsEl) return;
        presetsEl.innerHTML = "";
        for (const p of PRESETS) {
            addChip(presetsEl, {
                id: p.id,
                label: p.label,
                onClick: () => {
                    selectedPresetId = p.id;
                    setActiveChip(presetsEl, p.id);
                    updateDetailVisibility();

                    // Se o usuário não escreveu nada ainda, preenche com o rótulo do preset.
                    if (!(intent.value || "").trim()) {
                        intent.value = p.label;
                    }

                    // Campo de detalhe: foca para aumentar custo cognitivo quando necessário.
                    if (detailWrap && !detailWrap.hidden) {
                        detail.focus();
                    } else {
                        intent.focus();
                    }

                    updateButton();
                }
            });
        }
    }
    setTimeout(() => {
        delayDone = true;
        delay.textContent = "";
        form.hidden = false;
        intent.focus();
        void loadActiveSessions();
        renderPresets();
        void renderRecents();
        updateDetailVisibility();
        updateClarifyVisibility();
        updateButton();
    }, DELAY_MS);

    intent.addEventListener("input", () => {
        // Se a pessoa alterar a intenção para algo que não é mais o preset,
        // não obriga o detalhe (mantém o usuário no controle).
        updateClarifyVisibility();
        updateButton();
    });

    detail?.addEventListener("input", updateButton);
    clarify?.addEventListener("input", updateButton);

    async function loadRange() {
        const mode = range?.value || "today";
        const dayKeys = mode === "7d" ? lastNDaysKeys(7) : [yyyyMmDd()];
        const entries = await getLogsForDayKeys(dayKeys);

        const rangeLabel = mode === "7d" ? "últimos 7 dias" : "hoje";
        renderSummary(summaryEl, computeSummary(entries), rangeLabel);
        allLogEntries = entries;
        listLimit = 30;
        renderLogList();
    }

    refresh.addEventListener("click", () => {
        void loadRange();
    });

    range?.addEventListener("change", () => {
        void loadRange();
    });

    logFilter?.addEventListener("input", () => {
        listLimit = 30;
        renderLogList();
    });

    clearFilter?.addEventListener("click", () => {
        if (logFilter) logFilter.value = "";
        listLimit = 30;
        renderLogList();
        logFilter?.focus();
    });

    showMore?.addEventListener("click", () => {
        listLimit += 20;
        renderLogList();
    });

    await loadRange();

    start.addEventListener("click", async () => {
        const intentText = currentIntentText();
        const clarificationText = (clarify?.value || "").trim();
        const planned = duration.value;
        const mode = onTimeout.value;

        if (!intentText) return;

        start.disabled = true;

        const res = await sendMessage({
            type: "startSession",
            intent: intentText,
            clarification: clarificationText || null,
            planned,
            onTimeout: mode
        });

        if (!res?.ok) {
            start.disabled = false;
            subtitle.textContent = "Falhou ao iniciar. Tente novamente.";
            return;
        }

        await pushRecentIntent(intentText);
        void renderRecents();

        // Deixa claro que a navegação está liberada sem oferecer um "escape rápido" dopaminérgico.
        form.innerHTML = `
      <div class="kicker">Ok.</div>
      <div class="strong">Navegação liberada (${minutesLabel(planned)}).</div>
      <p class="hint">Agora use a barra de endereços. Quando o tempo acabar, a consequência aparece.</p>
      <button id="back" class="btn" type="button">Voltar (registrar outra intenção)</button>
    `;

        document.getElementById("back").addEventListener("click", () => {
            location.href = "newtab.html";
        });

        await loadRange();
    });
}

void main();
