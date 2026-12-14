(() => {
  const FX_SYMBOL = Symbol.for("cerolingo.fx");
  const REQ_EVENT = "cerolingo:fx-req";
  const RES_EVENT = "cerolingo:fx-res";
  const TARGET_ATTR = "data-cerolingo-fx-id";
  const ACK_ATTR = "data-cerolingo-fx-ack";

  let nextSeq = 1;
  const pending = new Map();

  function isEnabled() {
    return (
      localStorage.getItem("botHighlight") !== "false" &&
      !document.body?.classList.contains("cerolingo-no-fx")
    );
  }

  function normalizeCompare(text) {
    return String(text ?? "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function fallbackTypewriteInput(el, value) {
    if (!el || value == null) return;
    const str = String(value);
    if (!str || normalizeCompare(el.value) === normalizeCompare(str)) return;
    el.focus();
    const proto =
      el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) {
      setter.call(el, str);
    } else {
      el.value = str;
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function fallbackHideVisuals() {
    document
      .querySelectorAll(
        "#cerolingoVirtualCursor, #cerolingoSolvingBar, .cerolingo-fx-mini, .cerolingo-fx-ring, .cerolingo-fx-match-line, .cerolingo-fx-keycap, .cerolingo-fx-audio-wave",
      )
      .forEach((node) => node.remove());

    document.querySelectorAll(".cerolingo-fx-marked").forEach((el) => {
      el.classList.remove("cerolingo-fx-marked");
      el.removeAttribute("data-cerolingo-fx-mode");
    });

    document
      .querySelectorAll(".cerolingo-bot-typing, .cerolingo-bot-typing-out")
      .forEach((el) => {
        el.classList.remove("cerolingo-bot-typing", "cerolingo-bot-typing-out");
      });

    if (document.body) {
      delete document.body.dataset.cerolingoSolving;
    }
  }

  document.addEventListener(RES_EVENT, (event) => {
    if (typeof event.detail !== "string") return;
    let msg;
    try {
      msg = JSON.parse(event.detail);
    } catch {
      return;
    }
    if (!msg || !msg.id) return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    clearTimeout(entry.timer);
    entry.resolve(msg);
  });

  function sendCommand(action, payload = {}, elements = [], timeoutMs = 1800) {
    const root = document.documentElement;
    if (!root) {
      return { acked: false, promise: Promise.resolve(null) };
    }

    const reqId = `b_${nextSeq++}_${Date.now()}`;
    const tagged = [];

    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      if (!el || !el.isConnected) continue;
      const targetId = `${reqId}_${i}`;
      el.setAttribute(TARGET_ATTR, targetId);
      tagged.push({ el, targetId, key: i === 0 ? "targetId" : "targetId2" });
    }

    const req = { id: reqId, action, ...payload };
    for (const item of tagged) {
      req[item.key] = item.targetId;
    }

    const clearTags = () => {
      for (const item of tagged) {
        if (item.el.getAttribute(TARGET_ATTR) === item.targetId) {
          item.el.removeAttribute(TARGET_ATTR);
        }
      }
    };

    let settle = null;
    let settled = false;
    const promise = new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(reqId);
        settled = true;
        resolve(null);
      }, timeoutMs);
      settle = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      pending.set(reqId, { resolve: settle, timer });
    }).finally(clearTags);

    root.removeAttribute(ACK_ATTR);
    document.dispatchEvent(
      new CustomEvent(REQ_EVENT, { detail: JSON.stringify(req) }),
    );
    const acked = root.getAttribute(ACK_ATTR) === reqId;
    root.removeAttribute(ACK_ATTR);

    if (!acked) {
      const entry = pending.get(reqId);
      if (entry) {
        pending.delete(reqId);
        clearTimeout(entry.timer);
      }
      settle?.(null);
      return { acked: false, promise: Promise.resolve(null) };
    }

    return { acked: true, promise };
  }

  function releasePin(pinId) {
    if (!pinId) return;
    sendCommand("releasePin", { pinId }, [], 400);
  }

  async function click(el, opts = {}) {
    if (
      !el ||
      !el.isConnected ||
      el.disabled ||
      el.getAttribute?.("aria-disabled") === "true"
    ) {
      return opts.returnPin ? { clicked: false, pin: null } : false;
    }

    const cleanOpts = {
      mode: opts.mode || "click",
      minDebounce: opts.minDebounce,
      clearSelection: opts.clearSelection === true,
      pin: Boolean(opts.pin),
      returnPin: Boolean(opts.returnPin),
      pinDurationMs: opts.pinDurationMs,
    };

    const { acked, promise } = sendCommand(
      "click",
      { opts: cleanOpts },
      [el],
      1800,
    );

    if (!acked) {
      el.click();
      return opts.returnPin ? { clicked: true, pin: null } : true;
    }

    const res = await promise;
    if (!res) {
      return opts.returnPin ? { clicked: true, pin: null } : true;
    }

    if (opts.returnPin) {
      return {
        clicked: Boolean(res.clicked),
        pin: res.pinId ? { release: () => releasePin(res.pinId) } : null,
      };
    }

    return Boolean(res.clicked);
  }

  async function typewriteInput(el, value) {
    if (!el || value == null) return;
    const str = String(value);
    if (!str) return;
    const { acked, promise } = sendCommand(
      "typewriteInput",
      { value: str },
      [el],
      3500,
    );
    if (!acked) {
      fallbackTypewriteInput(el, str);
      return;
    }
    await promise;
  }

  function spawnMatchLink(el1, el2) {
    if (!el1 || !el2) return;
    sendCommand("spawnMatchLink", {}, [el1, el2], 600);
  }

  function hideVisuals() {
    const { acked } = sendCommand("hideVisuals", {}, [], 400);
    if (!acked) {
      fallbackHideVisuals();
    }
  }

  window[FX_SYMBOL] = {
    isEnabled,
    click,
    typewriteInput,
    spawnMatchLink,
    hideVisuals,
  };
})();
