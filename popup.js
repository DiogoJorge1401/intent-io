function storageGet(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function sendMessage(message) {
    return new Promise((resolve) => chrome.runtime.sendMessage(message, resolve));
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

function entryDurationMs(e, now = Date.now()) {
    const startedAt = Number(e?.startedAt ?? NaN);
    if (!Number.isFinite(startedAt)) return 0;

    const endedAt = Number(e?.endedAt ?? NaN);
    if (Number.isFinite(endedAt)) return Math.max(0, endedAt - startedAt);

    return Math.max(0, now - startedAt);
}

function fmtDuration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return "—";
    const minutes = Math.round(ms / 60000);
    if (minutes < 60) return `${minutes} min`;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h}h ${m}m`;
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

function computeSummary(entries) {
    const now = Date.now();
    let totalMs = 0;
    let count = 0;

    const byHost = new Map();

    for (const e of entries) {
        const ms = entryDurationMs(e, now);
        totalMs += ms;
        count += 1;

        const host = e.finalHost || e.lastHost || "(sem site)";
        const hostAgg = byHost.get(host) || { host, ms: 0, count: 0 };
        hostAgg.ms += ms;
        hostAgg.count += 1;
        byHost.set(host, hostAgg);
    }

    const topHosts = [...byHost.values()].sort((a, b) => b.ms - a.ms).slice(0, 3);
    return { totalMs, count, topHosts };
}

function clampText(s, max = 64) {
    const t = String(s ?? "").trim();
    if (!t) return "—";
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function renderTopHosts(container, hosts) {
    container.innerHTML = "";
    if (!hosts.length) {
        container.textContent = "—";
        return;
    }

    for (const h of hosts) {
        const row = document.createElement("div");
        row.className = "miniItem";
        row.innerHTML = `<span>${clampText(h.host, 28)}</span><span class="strong">${fmtDuration(h.ms)}</span>`;
        container.appendChild(row);
    }
}

function renderActiveSessions(activeWrap, activeList, sessions) {
    activeList.innerHTML = "";
    if (!Array.isArray(sessions) || sessions.length === 0) {
        activeWrap.hidden = true;
        return;
    }

    activeWrap.hidden = false;
    for (const s of sessions.slice(0, 3)) {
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
        let remaining = "";
        if (Number.isFinite(Number(s.endsAt))) {
            const ms = Number(s.endsAt) - Date.now();
            if (ms > 0) remaining = ` · ${fmtDuration(ms)} restantes`;
        }
        meta.textContent = since ? `${host} · desde ${since}${remaining}` : `${host}${remaining}`;

        left.appendChild(title);
        left.appendChild(meta);

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chip";
        btn.textContent = "retomar";
        btn.addEventListener("click", async () => {
            btn.disabled = true;
            try {
                await sendMessage({ type: "focusSessionTab", tabId: s.tabId });
                window.close();
            } finally {
                btn.disabled = false;
            }
        });

        item.appendChild(left);
        item.appendChild(btn);
        activeList.appendChild(item);
    }
}

async function loadDashboard() {
    const nowEl = document.getElementById("now");
    const openNewtab = document.getElementById("openNewtab");
    const refresh = document.getElementById("refresh");
    const range = document.getElementById("range");
    const sumTime = document.getElementById("sumTime");
    const sumCount = document.getElementById("sumCount");
    const topHosts = document.getElementById("topHosts");
    const activeWrap = document.getElementById("activeWrap");
    const activeList = document.getElementById("activeList");

    const NEWTAB_URL = chrome.runtime.getURL("newtab.html");

    function updateClock() {
        nowEl.textContent = nowLabel();
    }
    updateClock();
    setInterval(updateClock, 15000);

    openNewtab.addEventListener("click", async () => {
        await chrome.tabs.create({ url: NEWTAB_URL });
        window.close();
    });

    async function reloadAll() {
        // Sessões em andamento
        try {
            const res = await sendMessage({ type: "getActiveSessions" });
            const sessions = Array.isArray(res?.sessions) ? res.sessions : [];
            renderActiveSessions(activeWrap, activeList, sessions);
        } catch {
            renderActiveSessions(activeWrap, activeList, []);
        }

        // Resumo
        const mode = range?.value || "today";
        const dayKeys = mode === "7d" ? lastNDaysKeys(7) : [yyyyMmDd()];
        const entries = await getLogsForDayKeys(dayKeys);
        const summary = computeSummary(entries);

        sumTime.textContent = fmtDuration(summary.totalMs);
        sumCount.textContent = String(summary.count);
        renderTopHosts(topHosts, summary.topHosts);
    }

    refresh.addEventListener("click", () => void reloadAll());
    range?.addEventListener("change", () => void reloadAll());

    await reloadAll();
}

void loadDashboard();
