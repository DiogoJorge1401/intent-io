(() => {
    const existing = document.getElementById("__intencao_overlay");
    if (existing) return;

    const root = document.createElement("div");
    root.id = "__intencao_overlay";
    root.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
    :host { all: initial; }
    .backdrop {
      position: fixed;
      inset: 0;
      background: rgba(0,0,0,.55);
      z-index: 2147483647;
      display: grid;
      place-items: center;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, Ubuntu, Cantarell, "Noto Sans", Arial;
    }
    .card {
      width: min(520px, calc(100vw - 24px));
      border: 1px solid rgba(255,255,255,.14);
      border-radius: 14px;
      background: rgba(15, 18, 22, .92);
      color: rgba(255,255,255,.92);
      padding: 16px;
      box-shadow: 0 18px 60px rgba(0,0,0,.6);
    }
    .title { font-size: 16px; font-weight: 650; margin: 0 0 6px 0; }
    .body { margin: 0 0 12px 0; color: rgba(255,255,255,.78); }
    .label { font-size: 12px; color: rgba(255,255,255,.72); margin: 0 0 6px 0; }
    .input {
      width: 100%;
      box-sizing: border-box;
      border: 1px solid rgba(255,255,255,.14);
      background: rgba(0,0,0,.25);
      color: rgba(255,255,255,.92);
      padding: 10px 12px;
      border-radius: 12px;
      outline: none;
      margin: 0 0 12px 0;
    }
    .hint { margin: -6px 0 12px 0; font-size: 12px; color: rgba(255,255,255,.6); }
    .row { display: flex; gap: 10px; flex-wrap: wrap; }
    button {
      border: 1px solid rgba(255,255,255,.14);
      background: rgba(255,255,255,.08);
      color: rgba(255,255,255,.92);
      padding: 9px 12px;
      border-radius: 12px;
      cursor: pointer;
    }
    button:hover { background: rgba(255,255,255,.12); }
    button:disabled { opacity: .65; cursor: not-allowed; }
  `;

    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";

    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `
    <p class="title">Você disse que ficaria só um tempo.</p>
    <p class="body">Sem bronca. Só espelho.</p>
    <p class="label">Se precisar estender, escreva o motivo.</p>
    <input id="reason" class="input" type="text" maxlength="120" placeholder="Ex.: ainda terminando X / faltou 1 parte" />
    <div class="hint">O objetivo é quebrar o piloto automático, não punir.</div>
    <div class="row">
      <button id="close" type="button">Fechar aba</button>
      <button id="extend" type="button" disabled>+5 min</button>
    </div>
  `;

    backdrop.appendChild(card);
    root.shadowRoot.appendChild(style);
    root.shadowRoot.appendChild(backdrop);
    document.documentElement.appendChild(root);

    function act(action, minutes, reason) {
        try {
            chrome.runtime.sendMessage({ type: "overlayAction", action, minutes, reason }, () => {
                // ignore response
            });
        } catch { }

        // Remove overlay em qualquer caso.
        root.remove();
    }

    root.shadowRoot.getElementById("close").addEventListener("click", () => act("close"));
    const reasonEl = root.shadowRoot.getElementById("reason");
    const extendBtn = root.shadowRoot.getElementById("extend");

    function updateExtendEnabled() {
        const ok = String(reasonEl.value || "").trim().length > 0;
        extendBtn.disabled = !ok;
    }

    reasonEl.addEventListener("input", updateExtendEnabled);
    updateExtendEnabled();
    reasonEl.focus();

    extendBtn.addEventListener("click", () => {
        const reason = String(reasonEl.value || "").trim();
        act("extend", 5, reason);
    });

    backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) root.remove();
    });
})();
