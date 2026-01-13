const NEWTAB_URL = chrome.runtime.getURL("newtab.html");

function storageGet(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function storageSet(items) {
    return new Promise((resolve) => chrome.storage.local.set(items, resolve));
}

function tabsUpdate(tabId, updateProps) {
    return new Promise((resolve, reject) => {
        chrome.tabs.update(tabId, updateProps, (tab) => {
            const err = chrome.runtime.lastError;
            if (err) reject(err);
            else resolve(tab);
        });
    });
}

function tabsRemove(tabId) {
    return new Promise((resolve, reject) => {
        chrome.tabs.remove(tabId, () => {
            const err = chrome.runtime.lastError;
            if (err) reject(err);
            else resolve();
        });
    });
}

function tabsGet(tabId) {
    return new Promise((resolve, reject) => {
        chrome.tabs.get(tabId, (tab) => {
            const err = chrome.runtime.lastError;
            if (err) reject(err);
            else resolve(tab);
        });
    });
}

function windowsUpdate(windowId, updateInfo) {
    return new Promise((resolve, reject) => {
        chrome.windows.update(windowId, updateInfo, (win) => {
            const err = chrome.runtime.lastError;
            if (err) reject(err);
            else resolve(win);
        });
    });
}

function alarmsClear(name) {
    return new Promise((resolve) => chrome.alarms.clear(name, resolve));
}

function scriptingExecuteScript(options) {
    return new Promise((resolve, reject) => {
        chrome.scripting.executeScript(options, (result) => {
            const err = chrome.runtime.lastError;
            if (err) reject(err);
            else resolve(result);
        });
    });
}

function isHttpUrl(url) {
    return typeof url === "string" && (url.startsWith("http://") || url.startsWith("https://"));
}

function yyyyMmDd(date = new Date()) {
    const pad2 = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function hostFromUrl(url) {
    try {
        return new URL(url).host;
    } catch {
        return null;
    }
}

function newId() {
    if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function loadState() {
    const {
        activeSessions = {},
        logsByDay = {},
        settings = { onTimeout: "close" }
    } = await storageGet(["activeSessions", "logsByDay", "settings"]);

    return {
        activeSessions,
        logsByDay,
        settings: {
            onTimeout: settings?.onTimeout === "overlay" ? "overlay" : "close"
        }
    };
}

async function saveState(partial) {
    await storageSet(partial);
}

function alarmName(tabId) {
    return `session:${tabId}`;
}

function isFullSession(session) {
    return Boolean(session && session.unlocked === true && session.logId && session.dayKey);
}

async function ensureGatedSession(tabId) {
    const existing = await getSession(tabId);
    if (existing) return existing;

    const gated = {
        tabId,
        gated: true,
        unlocked: false,
        createdAt: Date.now()
    };
    await setSession(tabId, gated);
    return gated;
}

async function upsertLogEntry(logsByDay, dayKey, entry) {
    const list = Array.isArray(logsByDay[dayKey]) ? logsByDay[dayKey] : [];
    const idx = list.findIndex((e) => e?.id === entry.id);
    if (idx >= 0) {
        list[idx] = { ...list[idx], ...entry };
    } else {
        list.push(entry);
    }
    logsByDay[dayKey] = list;
}

async function getSession(tabId) {
    const { activeSessions = {} } = await storageGet(["activeSessions"]);
    return activeSessions[String(tabId)] || null;
}

async function setSession(tabId, session) {
    const { activeSessions = {} } = await storageGet(["activeSessions"]);
    activeSessions[String(tabId)] = session;
    await saveState({ activeSessions });
}

async function deleteSession(tabId) {
    const { activeSessions = {} } = await storageGet(["activeSessions"]);
    delete activeSessions[String(tabId)];
    await saveState({ activeSessions });
}

async function finalizeLog(session, endedReason, endedAt) {
    const { logsByDay = {} } = await storageGet(["logsByDay"]);
    const dayKey = session.dayKey;
    const list = Array.isArray(logsByDay[dayKey]) ? logsByDay[dayKey] : [];
    const idx = list.findIndex((e) => e?.id === session.logId);
    if (idx >= 0) {
        const startedAt = list[idx]?.startedAt ?? session.startedAt;
        const safeEndedAt = endedAt ?? Date.now();
        list[idx] = {
            ...list[idx],
            endedAt: safeEndedAt,
            endedReason,
            finalHost: list[idx]?.finalHost ?? list[idx]?.lastHost ?? session.lastHost ?? null,
            durationMs: Math.max(0, safeEndedAt - startedAt)
        };
        logsByDay[dayKey] = list;
        await saveState({ logsByDay });
    }
}

async function markExpired(session, expiredAt) {
    const { logsByDay = {} } = await storageGet(["logsByDay"]);
    const dayKey = session.dayKey;
    const list = Array.isArray(logsByDay[dayKey]) ? logsByDay[dayKey] : [];
    const idx = list.findIndex((e) => e?.id === session.logId);
    if (idx >= 0) {
        list[idx] = {
            ...list[idx],
            expiredAt: expiredAt ?? Date.now()
        };
        logsByDay[dayKey] = list;
        await saveState({ logsByDay });
    }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    void (async () => {
        if (msg?.type === "getActiveSessions") {
            const { activeSessions = {} } = await storageGet(["activeSessions"]);
            const sessions = [];

            for (const [key, s] of Object.entries(activeSessions)) {
                const tabId = Number(key);
                if (!Number.isInteger(tabId)) continue;
                if (!isFullSession(s)) continue;

                // Confirma se a aba ainda existe.
                try {
                    const tab = await tabsGet(tabId);
                    sessions.push({
                        tabId,
                        intent: s.intent,
                        startedAt: s.startedAt,
                        endsAt: s.endsAt,
                        lastHost: s.lastHost ?? hostFromUrl(tab?.url) ?? null
                    });
                } catch {
                    // Limpa sessões órfãs.
                    try {
                        await deleteSession(tabId);
                    } catch { }
                }
            }

            sessions.sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
            sendResponse({ ok: true, sessions: sessions.slice(0, 5) });
            return;
        }

        if (msg?.type === "focusSessionTab") {
            const targetTabId = Number(msg.tabId);
            if (!Number.isInteger(targetTabId)) {
                sendResponse({ ok: false, error: "bad-tab" });
                return;
            }

            const senderTabId = sender?.tab?.id;
            if (!Number.isInteger(senderTabId)) {
                sendResponse({ ok: false, error: "no-sender-tab" });
                return;
            }

            try {
                const targetTab = await tabsGet(targetTabId);
                if (Number.isInteger(targetTab?.windowId)) {
                    await windowsUpdate(targetTab.windowId, { focused: true });
                }
                await tabsUpdate(targetTabId, { active: true });

                // Fecha a new tab atual (só se for a nossa).
                try {
                    const senderTab = await tabsGet(senderTabId);
                    if (typeof senderTab?.url === "string" && senderTab.url.startsWith(NEWTAB_URL)) {
                        await tabsRemove(senderTabId);
                    }
                } catch { }

                sendResponse({ ok: true });
            } catch {
                sendResponse({ ok: false, error: "focus-failed" });
            }
            return;
        }

        if (msg?.type === "initGate") {
            const tabId = sender?.tab?.id;
            if (!Number.isInteger(tabId)) {
                sendResponse({ ok: false, error: "no-tab" });
                return;
            }

            await ensureGatedSession(tabId);
            sendResponse({ ok: true });
            return;
        }

        if (msg?.type === "startSession") {
            const tabId = sender?.tab?.id;
            if (!Number.isInteger(tabId)) {
                sendResponse({ ok: false, error: "no-tab" });
                return;
            }

            const intent = String(msg.intent ?? "").trim();
            if (!intent) {
                sendResponse({ ok: false, error: "no-intent" });
                return;
            }

            const clarification = msg.clarification == null ? null : String(msg.clarification).trim();

            const plannedRaw = msg.planned;
            const planned = Number(plannedRaw);
            if (!Number.isFinite(planned) || planned <= 0) {
                sendResponse({ ok: false, error: "bad-planned" });
                return;
            }
            const plannedMs = planned * 60000;

            const onTimeout = msg.onTimeout === "overlay" ? "overlay" : "close";
            const startedAt = Date.now();
            const endsAt = plannedMs == null ? null : startedAt + plannedMs;

            const { logsByDay = {} } = await storageGet(["logsByDay"]);
            const dayKey = yyyyMmDd();
            const logId = newId();

            await upsertLogEntry(logsByDay, dayKey, {
                id: logId,
                tabId,
                startedAt,
                endedAt: null,
                endedReason: null,
                intent,
                clarification: clarification || null,
                planned: String(planned),
                lastHost: null,
                finalHost: null,
                durationMs: null,
                extensions: []
            });

            await saveState({
                logsByDay,
                settings: { onTimeout }
            });

            const session = {
                tabId,
                dayKey,
                logId,
                intent,
                clarification: clarification || null,
                planned: String(planned),
                onTimeout,
                startedAt,
                endsAt,
                unlocked: true,
                expiredAt: null,
                extensions: [],
                lastUrl: null,
                lastHost: null,
                lastTitle: null
            };

            await setSession(tabId, session);

            if (endsAt != null) {
                chrome.alarms.create(alarmName(tabId), { when: endsAt });
            }

            sendResponse({ ok: true });
            return;
        }

        if (msg?.type === "overlayAction") {
            const tabId = sender?.tab?.id;
            if (!Number.isInteger(tabId)) {
                sendResponse({ ok: false, error: "no-tab" });
                return;
            }

            const session = await getSession(tabId);
            if (!isFullSession(session)) {
                sendResponse({ ok: false, error: "no-session" });
                return;
            }

            if (msg.action === "close") {
                await finalizeLog(session, "timeout", Date.now());
                await deleteSession(tabId);
                try {
                    await alarmsClear(alarmName(tabId));
                } catch { }
                try {
                    await tabsRemove(tabId);
                } catch { }
                sendResponse({ ok: true });
                return;
            }

            if (msg.action === "extend") {
                const reason = String(msg.reason ?? "").trim();
                if (!reason) {
                    sendResponse({ ok: false, error: "need-reason" });
                    return;
                }

                const extraMin = Number(msg.minutes ?? 5);
                const extraMs = Number.isFinite(extraMin) ? extraMin * 60000 : 5 * 60000;
                const now = Date.now();
                const base = session.endsAt ?? now;
                const endsAt = base + extraMs;

                const extension = {
                    at: now,
                    minutes: Number.isFinite(extraMin) ? extraMin : 5,
                    reason
                };

                const nextExtensions = Array.isArray(session.extensions) ? [...session.extensions, extension] : [extension];
                const next = { ...session, endsAt, expiredAt: null, extensions: nextExtensions };
                await setSession(tabId, next);
                chrome.alarms.create(alarmName(tabId), { when: endsAt });

                // Persiste a extensão no log também.
                const { logsByDay = {} } = await storageGet(["logsByDay"]);
                const list = Array.isArray(logsByDay[next.dayKey]) ? logsByDay[next.dayKey] : [];
                const idx = list.findIndex((e) => e?.id === next.logId);
                if (idx >= 0) {
                    const prev = list[idx];
                    const prevExt = Array.isArray(prev.extensions) ? prev.extensions : [];
                    list[idx] = {
                        ...prev,
                        expiredAt: null,
                        extensions: [...prevExt, extension]
                    };
                    logsByDay[next.dayKey] = list;
                    await saveState({ logsByDay });
                }

                sendResponse({ ok: true });
                return;
            }

            sendResponse({ ok: false, error: "unknown-action" });
        }
    })();

    return true;
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    void (async () => {
        const url = changeInfo.url;
        const title = changeInfo.title;

        // Marca como "aba gerenciada" quando a nossa new tab carrega.
        if (typeof url === "string" && url.startsWith(NEWTAB_URL)) {
            await ensureGatedSession(tabId);
        }

        // Se o usuário tentar navegar sem liberar a aba, redireciona de volta.
        if (isHttpUrl(url)) {
            const session = await getSession(tabId);
            // Só bloqueia abas que nasceram do Ctrl+T (nossa new tab).
            if (session?.gated === true && session?.unlocked !== true) {
                try {
                    await tabsUpdate(tabId, { url: `${NEWTAB_URL}?blocked=1` });
                } catch {
                    // ignore
                }
                return;
            }
        }

        // Atualiza metadados para o log.
        if (isHttpUrl(url) || typeof title === "string") {
            const session = await getSession(tabId);
            if (!isFullSession(session)) return;

            const lastUrl = isHttpUrl(url) ? url : session.lastUrl;
            const lastHost = isHttpUrl(url) ? hostFromUrl(url) : session.lastHost;
            const lastTitle = typeof title === "string" ? title : session.lastTitle;

            const next = { ...session, lastUrl, lastHost, lastTitle };
            await setSession(tabId, next);

            const { logsByDay = {} } = await storageGet(["logsByDay"]);
            const list = Array.isArray(logsByDay[next.dayKey]) ? logsByDay[next.dayKey] : [];
            const idx = list.findIndex((e) => e?.id === next.logId);
            if (idx >= 0) {
                list[idx] = { ...list[idx], lastHost: lastHost ?? list[idx].lastHost };
                logsByDay[next.dayKey] = list;
                await saveState({ logsByDay });
            }
        }
    })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
    void (async () => {
        const session = await getSession(tabId);
        if (!session) return;

        if (isFullSession(session)) {
            await finalizeLog(session, "closed", Date.now());
            try {
                await alarmsClear(alarmName(tabId));
            } catch { }
        }
        await deleteSession(tabId);
    })();
});

chrome.alarms.onAlarm.addListener((alarm) => {
    void (async () => {
        const name = alarm?.name ?? "";
        if (!name.startsWith("session:")) return;

        const tabId = Number(name.split(":")[1]);
        if (!Number.isFinite(tabId)) return;

        const session = await getSession(tabId);
        if (!isFullSession(session)) return;

        if (session.onTimeout === "overlay") {
            try {
                const expiredAt = Date.now();
                await markExpired(session, expiredAt);
                await setSession(tabId, { ...session, expiredAt });

                await scriptingExecuteScript({
                    target: { tabId },
                    files: ["overlay.js"]
                });
                return;
            } catch {
                // fallback para fechar
            }
        }

        try {
            const endedAt = session.endsAt ?? Date.now();
            await finalizeLog(session, "timeout", endedAt);
            await deleteSession(tabId);
            try {
                await alarmsClear(alarmName(tabId));
            } catch { }
            await tabsRemove(tabId);
        } catch { }
    })();
});
