(() => {
  const FX_SYMBOL = Symbol.for("cerolingo.fx");
  const REQ_EVENT = "cerolingo:fx-req";
  const RES_EVENT = "cerolingo:fx-res";
  const TARGET_ATTR = "data-cerolingo-fx-id";
  const ACK_ATTR = "data-cerolingo-fx-ack";

  const CURSOR_ID = "cerolingoVirtualCursor";
  const SOLVING_BAR_ID = "cerolingoSolvingBar";
  const CURSOR_VERSION = "6";
  const CURSOR_IDLE_MS = 1200;
  const SOLVING_IDLE_MS = 1450;
  const MAX_TRANSIENT_FX = 32;

  // Chunky flat vector pointer in 32x32 viewBox with tip hotspot at (4.5, 3.2)
  const POINTER_PATH_D =
    "M4.5 3.4 C4.4 2.8 5.0 2.4 5.6 2.8 L25.0 14.3 C25.8 14.8 25.6 16.0 24.7 16.2 L16.7 18.0 L13.4 25.7 C13.0 26.6 11.7 26.5 11.5 25.5 L4.5 3.4 Z";
  const CARET_PATH_D =
    "M11 4.5 H21 A1.8 1.8 0 0 1 21 8.1 H17.8 V23.9 H21 A1.8 1.8 0 0 1 21 27.5 H11 A1.8 1.8 0 0 1 11 23.9 H14.2 V8.1 H11 A1.8 1.8 0 0 1 11 4.5 Z";

  const activeTransient = [];
  const transientData = new WeakMap();
  const activePins = new Map();
  let measureCtx = null;
  let pinSeq = 1;
  let cursorIdleTimer = null;
  let cursorTiltTimer = null;
  let cursorPressTimer = null;
  let solvingBarTimer = null;
  let hideGen = 0;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (base, spread = 14) =>
    Math.max(10, Math.round(base + (Math.random() - 0.5) * spread));

  function isEnabled() {
    return (
      localStorage.getItem("botHighlight") !== "false" &&
      !document.body?.classList.contains("cerolingo-no-fx")
    );
  }

  function isReducedMotion() {
    return Boolean(
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches,
    );
  }

  function measureTextWidth(text, el) {
    const str = String(text ?? "");
    if (!str) return 0;
    try {
      if (!measureCtx) {
        measureCtx = document.createElement("canvas").getContext("2d");
      }
      if (measureCtx && el) {
        const computed = window.getComputedStyle(el);
        measureCtx.font =
          computed.font ||
          `${computed.fontWeight} ${computed.fontSize} ${computed.fontFamily}`;
        return measureCtx.measureText(str).width;
      }
    } catch {}
    return str.length * 9;
  }

  function createSvgEl(tag, attrs = {}) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    return el;
  }

  function buildPointerSvg(size, isMini = false) {
    const svg = createSvgEl("svg", {
      viewBox: "0 0 32 32",
      width: size,
      height: size,
      class: isMini
        ? "cerolingo-mini-svg"
        : "cerolingo-cursor-svg cerolingo-glyph-pointer",
    });
    svg.appendChild(
      createSvgEl("path", {
        class: "cerolingo-pointer-path",
        d: POINTER_PATH_D,
      }),
    );
    return svg;
  }

  function buildTypingGlyphSvg() {
    const svg = createSvgEl("svg", {
      viewBox: "0 0 32 32",
      width: 32,
      height: 32,
      class: "cerolingo-cursor-svg cerolingo-glyph-typing",
    });
    svg.appendChild(
      createSvgEl("path", {
        class: "cerolingo-caret-path",
        d: CARET_PATH_D,
      }),
    );
    return svg;
  }

  function buildMicGlyphSvg() {
    const svg = createSvgEl("svg", {
      viewBox: "0 0 32 32",
      width: 32,
      height: 32,
      class: "cerolingo-cursor-svg cerolingo-glyph-mic",
    });
    svg.appendChild(
      createSvgEl("rect", {
        class: "cerolingo-mic-glyph-capsule",
        x: 11.5,
        y: 4.5,
        width: 9,
        height: 14,
        rx: 4.5,
      }),
    );
    svg.appendChild(
      createSvgEl("path", {
        class: "cerolingo-mic-glyph-stand",
        d: "M7.8 14.2 A8.2 8.2 0 0 0 24.2 14.2 M16 22.5 V26.8 M11.5 26.8 H20.5",
      }),
    );
    svg.appendChild(
      createSvgEl("path", {
        class: "cerolingo-mic-glyph-slash-outline",
        d: "M5.5 6.5 L26.5 25.5",
      }),
    );
    svg.appendChild(
      createSvgEl("path", {
        class: "cerolingo-mic-glyph-slash",
        d: "M5.5 6.5 L26.5 25.5",
      }),
    );
    return svg;
  }

  function nextDatasetGen(el, key) {
    const next = (Number(el.dataset[key] || 0) + 1) & 0x7fffffff;
    el.dataset[key] = String(next);
    return String(next);
  }

  function removeTransientEl(el) {
    if (!el) return;
    const data = transientData.get(el);
    if (data) {
      if (data.timer) clearTimeout(data.timer);
      if (data.onAnimEnd) {
        el.removeEventListener("animationend", data.onAnimEnd);
      }
      if (data.pinId) {
        activePins.delete(data.pinId);
      }
      transientData.delete(el);
    }
    const idx = activeTransient.indexOf(el);
    if (idx !== -1) activeTransient.splice(idx, 1);
    if (el.isConnected) el.remove();
  }

  function isDecorativeFx(el) {
    return (
      el.classList.contains("cerolingo-fx-mini-trail") ||
      el.classList.contains("cerolingo-fx-mini-burst") ||
      el.classList.contains("cerolingo-fx-ring")
    );
  }

  function trackTransient(el, fallbackMs, pinId = null) {
    for (let i = activeTransient.length - 1; i >= 0; i--) {
      if (!activeTransient[i].isConnected) {
        activeTransient.splice(i, 1);
      }
    }
    while (activeTransient.length >= MAX_TRANSIENT_FX) {
      const decorativeIdx = activeTransient.findIndex(isDecorativeFx);
      const evictIdx = decorativeIdx !== -1 ? decorativeIdx : 0;
      const [evicted] = activeTransient.splice(evictIdx, 1);
      removeTransientEl(evicted);
    }
    activeTransient.push(el);

    const onAnimEnd = (e) => {
      if (e.target !== el || e.pseudoElement) return;
      removeTransientEl(el);
    };
    el.addEventListener("animationend", onAnimEnd);
    const timer = setTimeout(() => removeTransientEl(el), fallbackMs);
    transientData.set(el, { timer, onAnimEnd, pinId });
  }

  function ensureSolvingBar() {
    let bar = document.getElementById(SOLVING_BAR_ID);
    if (!bar && document.body) {
      bar = document.createElement("div");
      bar.id = SOLVING_BAR_ID;
      document.body.appendChild(bar);
    }
    return bar;
  }

  function markSolvingActive() {
    if (!isEnabled() || !document.body) return;
    const bar = ensureSolvingBar();
    if (!bar) return;

    const gen = nextDatasetGen(bar, "gen");
    document.body.dataset.cerolingoSolving = "true";
    document.body.dataset.cerolingoSolvingAt = String(Date.now());
    bar.classList.add("is-active");

    if (solvingBarTimer) clearTimeout(solvingBarTimer);
    solvingBarTimer = setTimeout(() => {
      if (!document.body) return;
      const liveBar = document.getElementById(SOLVING_BAR_ID);
      if (!liveBar || liveBar.dataset.gen !== gen) return;
      const last = Number(document.body.dataset.cerolingoSolvingAt || 0);
      if (Date.now() - last >= SOLVING_IDLE_MS - 20) {
        delete document.body.dataset.cerolingoSolving;
        liveBar.classList.remove("is-active");
      }
    }, SOLVING_IDLE_MS);
  }

  function ensureCursor() {
    let cursor = document.getElementById(CURSOR_ID);
    if (cursor && cursor.dataset.v === CURSOR_VERSION) return cursor;
    if (cursor) cursor.remove();
    if (!document.body) return null;

    cursor = document.createElement("div");
    cursor.id = CURSOR_ID;
    cursor.dataset.v = CURSOR_VERSION;
    cursor.setAttribute("data-mode", "click");

    const tilt = document.createElement("div");
    tilt.className = "cerolingo-cursor-tilt";

    const inner = document.createElement("div");
    inner.className = "cerolingo-cursor-inner";
    inner.append(
      buildPointerSvg(32, false),
      buildTypingGlyphSvg(),
      buildMicGlyphSvg(),
    );

    tilt.appendChild(inner);
    cursor.appendChild(tilt);

    const startX = Math.round(window.innerWidth * 0.5);
    const startY = Math.round(window.innerHeight * 0.62);
    cursor.dataset.x = String(startX);
    cursor.dataset.y = String(startY);
    cursor.style.transform = `translate3d(${startX}px, ${startY}px, 0)`;

    document.body.appendChild(cursor);
    return cursor;
  }

  function hideVisuals() {
    hideGen++;
    if (cursorIdleTimer) clearTimeout(cursorIdleTimer);
    if (cursorTiltTimer) clearTimeout(cursorTiltTimer);
    if (cursorPressTimer) clearTimeout(cursorPressTimer);
    if (solvingBarTimer) clearTimeout(solvingBarTimer);
    activePins.clear();

    const cursor = document.getElementById(CURSOR_ID);
    if (cursor) {
      nextDatasetGen(cursor, "gen");
      nextDatasetGen(cursor, "tiltGen");
      nextDatasetGen(cursor, "pressGen");
      cursor.style.transitionDuration = "120ms, 200ms";
      cursor.classList.remove("is-visible", "is-pressing");
      cursor.setAttribute("data-mode", "click");
    }

    const bar = document.getElementById(SOLVING_BAR_ID);
    if (bar) {
      nextDatasetGen(bar, "gen");
      bar.classList.remove("is-active");
    }

    if (document.body) {
      delete document.body.dataset.cerolingoSolving;
    }

    while (activeTransient.length > 0) {
      removeTransientEl(activeTransient.pop());
    }

    document
      .querySelectorAll(
        ".cerolingo-fx-mini, .cerolingo-fx-ring, .cerolingo-fx-match-line, .cerolingo-fx-keycap, .cerolingo-fx-audio-wave",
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
  }

  function spawnMiniCursorNode(
    x,
    y,
    extraClass,
    mode,
    fallbackMs,
    vars = {},
    pinId = null,
  ) {
    if (!isEnabled() || !document.body) return null;
    const el = document.createElement("div");
    el.className = `cerolingo-fx-mini ${extraClass} cerolingo-fx-mode-${mode}`;
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(y)}px`;
    for (const [k, v] of Object.entries(vars)) {
      el.style.setProperty(k, String(v));
    }
    el.appendChild(buildPointerSvg(20, true));
    document.body.appendChild(el);
    trackTransient(el, fallbackMs, pinId);
    return el;
  }

  function spawnGlideEchoes(x1, y1, x2, y2, glideMs, mode = "click") {
    if (!isEnabled() || isReducedMotion() || !document.body) return;
    if (mode === "typing" || mode === "mic") return;

    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    if (dist < 60) return;

    const count = dist > 160 ? 3 : 2;
    const steps = count === 3 ? [0.24, 0.52, 0.78] : [0.34, 0.7];
    const scales = count === 3 ? [0.86, 0.7, 0.54] : [0.82, 0.62];

    const nx = -dy / dist;
    const ny = dx / dist;
    const arcDir = dx >= 0 ? -1 : 1;
    const arcAmp = Math.min(20, dist * 0.085) * arcDir;
    const cx = (x1 + x2) * 0.5 + nx * arcAmp;
    const cy = (y1 + y2) * 0.5 + ny * arcAmp;

    const baseRot = Math.max(-14, Math.min(14, dx * 0.032));
    const myHideGen = hideGen;

    steps.forEach((t, idx) => {
      setTimeout(() => {
        if (myHideGen !== hideGen || !isEnabled() || !document.body) return;
        const inv = 1 - t;
        const px = inv * inv * x1 + 2 * inv * t * cx + t * t * x2;
        const py = inv * inv * y1 + 2 * inv * t * cy + t * t * y2;
        spawnMiniCursorNode(px, py, "cerolingo-fx-mini-trail", mode, 320, {
          "--mini-scale": scales[idx],
          "--mini-rot": `${(baseRot * (1 - t * 0.35)).toFixed(1)}deg`,
        });
      }, Math.round(glideMs * t * 0.5) + idx * 12);
    });
  }

  function spawnClickMitosis(x, y, mode = "click", opts = {}) {
    if (!isEnabled() || !document.body) return;

    const ring = document.createElement("div");
    ring.className = `cerolingo-fx-ring cerolingo-fx-mode-${mode}`;
    ring.style.left = `${Math.round(x)}px`;
    ring.style.top = `${Math.round(y)}px`;
    document.body.appendChild(ring);
    trackTransient(ring, 380);

    if (isReducedMotion() || mode === "typing" || mode === "mic") return;

    const count = opts.pinned ? 2 : mode === "confirm" ? 4 : 3;
    const baseAngle = Math.random() * Math.PI * 2;
    const myHideGen = hideGen;

    for (let i = 0; i < count; i++) {
      const angle =
        baseAngle +
        (i * Math.PI * 2) / count +
        (Math.random() - 0.5) * 0.48;
      const radius = 28 + Math.random() * 16;
      const dx = Math.cos(angle) * radius;
      const dy = Math.sin(angle) * radius;
      const scale = (0.68 + Math.random() * 0.16).toFixed(2);
      const rot = Math.max(-20, Math.min(20, Math.round(dx * 0.36)));

      setTimeout(() => {
        if (myHideGen !== hideGen || !isEnabled() || !document.body) return;
        spawnMiniCursorNode(x, y, "cerolingo-fx-mini-burst", mode, 500, {
          "--mini-dx": `${dx.toFixed(1)}px`,
          "--mini-dy": `${dy.toFixed(1)}px`,
          "--mini-scale": scale,
          "--mini-rot": `${rot}deg`,
        });
      }, i * 22);
    }
  }

  function spawnTargetPin(el, mode = "click", durationMs = 580) {
    if (!el || !isEnabled() || isReducedMotion() || !document.body) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return null;

    const px = Math.max(12, Math.min(window.innerWidth - 22, rect.right - 12));
    const py = Math.max(10, rect.top - 2);
    const pinId = `p_${pinSeq++}`;

    const pin = spawnMiniCursorNode(
      px,
      py,
      "cerolingo-fx-pin",
      mode,
      durationMs + 140,
      { "--pin-duration": `${durationMs}ms` },
      pinId,
    );
    if (!pin) return null;

    pin.dataset.fxMode = mode;

    const release = () => {
      activePins.delete(pinId);
      if (!pin.isConnected) return;
      pin.classList.add("is-fading");
      setTimeout(() => removeTransientEl(pin), 150);
    };

    activePins.set(pinId, release);
    return { id: pinId, el: pin, release };
  }

  function fadeNonConfirmSelectionFx() {
    document
      .querySelectorAll(".cerolingo-fx-pin:not(.cerolingo-fx-mode-confirm)")
      .forEach((node) => {
        node.classList.add("is-fading");
        setTimeout(() => removeTransientEl(node), 150);
      });

    document.querySelectorAll(".cerolingo-fx-marked").forEach((el) => {
      el.classList.remove("cerolingo-fx-marked");
      el.removeAttribute("data-cerolingo-fx-mode");
    });
  }

  function moveCursorTo(x, y, mode = "click", opts = {}) {
    if (!isEnabled()) return 0;
    const cursor = ensureCursor();
    if (!cursor) return 0;

    const prevX = Number(cursor.dataset.x ?? x);
    const prevY = Number(cursor.dataset.y ?? y);
    const dx = x - prevX;
    const dy = y - prevY;
    const dist = Math.hypot(dx, dy);
    const wasVisible = cursor.classList.contains("is-visible");

    cursor.setAttribute("data-mode", mode);

    const glideMs =
      typeof opts.glideMs === "number"
        ? opts.glideMs
        : wasVisible
          ? Math.round(Math.min(156, Math.max(68, dist * 0.2)))
          : 84;

    if (!wasVisible) {
      const spawnX = Math.round(x + 20);
      const spawnY = Math.round(y + 16);
      cursor.style.transitionDuration = "0ms, 90ms";
      cursor.style.transform = `translate3d(${spawnX}px, ${spawnY}px, 0)`;
      void cursor.offsetWidth;
    } else if (dist > 60 && opts.echoes !== false) {
      spawnGlideEchoes(prevX, prevY, x, y, glideMs, mode);
    }

    const tiltEl = cursor.querySelector(".cerolingo-cursor-tilt");
    if (tiltEl) {
      const tiltGen = nextDatasetGen(cursor, "tiltGen");
      const tiltDeg =
        mode === "typing" || mode === "mic"
          ? 0
          : wasVisible
            ? Math.max(-12, Math.min(12, dx * 0.03))
            : -5;
      tiltEl.style.setProperty("--cerolingo-tilt", `${tiltDeg.toFixed(1)}deg`);
      if (cursorTiltTimer) clearTimeout(cursorTiltTimer);
      cursorTiltTimer = setTimeout(() => {
        const live = document.getElementById(CURSOR_ID);
        if (live && live.dataset.tiltGen === tiltGen && tiltEl.isConnected) {
          tiltEl.style.setProperty("--cerolingo-tilt", "0deg");
        }
      }, Math.max(45, glideMs - 8));
    }

    cursor.dataset.x = String(Math.round(x));
    cursor.dataset.y = String(Math.round(y));
    cursor.dataset.lastActiveAt = String(Date.now());
    const gen = nextDatasetGen(cursor, "gen");

    cursor.style.transitionDuration = `${glideMs}ms, 90ms`;
    cursor.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
    cursor.classList.add("is-visible");

    if (cursorIdleTimer) clearTimeout(cursorIdleTimer);
    cursorIdleTimer = setTimeout(() => {
      const live = document.getElementById(CURSOR_ID);
      if (!live || live.dataset.gen !== gen) return;
      const last = Number(live.dataset.lastActiveAt || 0);
      if (Date.now() - last >= CURSOR_IDLE_MS - 20) {
        live.style.transitionDuration = `${glideMs}ms, 200ms`;
        live.classList.remove("is-visible", "is-pressing");
        live.setAttribute("data-mode", "click");
      }
    }, CURSOR_IDLE_MS);

    return glideMs;
  }

  function pulsePress() {
    const cursor = document.getElementById(CURSOR_ID);
    if (!cursor) return;
    const pressGen = nextDatasetGen(cursor, "pressGen");
    cursor.classList.remove("is-pressing");
    void cursor.offsetWidth;
    cursor.classList.add("is-pressing");

    if (cursorPressTimer) clearTimeout(cursorPressTimer);
    cursorPressTimer = setTimeout(() => {
      const live = document.getElementById(CURSOR_ID);
      if (live && live.dataset.pressGen === pressGen) {
        live.classList.remove("is-pressing");
      }
    }, 95);
  }

  function spawnTargetHighlight(el, mode = "click") {
    if (!el || !isEnabled() || !document.body) return;
    if (mode === "confirm") return;

    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;

    const markGen = (Number(el.dataset.cerolingoMarkGen || 0) + 1) & 0x7fffffff;
    el.dataset.cerolingoMarkGen = String(markGen);
    el.classList.add("cerolingo-fx-marked");
    el.setAttribute("data-cerolingo-fx-mode", mode);

    setTimeout(() => {
      if (el.isConnected && el.dataset.cerolingoMarkGen === String(markGen)) {
        el.classList.remove("cerolingo-fx-marked");
        el.removeAttribute("data-cerolingo-fx-mode");
      }
    }, 740);
  }

  function applyTransientPress(el) {
    if (!el || !isEnabled()) return;
    el.classList.remove("cerolingo-btn-release");
    el.classList.add("cerolingo-btn-press");
    setTimeout(() => {
      if (!el.isConnected) return;
      el.classList.remove("cerolingo-btn-press");
      el.classList.add("cerolingo-btn-release");
      setTimeout(() => {
        if (el.isConnected) el.classList.remove("cerolingo-btn-release");
      }, 190);
    }, 100);
  }

  function spawnMatchLink(el1, el2) {
    if (!el1 || !el2 || !isEnabled() || !document.body) return;
    const r1 = el1.getBoundingClientRect();
    const r2 = el2.getBoundingClientRect();
    if (r1.width < 4 || r2.width < 4) return;

    const x1 = r1.left + r1.width * 0.5;
    const y1 = r1.top + r1.height * 0.5;
    const x2 = r2.left + r2.width * 0.5;
    const y2 = r2.top + r2.height * 0.5;
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const mx = (x1 + x2) * 0.5;
    const my = (y1 + y2) * 0.5 - Math.min(34, dist * 0.14);
    const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    const approxLen = Math.round(dist * 1.15) + 20;

    const svg = createSvgEl("svg", { class: "cerolingo-fx-match-line" });
    const outer = createSvgEl("path", { class: "cerolingo-fx-match-path", d });
    outer.style.setProperty("--line-len", String(approxLen));
    const core = createSvgEl("path", {
      class: "cerolingo-fx-match-path-core",
      d,
    });
    core.style.setProperty("--line-len", String(approxLen));

    svg.append(outer, core);
    document.body.appendChild(svg);
    trackTransient(svg, 460);
  }

  function spawnKeycapPopAt(x, topY, label) {
    if (!isEnabled() || !document.body) return;
    const key = document.createElement("div");
    key.className = "cerolingo-fx-keycap";
    key.textContent = label === " " ? "␣" : String(label).slice(0, 2);

    const rot = Math.round((Math.random() - 0.5) * 10);
    key.style.left = `${Math.round(x)}px`;
    key.style.top = `${Math.round(Math.max(12, topY - 4))}px`;
    key.style.setProperty("--key-rot", `${rot}deg`);

    document.body.appendChild(key);
    trackTransient(key, 400);
  }

  function spawnKeycapPop(wrap, label, progress = 0.5) {
    if (!wrap || !isEnabled() || !document.body) return;
    const rect = wrap.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return;

    const x =
      rect.left +
      Math.min(
        rect.width - 18,
        Math.max(18, rect.width * (0.12 + progress * 0.72)),
      );
    spawnKeycapPopAt(x, rect.top, label);
  }

  async function spawnMicBypassFx(scope, fallbackEl) {
    if (!isEnabled() || !document.body) return;
    const micBtn =
      scope.querySelector?.('[data-test="challenge-speak-button"]') ||
      document.querySelector('[data-test="challenge-speak-button"]') ||
      fallbackEl;
    if (!micBtn) return;

    const rect = micBtn.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;

    markSolvingActive();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const glideMs = moveCursorTo(cx, cy, "mic", { glideMs: 70 });
    if (glideMs > 0) {
      await sleep(Math.max(30, glideMs - 10));
    }

    pulsePress();
    spawnTargetHighlight(micBtn, "mic");
    spawnClickMitosis(cx, cy, "mic");
    applyTransientPress(micBtn);
    await sleep(160);
  }

  function spawnAudioListenFx(scope) {
    if (!isEnabled() || !document.body) return;
    const anchor =
      scope.querySelector?.(
        '[data-test="challenge-listen-button"], [data-test="audio-button"], button[aria-label*="audio" i], button[aria-label*="listen" i]',
      ) || scope;
    if (!anchor) return;

    const now = Date.now();
    if (now - Number(anchor._cerolingoAudioFxAt || 0) < 900) return;
    anchor._cerolingoAudioFxAt = now;

    const rect = anchor.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;

    const pill = document.createElement("div");
    pill.className = "cerolingo-fx-audio-wave";
    const x = rect.left + rect.width * 0.5;
    const y =
      anchor === scope
        ? Math.max(54, rect.top + 36)
        : rect.top + rect.height * 0.5;
    pill.style.left = `${Math.round(x)}px`;
    pill.style.top = `${Math.round(y)}px`;

    for (let i = 0; i < 5; i++) {
      const bar = document.createElement("i");
      bar.className = "cerolingo-fx-eq-bar";
      pill.appendChild(bar);
    }

    document.body.appendChild(pill);
    trackTransient(pill, 520);
  }

  function startTypingHalo(el) {
    if (!el || !isEnabled() || !document.body) return null;
    const wrap = el.closest("label") || el;
    el.classList.remove("cerolingo-bot-typing-out");
    el.classList.add("cerolingo-bot-typing");
    if (wrap !== el) {
      wrap.classList.remove("cerolingo-bot-typing-out");
      wrap.classList.add("cerolingo-bot-typing");
    }

    return { el, wrap };
  }

  function endTypingHalo(handle) {
    if (!handle) return;
    const { el, wrap } = handle;
    if (el?.isConnected) {
      el.classList.add("cerolingo-bot-typing-out");
      el.classList.remove("cerolingo-bot-typing");
      setTimeout(() => {
        if (el.isConnected) el.classList.remove("cerolingo-bot-typing-out");
      }, 220);
    }
    if (wrap && wrap !== el && wrap.isConnected) {
      wrap.classList.add("cerolingo-bot-typing-out");
      wrap.classList.remove("cerolingo-bot-typing");
      setTimeout(() => {
        if (wrap.isConnected) wrap.classList.remove("cerolingo-bot-typing-out");
      }, 220);
    }
  }

  async function ensureInViewport(el) {
    if (!el || !el.isConnected) return;
    const rect = el.getBoundingClientRect();
    if (rect.bottom < 8 || rect.top > window.innerHeight - 8) {
      try {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        await sleep(55);
      } catch {}
    }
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

    const now = Date.now();
    const minDebounce = opts.minDebounce ?? 110;
    if (now - Number(el._cerolingoLastClickAt || 0) < minDebounce) {
      return opts.returnPin ? { clicked: false, pin: null } : false;
    }
    el._cerolingoLastClickAt = now;

    if (!isEnabled()) {
      el.click();
      return opts.returnPin ? { clicked: true, pin: null } : true;
    }

    await ensureInViewport(el);
    if (
      !el.isConnected ||
      el.disabled ||
      el.getAttribute?.("aria-disabled") === "true"
    ) {
      return opts.returnPin ? { clicked: false, pin: null } : false;
    }

    const mode = opts.mode || "click";
    if (opts.clearSelection === true) {
      fadeNonConfirmSelectionFx();
    }
    markSolvingActive();

    let pinHandle = null;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const jx = (Math.random() - 0.5) * Math.min(8, rect.width * 0.22);
      const jy = (Math.random() - 0.5) * Math.min(6, rect.height * 0.22);
      const targetX = rect.left + rect.width * 0.5 + jx;
      const targetY = rect.top + rect.height * 0.5 + jy;

      const glideMs = moveCursorTo(targetX, targetY, mode);
      if (glideMs > 0) {
        await sleep(Math.max(36, glideMs - 14));
      }

      pulsePress();
      spawnTargetHighlight(el, mode);
      const shouldPin = Boolean(opts.pin || opts.returnPin);
      spawnClickMitosis(targetX, targetY, mode, { pinned: shouldPin });
      if (shouldPin) {
        pinHandle = spawnTargetPin(
          el,
          mode,
          opts.returnPin ? 1100 : (opts.pinDurationMs ?? 580),
        );
      }
      applyTransientPress(el);
      await sleep(24);
    }

    if (
      el.isConnected &&
      !el.disabled &&
      el.getAttribute?.("aria-disabled") !== "true"
    ) {
      el.click();
    }
    await sleep(16);
    return opts.returnPin ? { clicked: true, pin: pinHandle } : true;
  }

  function setReactInputValue(el, value) {
    const proto =
      el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;

    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }

    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function normalizeCompare(text) {
    return String(text ?? "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function computeCaretPosition(el, wrap, prefix) {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    const rawPadL = parseFloat(style.paddingLeft);
    const padLeft = Number.isFinite(rawPadL) ? rawPadL : 14;
    const rawPadR = parseFloat(style.paddingRight);
    const padRight = Number.isFinite(rawPadR) ? rawPadR : 14;
    const borderLeft = parseFloat(style.borderLeftWidth) || 0;
    const borderRight = parseFloat(style.borderRightWidth) || 0;
    const scrollLeft = el.scrollLeft || 0;
    const textWidth = measureTextWidth(prefix, el);
    const minX = rect.left + borderLeft + padLeft + 8;
    const maxX = Math.max(minX, rect.right - borderRight - padRight - 6);
    const x = Math.max(
      minX,
      Math.min(maxX, rect.left + borderLeft + padLeft + textWidth - scrollLeft + 9),
    );
    const y = rect.top + Math.min(rect.height * 0.5, 28);
    const topY = wrap.getBoundingClientRect().top;
    return { x, y, topY };
  }

  async function typewriteInput(el, value) {
    if (!el || value == null) return;
    const str = String(value);
    if (!str) return;
    if (normalizeCompare(el.value) === normalizeCompare(str)) return;

    if (!isEnabled()) {
      el.focus();
      setReactInputValue(el, str);
      return;
    }

    await ensureInViewport(el);
    markSolvingActive();

    const wrap = el.closest("label") || el;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const startPos = computeCaretPosition(el, wrap, "");
      const glideMs = moveCursorTo(startPos.x, startPos.y, "click");
      if (glideMs > 0) await sleep(Math.max(30, glideMs - 12));
      pulsePress();
      spawnClickMitosis(startPos.x, startPos.y, "click");
      moveCursorTo(startPos.x, startPos.y, "typing", {
        glideMs: 40,
        echoes: false,
      });
    }

    const haloHandle = startTypingHalo(el);
    el.focus();

    const totalSteps = Math.min(str.length, 12);
    const stepSize = Math.max(1, Math.ceil(str.length / totalSteps));
    const keycapInterval = Math.max(1, Math.ceil(totalSteps / 4));
    let stepIdx = 0;

    for (let i = stepSize; i < str.length; i += stepSize) {
      if (!el.isConnected) break;
      const prefix = str.slice(0, i);
      markSolvingActive();
      setReactInputValue(el, prefix);
      const pos = computeCaretPosition(el, wrap, prefix);
      moveCursorTo(pos.x, pos.y, "typing", { glideMs: 36, echoes: false });
      if (stepIdx % keycapInterval === 0) {
        spawnKeycapPopAt(pos.x, pos.topY, str[i - 1]);
      }
      stepIdx++;
      await sleep(jitter(18, 6));
    }

    if (el.isConnected) {
      setReactInputValue(el, str);
      const endPos = computeCaretPosition(el, wrap, str);
      moveCursorTo(endPos.x, endPos.y, "typing", { glideMs: 36, echoes: false });
      spawnKeycapPopAt(endPos.x, endPos.topY, str[str.length - 1]);
    }
    await sleep(36);
    endTypingHalo(haloHandle);
  }

  async function typewriteContentEditable(el, value) {
    if (!el || !value) return;
    const str = String(value);
    if (normalizeCompare(el.textContent) === normalizeCompare(str)) return;

    const applyEditable = (text) => {
      el.textContent = text;
      try {
        el.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data: text,
          }),
        );
      } catch {
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };

    if (!isEnabled()) {
      el.focus();
      applyEditable(str);
      return;
    }

    await ensureInViewport(el);
    markSolvingActive();

    const wrap = el.closest("label") || el;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const startPos = computeCaretPosition(el, wrap, "");
      const glideMs = moveCursorTo(startPos.x, startPos.y, "click");
      if (glideMs > 0) await sleep(Math.max(30, glideMs - 12));
      pulsePress();
      spawnClickMitosis(startPos.x, startPos.y, "click");
      moveCursorTo(startPos.x, startPos.y, "typing", {
        glideMs: 40,
        echoes: false,
      });
    }

    const haloHandle = startTypingHalo(el);
    el.focus();

    const totalSteps = Math.min(str.length, 11);
    const stepSize = Math.max(1, Math.ceil(str.length / totalSteps));
    const keycapInterval = Math.max(1, Math.ceil(totalSteps / 3));
    let stepIdx = 0;

    for (let i = stepSize; i < str.length; i += stepSize) {
      if (!el.isConnected) break;
      const prefix = str.slice(0, i);
      markSolvingActive();
      applyEditable(prefix);
      const pos = computeCaretPosition(el, wrap, prefix);
      moveCursorTo(pos.x, pos.y, "typing", { glideMs: 36, echoes: false });
      if (stepIdx % keycapInterval === 0) {
        spawnKeycapPopAt(pos.x, pos.topY, str[i - 1]);
      }
      stepIdx++;
      await sleep(jitter(18, 6));
    }

    if (el.isConnected) {
      applyEditable(str);
      const endPos = computeCaretPosition(el, wrap, str);
      moveCursorTo(endPos.x, endPos.y, "typing", { glideMs: 36, echoes: false });
      spawnKeycapPopAt(endPos.x, endPos.topY, str[str.length - 1]);
    }
    await sleep(36);
    endTypingHalo(haloHandle);
  }

  function findTarget(targetId) {
    if (!targetId) return null;
    const escaped =
      typeof CSS?.escape === "function"
        ? CSS.escape(String(targetId))
        : String(targetId).replace(/["\\]/g, "");
    const el = document.querySelector(`[${TARGET_ATTR}="${escaped}"]`);
    if (el) el.removeAttribute(TARGET_ATTR);
    return el;
  }

  function sendBridgeResponse(payload) {
    document.dispatchEvent(
      new CustomEvent(RES_EVENT, { detail: JSON.stringify(payload) }),
    );
  }

  document.addEventListener(REQ_EVENT, async (event) => {
    if (typeof event.detail !== "string") return;
    let req;
    try {
      req = JSON.parse(event.detail);
    } catch {
      return;
    }
    if (!req || !req.id || !document.documentElement) return;

    document.documentElement.setAttribute(ACK_ATTR, String(req.id));
    const el1 = findTarget(req.targetId);
    const el2 = findTarget(req.targetId2);

    try {
      if (req.action === "click") {
        const result = await click(el1, req.opts || {});
        if (req.opts?.returnPin) {
          sendBridgeResponse({
            id: req.id,
            clicked: Boolean(result?.clicked),
            pinId: result?.pin?.id || null,
          });
        } else {
          sendBridgeResponse({ id: req.id, clicked: Boolean(result) });
        }
      } else if (req.action === "typewriteInput") {
        await typewriteInput(el1, req.value);
        sendBridgeResponse({ id: req.id, ok: true });
      } else if (req.action === "spawnMatchLink") {
        spawnMatchLink(el1, el2);
        sendBridgeResponse({ id: req.id, ok: true });
      } else if (req.action === "releasePin") {
        const release = activePins.get(req.pinId);
        if (release) release();
        sendBridgeResponse({ id: req.id, ok: true });
      } else if (req.action === "hideVisuals") {
        hideVisuals();
        sendBridgeResponse({ id: req.id, ok: true });
      } else {
        sendBridgeResponse({ id: req.id, ok: false });
      }
    } catch {
      sendBridgeResponse({ id: req.id, clicked: false, ok: false });
    }
  });

  window[FX_SYMBOL] = {
    isEnabled,
    sleep,
    jitter,
    markSolvingActive,
    ensureCursor,
    moveCursorTo,
    pulsePress,
    spawnClickMitosis,
    spawnTargetPin,
    spawnTargetHighlight,
    fadeNonConfirmSelectionFx,
    spawnMatchLink,
    spawnKeycapPop,
    spawnKeycapPopAt,
    spawnMicBypassFx,
    spawnAudioListenFx,
    startTypingHalo,
    endTypingHalo,
    ensureInViewport,
    setReactInputValue,
    typewriteInput,
    typewriteContentEditable,
    click,
    hideVisuals,
  };
})();
