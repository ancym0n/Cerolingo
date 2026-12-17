(() => {
  const FX_SYMBOL = Symbol.for("cerolingo.fx");
  const REQ_EVENT = "cerolingo:fx-req";
  const RES_EVENT = "cerolingo:fx-res";
  const TARGET_ATTR = "data-cerolingo-fx-id";
  const ACK_ATTR = "data-cerolingo-fx-ack";

  const CURSOR_ID = "cerolingoVirtualCursor";
  const SOLVING_BAR_ID = "cerolingoSolvingBar";
  const CURSOR_VERSION = "7";
  const CURSOR_IDLE_MS = 950;
  const SOLVING_IDLE_MS = 1200;
  const MAX_TRANSIENT_FX = 48;
  const FX_TIMING = {
    singleGlideMinMs: 42,
    singleGlideMaxMs: 96,
    singleClickPreWaitRatio: 0.72,
    sequenceGlideMs: 82,
    sequenceStaggerMs: 22,
    sequenceClickBeatMs: 24,
    matchPairGlideMs: 78,
    matchPairStaggerMs: 42,
    matchPairClickBeatMs: 34,
    matchPairSettledGapMs: 22,
    typingSegmentGlideMs: 68,
    typingSegmentStaggerMs: 26,
    typingPerCharMs: 11,
  };

  // Plush Feather-style curved pointer in 32x32 viewBox (contour-edge tip hotspot at 4.7, 3.8)
  const POINTER_PATH_D =
    "M5.4 6.2 C4.7 4.4 5.4 3.5 7.2 4.3 C14.0 7.2 21.0 10.6 24.6 12.6 C26.3 13.4 26.0 15.7 23.6 16.1 C17.4 16.0 16.2 17.4 14.3 24.0 C13.5 25.8 11.4 25.8 10.6 24.0 C8.2 18.6 6.7 12.4 5.4 6.2 Z";
  const CONFIRM_CHECK_D = "M10.1 14.4 L12.8 17.1 L17.3 12.1";
  const CARET_PATH_D =
    "M16.0 6.6 C17.8 6.6 19.2 5.8 19.8 5.8 C20.6 5.8 20.9 7.0 20.1 7.6 C19.0 8.4 17.5 8.9 17.4 10.0 V22.0 C17.5 23.1 19.0 23.6 20.1 24.4 C20.9 25.0 20.6 26.2 19.8 26.2 C19.2 26.2 17.8 25.4 16.0 25.4 C14.2 25.4 12.8 26.2 12.2 26.2 C11.4 26.2 11.1 25.0 11.9 24.4 C13.0 23.6 14.5 23.1 14.6 22.0 V10.0 C14.5 8.9 13.0 8.4 11.9 7.6 C11.1 7.0 11.4 5.8 12.2 5.8 C12.8 5.8 14.2 6.6 16.0 6.6 Z";
  const SPEAKER_BODY_D =
    "M5.4 12.6 C5.4 11.3 6.3 10.4 7.6 10.4 H10.5 L15.8 6.4 C17.0 5.5 18.4 6.4 18.4 7.9 V22.1 C18.4 23.6 17.0 24.5 15.8 23.6 L10.5 19.6 H7.6 C6.3 19.6 5.4 18.7 5.4 17.4 Z";
  const SPEAKER_WAVE1_D = "M21.4 11.2 Q23.6 15.0 21.4 18.8";
  const SPEAKER_WAVE2_D = "M24.6 8.4 Q27.8 15.0 24.6 21.6";

  const activeTransient = [];
  const transientData = new WeakMap();
  const activePins = new Map();
  let measureCtx = null;
  let pinSeq = 1;
  let matchClipCounter = 0;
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

    const ledge = createSvgEl("g", {
      class: "cerolingo-tactile-ledge",
      transform: `translate(0, ${isMini ? 2.0 : 2.5})`,
    });
    ledge.appendChild(
      createSvgEl("path", {
        class: "cerolingo-pointer-ledge-path",
        d: POINTER_PATH_D,
      }),
    );

    const face = createSvgEl("g", { class: "cerolingo-tactile-face" });
    face.appendChild(
      createSvgEl("path", {
        class: "cerolingo-pointer-path",
        d: POINTER_PATH_D,
      }),
    );

    const clipId = `cerolingoMatchClip${++matchClipCounter}`;
    const defs = createSvgEl("defs");
    const clip = createSvgEl("clipPath", { id: clipId });
    clip.appendChild(createSvgEl("path", { d: POINTER_PATH_D }));
    defs.appendChild(clip);
    svg.appendChild(defs);

    const matchDetail = createSvgEl("g", {
      class: "cerolingo-pointer-match-detail",
      "clip-path": `url(#${clipId})`,
    });
    matchDetail.appendChild(
      createSvgEl("path", {
        d: "M9.6 1.5 L12.4 1.5 L17.2 27.5 L14.4 27.5 Z",
        fill: "#8dbeff",
      }),
    );
    matchDetail.appendChild(
      createSvgEl("path", {
        d: "M15.4 1.5 L18.2 1.5 L23.0 27.5 L20.2 27.5 Z",
        fill: "#8dbeff",
      }),
    );
    face.appendChild(matchDetail);

    face.appendChild(
      createSvgEl("path", {
        class: "cerolingo-pointer-stroke-cap",
        d: POINTER_PATH_D,
      }),
    );

    if (!isMini) {
      face.appendChild(
        createSvgEl("path", {
          class: "cerolingo-pointer-confirm-check",
          d: CONFIRM_CHECK_D,
        }),
      );
    }

    svg.append(ledge, face);
    return svg;
  }

  function buildTypingGlyphSvg(size = 32, isMini = false) {
    const svg = createSvgEl("svg", {
      viewBox: "0 0 32 32",
      width: size,
      height: size,
      class: isMini
        ? "cerolingo-cursor-svg cerolingo-mini-typing-svg cerolingo-glyph-typing"
        : "cerolingo-cursor-svg cerolingo-glyph-typing",
    });

    const ledge = createSvgEl("g", {
      class: "cerolingo-tactile-ledge",
      transform: `translate(0, ${isMini ? 1.9 : 2.2})`,
    });
    ledge.appendChild(
      createSvgEl("path", {
        class: "cerolingo-caret-ledge-path",
        d: CARET_PATH_D,
      }),
    );

    const face = createSvgEl("g", { class: "cerolingo-tactile-face" });
    face.appendChild(
      createSvgEl("path", {
        class: "cerolingo-caret-face-path",
        d: CARET_PATH_D,
      }),
    );

    svg.append(ledge, face);
    return svg;
  }

  function appendMicCradle(group, pathClass) {
    group.appendChild(
      createSvgEl("path", {
        class: pathClass,
        d: "M7.8 12.6 A8.2 8.2 0 0 0 24.2 12.6 M16 20.8 V25.0 M11.4 25.0 H20.6",
      }),
    );
  }

  function buildMicGlyphSvg() {
    const svg = createSvgEl("svg", {
      viewBox: "0 0 32 32",
      width: 32,
      height: 32,
      class: "cerolingo-cursor-svg cerolingo-glyph-mic",
    });

    const ledge = createSvgEl("g", {
      class: "cerolingo-tactile-ledge",
      transform: "translate(0, 2.4)",
    });
    ledge.appendChild(
      createSvgEl("rect", {
        class: "cerolingo-mic-ledge-shape",
        x: 11.2,
        y: 3.6,
        width: 9.6,
        height: 14.0,
        rx: 4.8,
      }),
    );
    appendMicCradle(ledge, "cerolingo-mic-cradle-outline");

    const face = createSvgEl("g", { class: "cerolingo-tactile-face" });
    appendMicCradle(face, "cerolingo-mic-cradle-outline");
    appendMicCradle(face, "cerolingo-mic-cradle-fill");
    face.appendChild(
      createSvgEl("rect", {
        class: "cerolingo-mic-glyph-capsule",
        x: 11.2,
        y: 3.6,
        width: 9.6,
        height: 14.0,
        rx: 4.8,
      }),
    );
    face.appendChild(
      createSvgEl("path", {
        class: "cerolingo-mic-grille",
        d: "M14.2 7.4 H17.8 M14.2 10.6 H17.8",
      }),
    );
    face.appendChild(
      createSvgEl("path", {
        class: "cerolingo-mic-glyph-slash-outline",
        d: "M5.8 5.4 L26.2 24.8",
      }),
    );
    face.appendChild(
      createSvgEl("path", {
        class: "cerolingo-mic-glyph-slash",
        d: "M5.8 5.4 L26.2 24.8",
      }),
    );

    svg.append(ledge, face);
    return svg;
  }

  function buildListenGlyphSvg() {
    const svg = createSvgEl("svg", {
      viewBox: "0 0 32 32",
      width: 32,
      height: 32,
      class: "cerolingo-cursor-svg cerolingo-glyph-listen",
    });

    const clipId = `cerolingoListenClip${++matchClipCounter}`;
    const defs = createSvgEl("defs");
    const clip = createSvgEl("clipPath", { id: clipId });
    clip.appendChild(createSvgEl("path", { d: SPEAKER_BODY_D }));
    defs.appendChild(clip);
    svg.appendChild(defs);

    const ledge = createSvgEl("g", {
      class: "cerolingo-tactile-ledge",
      transform: "translate(0, 2.5)",
    });
    ledge.appendChild(
      createSvgEl("path", {
        class: "cerolingo-speaker-ledge",
        d: SPEAKER_BODY_D,
      }),
    );
    ledge.appendChild(
      createSvgEl("path", {
        class: "cerolingo-wave-outline",
        d: SPEAKER_WAVE1_D,
      }),
    );
    ledge.appendChild(
      createSvgEl("path", {
        class: "cerolingo-wave-outline",
        d: SPEAKER_WAVE2_D,
      }),
    );

    const face = createSvgEl("g", { class: "cerolingo-tactile-face" });
    face.appendChild(
      createSvgEl("path", {
        class: "cerolingo-speaker-body-base",
        d: SPEAKER_BODY_D,
      }),
    );
    face.appendChild(
      createSvgEl("path", {
        d: "M11.6 5.0 H19.2 V25.0 H11.6 Z",
        fill: "#d1e6ff",
        "clip-path": `url(#${clipId})`,
      }),
    );
    face.appendChild(
      createSvgEl("path", {
        class: "cerolingo-speaker-body-stroke",
        d: SPEAKER_BODY_D,
      }),
    );

    const w1 = createSvgEl("g", { class: "cerolingo-listen-wave-1" });
    w1.appendChild(
      createSvgEl("path", {
        class: "cerolingo-wave-outline",
        d: SPEAKER_WAVE1_D,
      }),
    );
    w1.appendChild(
      createSvgEl("path", {
        class: "cerolingo-wave-fill",
        d: SPEAKER_WAVE1_D,
      }),
    );

    const w2 = createSvgEl("g", { class: "cerolingo-listen-wave-2" });
    w2.appendChild(
      createSvgEl("path", {
        class: "cerolingo-wave-outline",
        d: SPEAKER_WAVE2_D,
      }),
    );
    w2.appendChild(
      createSvgEl("path", {
        class: "cerolingo-wave-fill",
        d: SPEAKER_WAVE2_D,
      }),
    );

    face.append(w1, w2);
    svg.append(ledge, face);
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
    return el.classList.contains("cerolingo-fx-ring");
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
      buildListenGlyphSvg(),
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
        ".cerolingo-fx-mini, .cerolingo-agent-cursor, .cerolingo-fx-ring, .cerolingo-fx-match-line, .cerolingo-fx-keycap",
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

  function spawnClickRing(x, y, mode = "click") {
    if (!isEnabled() || !document.body) return;
    const ring = document.createElement("div");
    ring.className = `cerolingo-fx-ring cerolingo-fx-mode-${mode}`;
    ring.style.left = `${Math.round(x)}px`;
    ring.style.top = `${Math.round(y)}px`;
    document.body.appendChild(ring);
    trackTransient(ring, 300);
  }

  function spawnAgentCursor(x, y, mode = "click", variant = "pointer", fallbackMs = 1400) {
    if (!isEnabled() || isReducedMotion() || !document.body) return null;
    const agent = document.createElement("div");
    agent.className =
      variant === "typing"
        ? "cerolingo-agent-cursor cerolingo-agent-typing cerolingo-fx-mode-typing"
        : `cerolingo-agent-cursor cerolingo-fx-mode-${mode}`;
    const startX = Math.round(x);
    const startY = Math.round(y);
    agent.style.transitionDuration = "0ms, 70ms";
    agent.style.transform = `translate3d(${startX}px, ${startY}px, 0)`;
    agent.appendChild(
      variant === "typing" ? buildTypingGlyphSvg(22, true) : buildPointerSvg(22, true),
    );
    document.body.appendChild(agent);
    void agent.offsetWidth;
    agent.classList.add("is-visible");
    trackTransient(agent, fallbackMs);
    return agent;
  }

  function moveAgentCursor(agent, x, y, durationMs = 76) {
    if (!agent || !agent.isConnected) return;
    agent.style.transitionDuration = `${Math.max(12, Math.round(durationMs))}ms, 70ms`;
    agent.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
  }

  function pressAgentCursor(agent) {
    if (!agent || !agent.isConnected) return;
    agent.classList.remove("is-pressing");
    void agent.offsetWidth;
    agent.classList.add("is-pressing");
  }

  function despawnAgentCursor(agent, delayMs = 90) {
    if (!agent || !agent.isConnected) return;
    setTimeout(() => {
      if (!agent.isConnected) return;
      agent.classList.remove("is-visible");
      setTimeout(() => {
        removeTransientEl(agent);
      }, 90);
    }, delayMs);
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

  function isCenteredMode(mode) {
    return mode === "typing" || mode === "mic" || mode === "listen";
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
          ? Math.round(
              Math.min(
                FX_TIMING.singleGlideMaxMs,
                Math.max(FX_TIMING.singleGlideMinMs, dist * 0.14),
              ),
            )
          : 56;

    if (!wasVisible) {
      const spawnX = Math.round(x + 16);
      const spawnY = Math.round(y + 12);
      cursor.style.transitionDuration = "0ms, 70ms";
      cursor.style.transform = `translate3d(${spawnX}px, ${spawnY}px, 0)`;
      void cursor.offsetWidth;
    }

    const tiltEl = cursor.querySelector(".cerolingo-cursor-tilt");
    if (tiltEl) {
      const tiltGen = nextDatasetGen(cursor, "tiltGen");
      const tiltDeg = isCenteredMode(mode)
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
    key.textContent = label === " " ? "␣" : String(label).slice(0, 14);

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
    spawnClickRing(cx, cy, "mic");
    applyTransientPress(micBtn);
    await sleep(85);
  }

  function spawnAudioListenFx(scope) {
    if (!isEnabled() || !document.body || !scope?.querySelector) return;
    const anchor = scope.querySelector(
      '[data-test="challenge-listen-button"], [data-test="audio-button"], button[aria-label*="audio" i], button[aria-label*="listen" i]',
    );
    if (!anchor || !anchor.isConnected) return;

    const now = Date.now();
    if (now - Number(anchor._cerolingoAudioFxAt || 0) < 900) return;
    anchor._cerolingoAudioFxAt = now;

    const rect = anchor.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;

    markSolvingActive();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    moveCursorTo(cx, cy, "listen", { glideMs: 76, echoes: false });
    spawnTargetHighlight(anchor, "listen");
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

  function dispatchMousePhase(el, kind, x, y) {
    const clientX = Math.round(x);
    const clientY = Math.round(y);
    const pointerType = kind === "down" ? "pointerdown" : "pointerup";
    const mouseType = kind === "down" ? "mousedown" : "mouseup";
    try {
      if (typeof PointerEvent === "function") {
        el.dispatchEvent(
          new PointerEvent(pointerType, {
            bubbles: true,
            cancelable: true,
            view: window,
            pointerId: 1,
            pointerType: "mouse",
            isPrimary: true,
            clientX,
            clientY,
            button: 0,
            buttons: kind === "down" ? 1 : 0,
          }),
        );
      }
    } catch {}
    try {
      el.dispatchEvent(
        new MouseEvent(mouseType, {
          bubbles: true,
          cancelable: true,
          view: window,
          clientX,
          clientY,
          button: 0,
          buttons: kind === "down" ? 1 : 0,
        }),
      );
    } catch {}
  }

  function dispatchKeyPhase(el, type, ch) {
    try {
      el.dispatchEvent(
        new KeyboardEvent(type, {
          key: ch,
          bubbles: true,
          cancelable: true,
        }),
      );
    } catch {}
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

    const initialRect = el.getBoundingClientRect();
    if (initialRect.width > 0 && initialRect.height > 0) {
      const jx = (Math.random() - 0.5) * Math.min(8, initialRect.width * 0.22);
      const jy = (Math.random() - 0.5) * Math.min(6, initialRect.height * 0.22);
      const glideX = initialRect.left + initialRect.width * 0.5 + jx;
      const glideY = initialRect.top + initialRect.height * 0.5 + jy;

      const glideMs = moveCursorTo(glideX, glideY, mode);
      if (glideMs > 0) {
        await sleep(Math.max(24, Math.round(glideMs * FX_TIMING.singleClickPreWaitRatio)));
      }
    }

    if (
      !el.isConnected ||
      el.disabled ||
      el.getAttribute?.("aria-disabled") === "true"
    ) {
      return opts.returnPin ? { clicked: false, pin: null } : false;
    }

    const liveRect = el.getBoundingClientRect();
    if (liveRect.width <= 0 || liveRect.height <= 0) {
      return opts.returnPin ? { clicked: false, pin: null } : false;
    }

    const targetX = liveRect.left + liveRect.width * 0.5;
    const targetY = liveRect.top + liveRect.height * 0.5;
    let pinHandle = null;

    dispatchMousePhase(el, "down", targetX, targetY);
    pulsePress();
    applyTransientPress(el);
    spawnTargetHighlight(el, mode);
    const shouldPin = Boolean(opts.pin || opts.returnPin);
    spawnClickRing(targetX, targetY, mode);
    if (shouldPin) {
      pinHandle = spawnTargetPin(
        el,
        mode,
        opts.returnPin ? 900 : (opts.pinDurationMs ?? 480),
      );
    }

    el.click();
    dispatchMousePhase(el, "up", targetX, targetY);
    await sleep(10);
    return opts.returnPin ? { clicked: true, pin: pinHandle } : true;
  }

  function performSyncElementClick(el, mode, pinDurationMs, minDebounce = 0) {
    if (
      !el ||
      !el.isConnected ||
      el.disabled ||
      el.getAttribute?.("aria-disabled") === "true"
    ) {
      return false;
    }
    const now = Date.now();
    if (
      minDebounce > 0 &&
      now - Number(el._cerolingoLastClickAt || 0) < minDebounce
    ) {
      return false;
    }
    const liveRect = el.getBoundingClientRect();
    if (liveRect.width <= 0 || liveRect.height <= 0) return false;
    el._cerolingoLastClickAt = now;
    const tx = liveRect.left + liveRect.width * 0.5;
    const ty = liveRect.top + liveRect.height * 0.5;

    dispatchMousePhase(el, "down", tx, ty);
    try {
      applyTransientPress(el);
      spawnTargetHighlight(el, mode);
      spawnClickRing(tx, ty, mode);
      if (pinDurationMs > 0) {
        spawnTargetPin(el, mode, pinDurationMs);
      }
    } catch {}
    el.click();
    dispatchMousePhase(el, "up", tx, ty);
    return { tx, ty };
  }

  async function clickSequence(elements, opts = {}) {
    const valid = Array.from(elements || []).filter(
      (el) =>
        el &&
        el.isConnected &&
        !el.disabled &&
        el.getAttribute?.("aria-disabled") !== "true",
    );
    if (valid.length === 0) return 0;

    if (!isEnabled() || isReducedMotion() || valid.length === 1) {
      let clicked = 0;
      for (const el of valid) {
        const res = await click(el, {
          minDebounce: opts.minDebounce ?? 40,
          mode: opts.mode || "click",
          pin: opts.pin !== false,
        });
        if (res && res !== false) clicked++;
        if (valid.length > 1) await sleep(8);
      }
      return clicked;
    }

    const mode = opts.mode || "click";
    const myHideGen = hideGen;
    const firstEl = valid[0];
    await ensureInViewport(firstEl);

    const anchorCursor = ensureCursor();
    let originX = Number(anchorCursor?.dataset.x ?? 0);
    let originY = Number(anchorCursor?.dataset.y ?? 0);
    if (!anchorCursor?.classList.contains("is-visible")) {
      const r0 = firstEl.getBoundingClientRect();
      originX = r0.left + r0.width * 0.5 + 24;
      originY = r0.top + r0.height * 0.5 + 20;
    }

    const staggerMs = opts.staggerMs ?? FX_TIMING.sequenceStaggerMs;
    const glideMs = opts.glideMs ?? FX_TIMING.sequenceGlideMs;
    const beatMs = opts.clickBeatMs ?? FX_TIMING.sequenceClickBeatMs;
    const pinDurationMs = opts.pin === false ? 0 : (opts.pinDurationMs ?? 420);
    const minDebounce = opts.minDebounce ?? 0;

    const readyPromises = valid.map(async (el, idx) => {
      if (idx > 0) await sleep(idx * staggerMs);
      if (myHideGen !== hideGen || !el.isConnected) return null;
      markSolvingActive();

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;

      const jx = ((idx % 3) - 1) * 2;
      const targetX = rect.left + rect.width * 0.5 + jx;
      const targetY = rect.top + rect.height * 0.5;
      const sx = originX + ((idx % 5) - 2) * 10;
      const sy = originY + Math.min(28, idx * 4) + 14;

      const agent = spawnAgentCursor(
        sx,
        sy,
        mode,
        "pointer",
        glideMs + beatMs * valid.length + 500,
      );
      moveAgentCursor(agent, targetX, targetY, glideMs);
      await sleep(Math.round(glideMs * 0.72));
      return { el, agent, targetX, targetY };
    });

    let lastClickAt = 0;
    let clickedCount = 0;
    let lastPos = null;

    for (let idx = 0; idx < valid.length; idx++) {
      const slot = await readyPromises[idx].catch(() => null);
      if (!slot) continue;
      const { el, agent, targetX, targetY } = slot;
      try {
        if (myHideGen !== hideGen || !el.isConnected) continue;
        const now = performance.now();
        const gap = lastClickAt > 0 ? Math.max(0, beatMs - (now - lastClickAt)) : 0;
        if (gap > 0) await sleep(gap);
        if (myHideGen !== hideGen || !el.isConnected) continue;

        const curRect = el.getBoundingClientRect();
        if (curRect.width > 0 && curRect.height > 0 && agent?.isConnected) {
          const lx = curRect.left + curRect.width * 0.5;
          const ly = curRect.top + curRect.height * 0.5;
          if (Math.hypot(lx - targetX, ly - targetY) > 10) {
            moveAgentCursor(agent, lx, ly, 24);
          }
        }
        pressAgentCursor(agent);
        const hit = performSyncElementClick(el, mode, pinDurationMs, minDebounce);
        if (hit) {
          clickedCount++;
          lastPos = hit;
          lastClickAt = performance.now();
        }
      } finally {
        despawnAgentCursor(agent, 110);
      }
    }

    if (lastPos) {
      moveCursorTo(lastPos.tx, lastPos.ty, mode, { glideMs: 40 });
    }
    return clickedCount;
  }

  async function clickMatchPairs(pairs, opts = {}) {
    const validPairs = Array.isArray(pairs)
      ? pairs.filter(
          (p) =>
            Array.isArray(p) &&
            p.length === 2 &&
            p[0] &&
            p[1] &&
            p[0] !== p[1] &&
            p[0].isConnected &&
            p[1].isConnected &&
            !p[0].disabled &&
            !p[1].disabled &&
            p[0].getAttribute?.("aria-disabled") !== "true" &&
            p[1].getAttribute?.("aria-disabled") !== "true",
        )
      : [];
    if (validPairs.length === 0) return 0;

    if (!isEnabled() || isReducedMotion() || validPairs.length === 1) {
      let matched = 0;
      for (const [leftEl, rightEl] of validPairs) {
        const res1 = await click(leftEl, { minDebounce: 50, mode: "match", returnPin: true });
        if (!res1?.clicked) continue;
        await sleep(isEnabled() ? 28 : 10);
        if (
          rightEl.isConnected &&
          !rightEl.disabled &&
          rightEl.getAttribute?.("aria-disabled") !== "true"
        ) {
          spawnMatchLink(leftEl, rightEl);
          const res2 = await click(rightEl, { minDebounce: 50, mode: "match" });
          if (res2) matched++;
        }
        res1.pin?.release?.();
        await sleep(isEnabled() ? 24 : 12);
      }
      return matched;
    }

    const myHideGen = hideGen;
    const anchor = ensureCursor();
    let originX = Number(anchor?.dataset.x ?? 0);
    let originY = Number(anchor?.dataset.y ?? 0);
    if (!anchor?.classList.contains("is-visible")) {
      const r0 = validPairs[0][0].getBoundingClientRect();
      originX = r0.left + r0.width * 0.5;
      originY = r0.top + r0.height * 0.5 + 24;
    }

    const staggerMs = opts.staggerMs ?? FX_TIMING.matchPairStaggerMs;
    const glideMs = opts.glideMs ?? FX_TIMING.matchPairGlideMs;
    const beatMs = opts.clickBeatMs ?? FX_TIMING.matchPairClickBeatMs;
    const gapMs = FX_TIMING.matchPairSettledGapMs;
    const minDebounce = opts.minDebounce ?? 0;

    const readyPairs = validPairs.map(async ([leftEl, rightEl], idx) => {
      if (idx > 0) await sleep(idx * staggerMs);
      if (myHideGen !== hideGen || !leftEl.isConnected || !rightEl.isConnected) return null;
      markSolvingActive();

      const r1 = leftEl.getBoundingClientRect();
      const r2 = rightEl.getBoundingClientRect();
      if (r1.width <= 0 || r2.width <= 0) return null;

      const x1 = r1.left + r1.width * 0.5;
      const y1 = r1.top + r1.height * 0.5;
      const x2 = r2.left + r2.width * 0.5;
      const y2 = r2.top + r2.height * 0.5;

      const agentL = spawnAgentCursor(
        originX + (idx % 2 === 0 ? -18 : 14),
        originY + 18,
        "match",
        "pointer",
        glideMs + validPairs.length * 140 + 500,
      );
      const agentR = spawnAgentCursor(
        originX + 46,
        originY + 26,
        "match",
        "pointer",
        glideMs + validPairs.length * 140 + 500,
      );
      moveAgentCursor(agentL, x1, y1, glideMs);
      moveAgentCursor(agentR, x2, y2, glideMs);
      await sleep(Math.round(glideMs * 0.78));
      return { leftEl, rightEl, agentL, agentR };
    });

    let matchedCount = 0;
    let lastPos = null;

    for (let idx = 0; idx < validPairs.length; idx++) {
      const slot = await readyPairs[idx].catch(() => null);
      if (!slot) continue;
      const { leftEl, rightEl, agentL, agentR } = slot;
      try {
        if (myHideGen !== hideGen || !leftEl.isConnected || !rightEl.isConnected) continue;
        pressAgentCursor(agentL);
        const hit1 = performSyncElementClick(leftEl, "match", 240, minDebounce);
        if (!hit1) continue;

        await sleep(beatMs);
        if (myHideGen !== hideGen || !rightEl.isConnected) continue;

        spawnMatchLink(leftEl, rightEl);
        pressAgentCursor(agentR);
        const hit2 = performSyncElementClick(rightEl, "match", 240, minDebounce);
        if (hit2) {
          matchedCount++;
          lastPos = hit2;
        }
        await sleep(gapMs);
      } finally {
        despawnAgentCursor(agentL, 80);
        despawnAgentCursor(agentR, 110);
      }
    }

    if (lastPos) {
      moveCursorTo(lastPos.tx, lastPos.ty, "match", { glideMs: 40 });
    }
    return matchedCount;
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
    const rawPadT = parseFloat(style.paddingTop);
    const padTop = Number.isFinite(rawPadT) ? rawPadT : 12;
    const borderLeft = parseFloat(style.borderLeftWidth) || 0;
    const borderRight = parseFloat(style.borderRightWidth) || 0;
    const borderTop = parseFloat(style.borderTopWidth) || 0;
    const innerWidth = Math.max(
      40,
      rect.width - borderLeft - borderRight - padLeft - padRight,
    );
    const minX = rect.left + borderLeft + padLeft + 6;
    const maxX = Math.max(minX, rect.right - borderRight - padRight - 6);

    const isMultiline = el.tagName === "TEXTAREA";
    let lineIndex = 0;
    let cursorOffsetX = 0;

    if (isMultiline) {
      const lines = String(prefix ?? "").split("\n");
      for (let idx = 0; idx < lines.length - 1; idx++) {
        const w = measureTextWidth(lines[idx], el);
        lineIndex += Math.max(1, Math.ceil(w / innerWidth));
      }
      const lastWidth = measureTextWidth(lines[lines.length - 1], el);
      const wrapCount = Math.floor(lastWidth / innerWidth);
      lineIndex += wrapCount;
      cursorOffsetX = wrapCount > 0 ? lastWidth % innerWidth : lastWidth;
    } else {
      cursorOffsetX = measureTextWidth(prefix, el) - (el.scrollLeft || 0);
    }

    const x = Math.max(
      minX,
      Math.min(maxX, rect.left + borderLeft + padLeft + cursorOffsetX + 7),
    );

    const wrapRect = wrap.getBoundingClientRect();
    if (isMultiline) {
      const fontSize = parseFloat(style.fontSize) || 16;
      const rawLineHeight = parseFloat(style.lineHeight);
      const lineHeight = Number.isFinite(rawLineHeight)
        ? rawLineHeight
        : Math.round(fontSize * 1.35);
      const rawY =
        rect.top +
        borderTop +
        padTop +
        lineIndex * lineHeight +
        lineHeight * 0.5 -
        (el.scrollTop || 0);
      const y = Math.max(
        rect.top + 10,
        Math.min(Math.max(rect.top + 10, rect.bottom - 10), rawY),
      );
      const topY = Math.max(wrapRect.top, y - lineHeight * 0.55);
      return { x, y, topY };
    }

    const y = rect.top + Math.min(rect.height * 0.5, 28);
    return { x, y, topY: wrapRect.top };
  }

  function splitTypingSegments(str) {
    const raw = str.match(/\S+\s*/g) || [str];
    const maxSegments = 6;
    if (raw.length <= maxSegments) return raw;

    const merged = [];
    const chunkSize = Math.ceil(raw.length / maxSegments);
    for (let i = 0; i < raw.length; i += chunkSize) {
      merged.push(raw.slice(i, i + chunkSize).join(""));
    }
    return merged;
  }

  async function runSegmentTypingAgents(el, wrap, str, applyChunkFn) {
    const haloHandle = startTypingHalo(el);
    el.focus();

    const segments = splitTypingSegments(str);
    const myHideGen = hideGen;
    const multiAgent = segments.length > 1 && !isReducedMotion();
    const startPos = computeCaretPosition(el, wrap, "");

    let segEndPrefix = "";
    const segmentMeta = segments.map((seg) => {
      const segStart = segEndPrefix;
      segEndPrefix += seg;
      return {
        seg,
        segStart,
        endPos: computeCaretPosition(el, wrap, segEndPrefix),
      };
    });

    let livePrefix = "";
    const perCharMs =
      str.length > 48 ? 8 : str.length > 24 ? 10 : FX_TIMING.typingPerCharMs;

    const readySegments = segmentMeta.map(async (meta, idx) => {
      if (multiAgent && idx > 0) {
        await sleep(idx * FX_TIMING.typingSegmentStaggerMs);
      }
      if (myHideGen !== hideGen || !el.isConnected) return null;

      let agent = null;
      if (multiAgent) {
        const entryPos = computeCaretPosition(el, wrap, meta.segStart);
        agent = spawnAgentCursor(
          startPos.x - 10,
          startPos.y + 18,
          "typing",
          "typing",
          segments.length * 180 + 700,
        );
        moveAgentCursor(
          agent,
          entryPos.x,
          entryPos.y,
          FX_TIMING.typingSegmentGlideMs,
        );
        await sleep(Math.round(FX_TIMING.typingSegmentGlideMs * 0.55));
      }
      return { meta, agent };
    });

    for (let idx = 0; idx < segmentMeta.length; idx++) {
      const slot = await readySegments[idx].catch(() => null);
      if (!slot) continue;
      const { meta, agent } = slot;
      try {
        if (myHideGen !== hideGen || !el.isConnected) continue;
        const chars = Array.from(meta.seg);
        const popLabel = meta.seg.trim();
        if (popLabel) {
          const popPos = computeCaretPosition(el, wrap, livePrefix);
          spawnKeycapPopAt(popPos.x, popPos.topY, popLabel);
        }
        for (let c = 0; c < chars.length; c++) {
          if (myHideGen !== hideGen || !el.isConnected) break;
          const ch = chars[c];
          livePrefix += ch;
          markSolvingActive();

          dispatchKeyPhase(el, "keydown", ch);
          applyChunkFn(livePrefix, ch);
          dispatchKeyPhase(el, "keyup", ch);

          const pos = computeCaretPosition(el, wrap, livePrefix);
          if (agent?.isConnected) {
            moveAgentCursor(agent, pos.x, pos.y, 18);
          }
          if (idx === segments.length - 1 || !multiAgent) {
            moveCursorTo(pos.x, pos.y, "typing", { glideMs: 18 });
          }
          if (!multiAgent && ch !== " " && (c % 2 === 0 || c === chars.length - 1)) {
            spawnKeycapPopAt(pos.x, pos.topY, ch);
          }

          if (c < chars.length - 1) {
            await sleep(jitter(perCharMs, 3));
          }
        }
      } finally {
        despawnAgentCursor(agent, 60);
      }
    }

    if (segmentMeta.length > 0) {
      const endPos = segmentMeta[segmentMeta.length - 1].endPos;
      moveCursorTo(endPos.x, endPos.y, "typing", { glideMs: 28 });
    }
    await sleep(16);
    endTypingHalo(haloHandle);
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
    if (!el.isConnected || el.disabled) return;
    markSolvingActive();

    const wrap = el.closest("label") || el;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const startPos = computeCaretPosition(el, wrap, "");
      const glideMs = moveCursorTo(startPos.x, startPos.y, "click", { glideMs: 56 });
      if (glideMs > 0) await sleep(Math.max(22, Math.round(glideMs * 0.72)));
      if (!el.isConnected || el.disabled) return;
      pulsePress();
      spawnClickRing(startPos.x, startPos.y, "click");
      moveCursorTo(startPos.x, startPos.y, "typing", { glideMs: 24 });
    }

    await runSegmentTypingAgents(el, wrap, str, (prefix) => {
      if (el.disabled) return;
      setReactInputValue(el, prefix);
      try {
        if (typeof el.setSelectionRange === "function") {
          el.setSelectionRange(prefix.length, prefix.length);
        }
      } catch {}
    });
  }

  async function typewriteContentEditable(el, value) {
    if (!el || !value) return;
    const str = String(value);
    if (normalizeCompare(el.textContent) === normalizeCompare(str)) return;

    const applyEditable = (text, insertedChar = text) => {
      el.textContent = text;
      try {
        el.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data: insertedChar,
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
    if (!el.isConnected) return;
    markSolvingActive();

    const wrap = el.closest("label") || el;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const startPos = computeCaretPosition(el, wrap, "");
      const glideMs = moveCursorTo(startPos.x, startPos.y, "click", { glideMs: 56 });
      if (glideMs > 0) await sleep(Math.max(22, Math.round(glideMs * 0.72)));
      if (!el.isConnected) return;
      pulsePress();
      spawnClickRing(startPos.x, startPos.y, "click");
      moveCursorTo(startPos.x, startPos.y, "typing", { glideMs: 24 });
    }

    await runSegmentTypingAgents(el, wrap, str, applyEditable);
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
      } else if (req.action === "clickSequence") {
        const list = Array.isArray(req.targetIds)
          ? req.targetIds.map((id) => findTarget(id)).filter(Boolean)
          : [];
        const count = await clickSequence(list, req.opts || {});
        sendBridgeResponse({ id: req.id, count, clicked: count > 0 });
      } else if (req.action === "clickMatchPairs") {
        const pairList = Array.isArray(req.pairIds)
          ? req.pairIds
              .map(([a, b]) => [findTarget(a), findTarget(b)])
              .filter(([a, b]) => a && b)
          : [];
        const matched = await clickMatchPairs(pairList, req.opts || {});
        sendBridgeResponse({ id: req.id, matched });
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
    spawnClickRing,
    spawnClickMitosis: spawnClickRing,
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
    clickSequence,
    clickMatchPairs,
    hideVisuals,
    _buildPointerSvg: buildPointerSvg,
    _buildTypingGlyphSvg: buildTypingGlyphSvg,
    _buildMicGlyphSvg: buildMicGlyphSvg,
    _buildListenGlyphSvg: buildListenGlyphSvg,
  };
})();
