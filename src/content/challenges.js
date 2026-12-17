(() => {
  const nativeLog =
    window[Symbol.for("cerolingo.log")] || console.log.bind(console);

  function cLog(title, text, ...extra) {
    nativeLog(
      `%c Cerolingo · ${title} %c ${text} `,
      "background: #6877fe; color: #e7ecff; padding: 3px 6px; border-radius: 4px 0 0 4px; font-weight: bold; font-family: sans-serif;",
      "background: #a1b2ff; color: #454faa; padding: 3px 6px; border-radius: 0 4px 4px 0; font-weight: bold; font-family: sans-serif;",
      ...extra,
    );
  }

  cLog("challenges.js", "loaded");

  let isSolvingChallenge = false;
  let solvingStartedAt = 0;
  const MAX_SOLVE_LOCK_MS = 10000;
  let lastSignature = "";
  let stallSince = 0;
  let stallCount = 0;
  let lastRecoveryAt = 0;

  function withTimeout(promise, ms, fallback = false) {
    let timer = null;
    return Promise.race([
      Promise.resolve(promise),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  }

  const getFx = () => window[Symbol.for("cerolingo.fx")];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const jitter = (base, spread = 14) =>
    Math.max(10, Math.round(base + (Math.random() - 0.5) * spread));

  const isFxEnabled = () =>
    getFx()?.isEnabled?.() ?? localStorage.getItem("botHighlight") !== "false";

  function hideBotVisuals() {
    getFx()?.hideVisuals?.();
  }

  function spawnMatchLink(el1, el2) {
    getFx()?.spawnMatchLink?.(el1, el2);
  }

  function spawnMicBypassFx(scope, fallbackEl) {
    return getFx()?.spawnMicBypassFx?.(scope, fallbackEl);
  }

  function spawnAudioListenFx(scope) {
    getFx()?.spawnAudioListenFx?.(scope);
  }

  function isVisibleElement(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      parseFloat(style.opacity) === 0 ||
      style.pointerEvents === "none"
    ) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isVisibleEditable(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      parseFloat(style.opacity) === 0 ||
      style.pointerEvents === "none"
    ) {
      return false;
    }
    // Empty inline contenteditable blanks (e.g. partialReverseTranslate) have width: 0, height > 0
    const rect = el.getBoundingClientRect();
    if (rect.height > 0 || rect.width > 0) return true;
    const parentRect = el.parentElement?.getBoundingClientRect();
    return Boolean(parentRect && parentRect.width > 0 && parentRect.height > 0);
  }

  function isButtonEnabled(el) {
    return Boolean(
      el &&
        !el.disabled &&
        el.getAttribute?.("aria-disabled") !== "true" &&
        isVisibleElement(el),
    );
  }

  function isAlreadySelected(el) {
    if (!el) return false;
    if (
      el.getAttribute("aria-checked") === "true" ||
      el.getAttribute("aria-pressed") === "true" ||
      el.getAttribute("aria-selected") === "true"
    ) {
      return true;
    }
    const input = el.querySelector?.(
      'input[type="checkbox"]:checked, input[type="radio"]:checked',
    );
    return Boolean(input);
  }

  async function botClick(el, opts = {}) {
    const fx = getFx();
    if (fx?.click) {
      return await fx.click(el, opts);
    }
    if (!el || !el.isConnected || el.disabled || el.getAttribute?.("aria-disabled") === "true") {
      return opts.returnPin ? { clicked: false, pin: null } : false;
    }
    el.click();
    return opts.returnPin ? { clicked: true, pin: null } : true;
  }

  async function botClickSequence(elements, opts = {}) {
    const fx = getFx();
    if (fx?.clickSequence) {
      return await fx.clickSequence(elements, opts);
    }
    let count = 0;
    for (const el of elements || []) {
      const clicked = await botClick(el, opts);
      if (clicked) count++;
      await sleep(10);
    }
    return count;
  }

  async function botClickMatchPairs(pairs, opts = {}) {
    const fx = getFx();
    if (fx?.clickMatchPairs) {
      return await fx.clickMatchPairs(pairs, opts);
    }
    let matched = 0;
    for (const [leftEl, rightEl] of pairs || []) {
      const first = await botClick(leftEl, { minDebounce: 60, mode: "match", returnPin: true });
      await sleep(16);
      if (first?.clicked && isButtonEnabled(rightEl)) {
        spawnMatchLink(leftEl, rightEl);
        if (await botClick(rightEl, { minDebounce: 60, mode: "match" })) {
          matched++;
        }
      }
      first?.pin?.release?.();
      await sleep(16);
    }
    return matched;
  }

  // Text normalization helpers
  function getTokenText(btn) {
    if (!btn) return "";
    const label = btn.querySelector('[data-test="challenge-tap-token-text"]');
    if (label) {
      return (label.textContent || label.innerText || "").trim();
    }
    const raw = (btn.innerText || btn.textContent || "").trim();
    // Strip leading hotkey prefix like "1\nword" without stripping numeric tokens
    const withoutHotkeyLine = raw.replace(/^\s*\d+\s*\n+/, "").trim();
    if (withoutHotkeyLine) return withoutHotkeyLine;
    return raw;
  }

  function normToken(text) {
    return String(text ?? "")
      .normalize("NFC")
      .replace(/\u00a0/g, " ")
      .replace(/[’‘‚`´]/g, "'")
      .replace(/[“”„«»]/g, '"')
      .replace(/[–—]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .toLocaleLowerCase();
  }

  function cleanToken(text) {
    return normToken(text)
      .replace(/…/g, "...")
      .replace(/\s+([?.!,;:])/g, "$1")
      .replace(/^[?.!,;:"'¡¿…\s-]+|[?.!,;:"'¡¿…\s-]+$/g, "")
      .trim();
  }

  function getButtonTokenCandidates(btn) {
    const out = new Set();
    const add = (val) => {
      const n = normToken(val);
      if (n) out.add(n);
    };
    add(getTokenText(btn));

    const dt = btn.getAttribute?.("data-test") || "";
    // Multi-word tokens can be encoded as "house-challenge-tap-token my"
    const dtMatch = dt.match(/^(.*?)-challenge-tap-token(?:\s+(.*))?$/);
    if (dtMatch) {
      add(dtMatch[1]);
      if (dtMatch[2]) add(`${dtMatch[2]} ${dtMatch[1]}`);
    }

    return Array.from(out);
  }

  function buttonMatchesToken(btn, expected) {
    const wantNorm = normToken(expected);
    if (!wantNorm) return false;
    const wantClean = cleanToken(expected);
    const cands = getButtonTokenCandidates(btn);

    if (cands.some((c) => c === wantNorm)) return true;
    if (wantClean && cands.some((c) => cleanToken(c) === wantClean)) return true;
    return false;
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

  async function typewriteReactInput(el, value) {
    const fx = getFx();
    if (fx?.typewriteInput) {
      return await fx.typewriteInput(el, value);
    }
    if (!el || value == null) return;
    const str = String(value);
    if (!str || normToken(el.value) === normToken(str)) return;
    el.focus();
    setReactInputValue(el, str);
  }

  async function typewriteContentEditable(el, value) {
    const fx = getFx();
    if (fx?.typewriteContentEditable) {
      return await fx.typewriteContentEditable(el, value);
    }
    if (!el || !value) return;
    const str = String(value);
    if (normToken(el.textContent) === normToken(str)) return;
    el.focus();
    el.textContent = str;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // Challenge detection & React fiber lookup
  function getWrapperOpacity(el) {
    if (!el) return 1;
    const wrapper = el.parentElement || el;
    const op = parseFloat(window.getComputedStyle(wrapper).opacity || "1");
    return Number.isNaN(op) ? 1 : op;
  }

  function isChallengeTransitioning(el) {
    if (!el) return false;
    return getWrapperOpacity(el) < 0.85;
  }

  function getActiveChallengeEl() {
    // Match challenge containers, not inner controls
    const all = Array.from(
      document.querySelectorAll(
        '[data-test^="challenge "], [data-test="challenge"]',
      ),
    );
    if (all.length === 0) return null;

    const candidates = [];
    for (const el of all) {
      const wrapper = el.parentElement || el;
      const style = window.getComputedStyle(wrapper);
      const opacity = parseFloat(style.opacity || "1");
      if (
        style.display === "none" ||
        opacity < 0.5 ||
        style.visibility === "hidden" ||
        style.pointerEvents === "none"
      ) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      const activeControls = el.querySelector(
        'button:not(:disabled):not([aria-disabled="true"]), input:not(:disabled), textarea:not(:disabled), [contenteditable="true"], [data-test="challenge-choice"], [data-test="challenge-choice-card"], [role="radio"], [role="checkbox"]',
      );
      candidates.push({ el, opacity, hasControls: Boolean(activeControls) });
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        if (b.hasControls !== a.hasControls) return b.hasControls ? 1 : -1;
        return b.opacity - a.opacity;
      });
      return candidates[0].el;
    }

    if (all.length === 1 && isVisibleElement(all[0])) return all[0];
    return all.find(isVisibleElement) || null;
  }

  function hasBlameBannerVisible() {
    const blame = document.querySelector(
      '[data-test^="blame "], [data-test="blame-correct"], [data-test="blame-incorrect"]',
    );
    return Boolean(blame && isVisibleElement(blame));
  }

  function getChallengeType(obj) {
    if (!obj || typeof obj !== "object") return null;
    return obj.type === "challenge" ? obj.challengeType : obj.type;
  }

  function hasChallengePayload(obj, expectedType) {
    if (!obj || typeof obj !== "object") return false;
    const objType = getChallengeType(obj);
    if (expectedType && objType && objType !== expectedType) return false;

    if (
      (!expectedType ||
        expectedType === "match" ||
        expectedType === "listenMatch" ||
        expectedType === "characterMatch" ||
        expectedType === "radioListenMatch" ||
        expectedType === "extendedMatch" ||
        expectedType === "extendedListenMatch") &&
      Array.isArray(obj.pairs) &&
      obj.pairs.length > 0
    ) {
      return true;
    }
    if (
      (Array.isArray(obj.correctTokens) && obj.correctTokens.length > 0) ||
      (Array.isArray(obj.correctSolutions) &&
        obj.correctSolutions.length > 0) ||
      (typeof obj.bestSolution === "string" && obj.bestSolution.length > 0) ||
      (typeof obj.answer === "string" && obj.answer.length > 0) ||
      (typeof obj.correctAnswer === "string" && obj.correctAnswer.length > 0) ||
      (typeof obj.solutionTranslation === "string" &&
        obj.solutionTranslation.length > 0 &&
        (Array.isArray(obj.choices) ||
          Array.isArray(obj.displayTokens) ||
          Array.isArray(obj.rows) ||
          typeof obj.correctIndex === "number" ||
          typeof obj.prompt === "string")) ||
      (Array.isArray(obj.displayTokens) && obj.displayTokens.length > 0) ||
      (Array.isArray(obj.rows) && obj.rows.length > 0) ||
      (Array.isArray(obj.choices) &&
        obj.choices.some((c) => c?.correct === true || c?.isCorrect === true)) ||
      typeof obj.correctIndex === "number" ||
      (Array.isArray(obj.correctIndices) && obj.correctIndices.length > 0) ||
      typeof obj.isTrue === "boolean" ||
      objType === "speak" ||
      objType === "listenSpeak" ||
      objType === "characterTrace" ||
      objType === "freeResponse" ||
      ((objType === "listen" ||
        objType === "listenComplete" ||
        objType === "listenIsolation") &&
        typeof obj.prompt === "string" &&
        obj.prompt.length > 0)
    ) {
      return true;
    }

    return false;
  }

  function extractFromCandidateObj(obj, expectedType) {
    if (!obj || typeof obj !== "object") return null;
    if (Array.isArray(obj.challenges) && typeof obj.challengeIndex === "number") {
      const ch = obj.challenges[obj.challengeIndex];
      if (hasChallengePayload(ch, expectedType)) return ch;
    }
    if (
      obj.session &&
      Array.isArray(obj.session.challenges) &&
      typeof obj.challengeIndex === "number"
    ) {
      const ch = obj.session.challenges[obj.challengeIndex];
      if (hasChallengePayload(ch, expectedType)) return ch;
    }
    if (hasChallengePayload(obj.challenge, expectedType)) return obj.challenge;
    if (hasChallengePayload(obj.currentChallenge, expectedType)) {
      return obj.currentChallenge;
    }
    if (hasChallengePayload(obj.element, expectedType)) return obj.element;
    if (hasChallengePayload(obj, expectedType)) return obj;
    return null;
  }

  function extractFromFiberNode(node, expectedType) {
    if (!node) return null;

    const fromProps = extractFromCandidateObj(node.memoizedProps, expectedType);
    if (fromProps) return fromProps;

    let s = node.memoizedState;
    let hookSteps = 0;
    while (s && hookSteps < 40) {
      hookSteps++;
      const fromState = extractFromCandidateObj(s.memoizedState, expectedType);
      if (fromState) return fromState;
      const fromQueue = extractFromCandidateObj(
        s.queue?.lastRenderedState,
        expectedType,
      );
      if (fromQueue) return fromQueue;
      s = s.next;
    }

    return null;
  }

  function findChallengeInTrees(activeEl, expectedType) {
    const startEl =
      activeEl ||
      document.querySelector(
        '[data-test="challenge-choice"], [data-test="challenge-choice-card"], [data-test*="-challenge-tap-token"], [data-test="challenge-text-input"], [data-test="challenge-translate-input"]',
      );

    if (startEl) {
      const fiberKey = Object.keys(startEl).find(
        (k) =>
          k.startsWith("__reactFiber$") ||
          k.startsWith("__reactInternalInstance$"),
      );
      if (fiberKey) {
        const startFiber = startEl[fiberKey];

        let curr = startFiber;
        while (curr) {
          const found = extractFromFiberNode(curr, expectedType);
          if (found) return found;
          curr = curr.return;
        }

        const visited = new Set();
        const subQueue = [startFiber];
        let subHead = 0;
        while (subHead < subQueue.length && visited.size < 2500) {
          const node = subQueue[subHead++];
          if (!node || visited.has(node)) continue;
          visited.add(node);

          const found = extractFromFiberNode(node, expectedType);
          if (found) return found;

          if (node.child) subQueue.push(node.child);
          if (node !== startFiber && node.sibling) subQueue.push(node.sibling);
        }
      }
    }

    if (!startEl) return null;

    const root = document.querySelector("#root");
    if (!root) return null;

    const rootFiberKey = Object.keys(root).find(
      (k) => k.startsWith("__reactContainer$") || k.startsWith("__reactFiber$"),
    );
    if (!rootFiberKey) return null;

    const visited = new Set();
    const queue = [root[rootFiberKey]];
    let head = 0;

    while (head < queue.length && visited.size < 4500) {
      const node = queue[head++];
      if (!node || visited.has(node)) continue;
      visited.add(node);

      const found = extractFromFiberNode(node, expectedType);
      if (found) return found;

      if (node.child) queue.push(node.child);
      if (node.sibling) queue.push(node.sibling);
    }

    return null;
  }

  function getChallenge(activeEl) {
    const dt = activeEl?.getAttribute("data-test") || "";
    const expectedType = dt.match(/challenge-([a-zA-Z]+)/)?.[1] || null;

    const matched = findChallengeInTrees(activeEl, expectedType);
    if (matched) return matched;

    if (expectedType) {
      return findChallengeInTrees(activeEl, null);
    }

    return null;
  }

  function extractBlankTokens(ch) {
    const blanks = [];
    const scanToken = (t) => {
      if (!t || typeof t !== "object") return;
      if (t.isBlank && typeof t.text === "string") {
        const trimmed = t.text.trim();
        if (trimmed) blanks.push(trimmed);
        return;
      }
      if (typeof t.damageStart === "number" && typeof t.text === "string") {
        const end =
          typeof t.damageEnd === "number" ? t.damageEnd : t.text.length;
        const slice = t.text.slice(t.damageStart, end).trim();
        if (slice) blanks.push(slice);
      }
    };

    const scanList = (arr) => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        if (Array.isArray(item)) {
          scanList(item);
        } else if (item && typeof item === "object") {
          if (Array.isArray(item.displayTokens)) {
            scanList(item.displayTokens);
          } else if (Array.isArray(item.cells)) {
            scanList(item.cells);
          } else if (Array.isArray(item.tokens)) {
            scanList(item.tokens);
          } else {
            scanToken(item);
          }
        }
      }
    };

    if (ch) {
      scanList(ch.displayTokens);
      scanList(ch.rows);
    }
    return blanks;
  }

  // Group consecutive blank tokens per input
  function extractBlankInputGroups(ch) {
    const groups = [];
    const scanTokenList = (arr) => {
      if (!Array.isArray(arr)) return;
      let currentBlank = "";
      const flush = () => {
        const cleaned = currentBlank.replace(/\s+/g, " ").trim();
        if (cleaned) groups.push(cleaned);
        currentBlank = "";
      };

      for (const item of arr) {
        if (Array.isArray(item)) {
          flush();
          scanTokenList(item);
        } else if (item && typeof item === "object") {
          if (Array.isArray(item.displayTokens)) {
            flush();
            scanTokenList(item.displayTokens);
          } else if (Array.isArray(item.cells)) {
            flush();
            scanTokenList(item.cells);
          } else if (Array.isArray(item.tokens)) {
            flush();
            scanTokenList(item.tokens);
          } else if (item.isBlank && typeof item.text === "string") {
            currentBlank += item.text;
          } else if (
            typeof item.damageStart === "number" &&
            typeof item.text === "string"
          ) {
            flush();
            const end =
              typeof item.damageEnd === "number"
                ? item.damageEnd
                : item.text.length;
            const slice = item.text.slice(item.damageStart, end).trim();
            if (slice) groups.push(slice);
          } else {
            flush();
          }
        } else {
          flush();
        }
      }
      flush();
    };

    if (ch) {
      scanTokenList(ch.displayTokens);
      scanTokenList(ch.rows);
    }
    return groups;
  }

  // Next / Continue helpers
  const CHECK_BUTTON_REGEX =
    /^(check|sprawdź|prüfen|comprobar|vérifier|verifica|verificar|kontrol|proveri|проверить|確認|확인|检查)$/i;

  const SAFE_NEXT_DATA_TESTS = [
    '[data-test="player-next"]',
    '[data-test="secondary-continue-button"]',
    '[data-test="quests-continue-button"]',
    '[data-test="session-complete-continue"]',
    '[data-test="practice-complete-continue"]',
    '[data-test="streak-continue-button"]',
    '[data-test="continue-button"]',
    '[data-test="plus-no-thanks"]',
    '[data-test="xp-boost-no-thanks"]',
    '[data-test="review-lesson-no-thanks"]',
    '[data-test="legendary-upsell-no-thanks"]',
    '[data-test="super-upsell-no-thanks"]',
    '[data-test="notification-drawer-no-thanks-button"]',
    '[data-test="practice-reminder-no-thanks"]',
    '[data-test="streak-freeze-no-thanks"]',
    '[data-test="create-profile-later"]',
  ];

  const SAFE_NEXT_TEXTS = new Set([
    "continue",
    "kontynuuj",
    "dalej",
    "weiter",
    "continuar",
    "continuer",
    "avanti",
    "continua",
    "suivant",
    "next",
    "done",
    "finish",
    "skip",
    "let's go",
    "claim",
    "claim xp",
    "got it",
    "later",
    "później",
    "no thanks",
    "no, thanks",
    "skip for now",
    "nie, dziękuję",
    "maybe later",
    "może później",
    "not now",
    "nie teraz",
    "i'll do it later",
    "pomiń",
    "gotowe",
    "zakończ",
    "odbierz",
    "odbierz xp",
    "fertig",
    "überspringen",
    "terminar",
  ]);

  function findNextButton(hasActiveChallenge = false) {
    for (const sel of SAFE_NEXT_DATA_TESTS) {
      const btn = document.querySelector(sel);
      if (!isButtonEnabled(btn)) continue;
      if (sel === '[data-test="player-next"]' && hasActiveChallenge) {
        const label = normToken(btn.innerText || btn.textContent || "");
        if (CHECK_BUTTON_REGEX.test(label) || !SAFE_NEXT_TEXTS.has(label)) {
          continue;
        }
      }
      return btn;
    }

    const candidateButtons = Array.from(document.querySelectorAll("button"));
    return (
      candidateButtons.find((btn) => {
        if (!isButtonEnabled(btn)) return false;
        if (
          btn.closest("#cerolingoModMenu") ||
          btn.closest('[data-test^="challenge"]') ||
          btn.closest('[data-test="word-bank"]')
        ) {
          return false;
        }
        const inOverlay = Boolean(btn.closest("#overlays"));
        if (hasActiveChallenge && !inOverlay) {
          return false;
        }
        const dt = btn.getAttribute("data-test") || "";
        if (
          dt.includes("challenge") ||
          dt.includes("story") ||
          dt.includes("stories") ||
          dt === "player-skip" ||
          dt === "quit-button" ||
          dt === "plus-offer-button" ||
          dt === "purchase-button"
        ) {
          return false;
        }
        const text = normToken(btn.innerText || btn.textContent || "");
        if (CHECK_BUTTON_REGEX.test(text)) return false;
        return SAFE_NEXT_TEXTS.has(text);
      }) || null
    );
  }

  async function clickNext(hasActiveChallenge = false, opts = {}) {
    const btn = findNextButton(hasActiveChallenge);
    if (btn) {
      return await botClick(btn, { mode: "confirm", ...opts });
    }
    return false;
  }

  async function clickCheckAndContinue() {
    await sleep(isFxEnabled() ? 45 : 14);

    const checkBtn = document.querySelector('[data-test="player-next"]');
    if (!isButtonEnabled(checkBtn)) {
      await clickNext(false, {
        minDebounce: 50,
        mode: "confirm",
        clearSelection: true,
      });
      return;
    }

    const beforeLabel = normToken(checkBtn.innerText || checkBtn.textContent || "");
    const hadBlameBefore = hasBlameBannerVisible();
    const clickedCheck = await botClick(checkBtn, {
      minDebounce: 50,
      mode: "confirm",
      clearSelection: hadBlameBefore,
    });
    if (!clickedCheck || hadBlameBefore) return;

    const deadline = Date.now() + 420;
    while (Date.now() < deadline) {
      await sleep(24);
      const nextBtn = document.querySelector('[data-test="player-next"]');
      if (!isButtonEnabled(nextBtn)) continue;

      const labelNow = normToken(nextBtn.innerText || nextBtn.textContent || "");
      const flipped =
        nextBtn !== checkBtn ||
        hasBlameBannerVisible() ||
        (beforeLabel && labelNow && labelNow !== beforeLabel);

      if (flipped) {
        await sleep(isFxEnabled() ? 45 : 12);
        await botClick(nextBtn, {
          minDebounce: 45,
          mode: "confirm",
          clearSelection: true,
        });
        return;
      }
    }
  }

  // Choices & word bank helpers
  function getChoiceElements(scope) {
    const raw = Array.from(
      scope.querySelectorAll(
        '[data-test="challenge-choice"], [data-test="challenge-choice-card"]',
      ),
    ).filter(isVisibleElement);

    // Keep outermost clickable element
    const deduped = raw.filter(
      (el) => !raw.some((other) => other !== el && other.contains(el)),
    );
    if (deduped.length > 0) return deduped;

    return Array.from(
      scope.querySelectorAll('[role="radio"], [role="checkbox"]'),
    ).filter(isVisibleElement);
  }

  function getEnabledBankButtons(scope) {
    const bank = scope.querySelector('[data-test="word-bank"]');
    const container = bank || scope;
    const selector = bank
      ? 'button:not([disabled]):not([aria-disabled="true"])'
      : 'button[data-test*="-challenge-tap-token"]:not([disabled]):not([aria-disabled="true"])';
    return {
      bank,
      buttons: Array.from(container.querySelectorAll(selector)).filter(
        isVisibleElement,
      ),
    };
  }

  async function tapWordSequence(scope, rawTokens, delayBase = 36, mode = "click") {
    const tokens = rawTokens
      .map((t) => (typeof t === "string" ? t : t?.text || t?.phrase))
      .filter(Boolean);
    if (tokens.length === 0) return false;

    const { buttons } = getEnabledBankButtons(scope);
    if (buttons.length === 0) return false;

    const usedButtons = new Set();
    const chosenButtons = [];

    for (const token of tokens) {
      const pool = buttons.filter((b) => !usedButtons.has(b));
      const wantNorm = normToken(token);
      const wantClean = cleanToken(token);

      const match =
        pool.find((b) => normToken(getTokenText(b)) === wantNorm) ||
        pool.find((b) => buttonMatchesToken(b, token)) ||
        (wantClean
          ? pool.find((b) => cleanToken(getTokenText(b)) === wantClean)
          : null);

      if (match) {
        usedButtons.add(match);
        chosenButtons.push(match);
      }
    }

    if (chosenButtons.length === 0) return false;
    await botClickSequence(chosenButtons, { minDebounce: 50, mode, pin: true });
    return true;
  }

  async function tapSolutionGreedyFromBank(scope, solutionText, mode = "click") {
    if (!solutionText) return false;
    const { bank, buttons } = getEnabledBankButtons(scope);
    if (!bank || buttons.length === 0) return false;

    let remaining = cleanToken(solutionText);
    if (!remaining) return false;

    const usedButtons = new Set();
    const chosenOrder = [];

    // Greedy longest-prefix match against available word-bank tokens
    for (let guard = 0; guard < 30 && remaining.length > 0; guard++) {
      const candidates = buttons
        .filter((b) => !usedButtons.has(b))
        .map((b) => ({ btn: b, text: cleanToken(getTokenText(b)) }))
        .filter((x) => x.text.length > 0)
        .sort((a, b) => b.text.length - a.text.length);

      const match = candidates.find(
        (c) =>
          remaining === c.text ||
          remaining.startsWith(`${c.text} `) ||
          remaining.startsWith(`${c.text}'`) ||
          ((c.text.endsWith("'") ||
            c.text.endsWith("-") ||
            /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(c.text)) &&
            remaining.startsWith(c.text)),
      );
      if (!match) break;

      usedButtons.add(match.btn);
      chosenOrder.push(match.btn);
      remaining = remaining
        .slice(match.text.length)
        .replace(/^['’\-.,!?;:]+/, "")
        .trim();
    }

    if (chosenOrder.length === 0) return false;

    await botClickSequence(chosenOrder, { minDebounce: 50, mode, pin: true });
    return true;
  }

  // Challenge solvers
  const SPEAK_ONLY_SKIP_REGEX =
    /can.?t speak|nie mog[eę].*m[oó]wi|kann.*sprechen|no puedo hablar|ne peux pas parler|non posso parlare|n[aã]o posso falar|kan niet spreken|не могу говорить|konuşamıyorum|話せません|말할 수 없|现在无法说/i;

  const SKIP_AUDIO_OR_SPEAK_REGEX =
    /can.?t speak|can.?t listen|nie mog[eę].*m[oó]wi|nie mog[eę].*s[łl]ucha|kann.*sprechen|kann.*h[oö]ren|no puedo hablar|no puedo escuchar|ne peux pas parler|ne peux pas [eé]couter|non posso parlare|non posso ascoltare|n[aã]o posso falar|n[aã]o posso ouvir|kan niet spreken|kan niet luisteren|не могу говорить|не могу слушать|konuşamıyorum|dinleyemiyorum|話せません|聞けません|말할 수 없|들을 수 없|现在无法说|现在无法听/i;

  function findSkipControlButton() {
    const skipBtn = document.querySelector('[data-test="player-skip"]');
    if (isButtonEnabled(skipBtn)) return skipBtn;
    return (
      Array.from(document.querySelectorAll("button")).find(
        (b) =>
          isButtonEnabled(b) &&
          !b.closest("#cerolingoModMenu") &&
          SKIP_AUDIO_OR_SPEAK_REGEX.test(b.innerText || b.textContent || ""),
      ) || null
    );
  }

  async function solveSpeak(ch, scope) {
    const chType = getChallengeType(ch);
    const skipBtn = findSkipControlButton();
    if (!isButtonEnabled(skipBtn)) return false;

    const scopeDt = scope?.getAttribute?.("data-test") || "";
    const hasVisibleSpeakControl = Boolean(
      Array.from(
        scope?.querySelectorAll?.('[data-test="challenge-speak-button"]') || [],
      ).some(isVisibleElement),
    );
    const isSpeakChallenge =
      chType === "speak" ||
      chType === "listenSpeak" ||
      scopeDt.includes("challenge-speak") ||
      scopeDt.includes("challenge-listenSpeak") ||
      hasVisibleSpeakControl ||
      (!chType &&
        SPEAK_ONLY_SKIP_REGEX.test(skipBtn.innerText || skipBtn.textContent || ""));

    if (!isSpeakChallenge) return false;

    if (isFxEnabled()) {
      await spawnMicBypassFx(scope, skipBtn);
    }
    await botClick(skipBtn, { mode: "mic" });
    return true;
  }

  async function solveCharacterTrace(ch, scope) {
    const chType = getChallengeType(ch);
    const scopeDt = scope?.getAttribute?.("data-test") || "";
    const isTraceDom =
      scopeDt.includes("challenge-characterTrace") ||
      Boolean(
        Array.from(
          scope?.querySelectorAll?.('[data-test*="challenge-characterTrace"]') ||
            [],
        ).some(isVisibleElement),
      );
    if (chType !== "characterTrace" && !isTraceDom) return false;
    const skipBtn = document.querySelector('[data-test="player-skip"]');
    if (isButtonEnabled(skipBtn)) {
      await botClick(skipBtn);
      return true;
    }
    return false;
  }

  async function solveName(ch, scope) {
    if (!ch) return false;
    const chType = getChallengeType(ch);
    const input = scope.querySelector('input[data-test="challenge-text-input"]');
    const choices = getChoiceElements(scope);

    const hasBoth = Boolean(input && isVisibleElement(input) && choices.length > 0);
    if (chType !== "name" && !hasBoth) return false;

    const solution =
      ch.bestSolution ||
      (Array.isArray(ch.correctSolutions) && ch.correctSolutions[0]) ||
      ch.solutionTranslation;
    if (!solution) return false;

    let nounPart = String(solution).trim();

    if (choices.length > 0) {
      const normSol = normToken(nounPart);
      const articleChoice = choices.find((c) => {
        const text = normToken(
          c.querySelector('[data-test="challenge-judge-text"]')?.innerText ||
            c.innerText ||
            c.textContent,
        );
        if (!text) return false;
        return (
          normSol.startsWith(`${text} `) ||
          normSol.startsWith(`${text}'`) ||
          normSol === text
        );
      });

      if (articleChoice) {
        if (!isAlreadySelected(articleChoice)) {
          await botClick(articleChoice, { pin: true });
          await sleep(isFxEnabled() ? 35 : 12);
        }
        const artText = (
          articleChoice.querySelector('[data-test="challenge-judge-text"]')
            ?.innerText ||
          articleChoice.innerText ||
          ""
        ).trim();
        if (artText && nounPart.toLowerCase().startsWith(artText.toLowerCase())) {
          const rest = nounPart.slice(artText.length).trim();
          if (rest) nounPart = rest;
        }
      }
    }

    if (input && isVisibleElement(input)) {
      await typewriteReactInput(input, nounPart);
      return true;
    }

    return false;
  }

  async function solveRadioBinary(ch, scope) {
    if (!ch || typeof ch.isTrue !== "boolean") return false;
    const choices = getChoiceElements(scope);
    if (choices.length < 2) return false;

    spawnAudioListenFx(scope);

    const wantTrue = ch.isTrue;
    const byText = choices.find((c) => {
      const t = normToken(c.innerText || c.textContent || "");
      if (wantTrue) {
        return /^(true|yes|right|correct|prawda|tak|sí|si|ja|vrai)$/i.test(t);
      }
      return /^(false|no|wrong|incorrect|fałsz|nie|nein|faux)$/i.test(t);
    });
    const target = byText || choices[wantTrue ? 0 : 1];
    if (target) {
      if (!isAlreadySelected(target)) {
        await botClick(target, { mode: "listen", pin: true });
      }
      return true;
    }
    return false;
  }

  async function solveAssist(ch, scope) {
    if (!ch) return false;

    const choices = getChoiceElements(scope);
    if (choices.length === 0) return false;

    const chType = getChallengeType(ch);
    const isAudioAssist =
      chType === "listenComprehension" ||
      chType === "listenIsolation" ||
      chType === "selectPronunciation";
    const clickMode = isAudioAssist ? "listen" : "click";
    if (isAudioAssist) {
      spawnAudioListenFx(scope);
    }

    if (typeof ch.correctIndex === "number" && choices[ch.correctIndex]) {
      const target = choices[ch.correctIndex];
      if (!isAlreadySelected(target)) {
        await botClick(target, { mode: clickMode, pin: true });
      }
      return true;
    }

    if (Array.isArray(ch.choices)) {
      const markedIdx = ch.choices.findIndex(
        (c) => c?.correct === true || c?.isCorrect === true,
      );
      if (markedIdx >= 0 && choices[markedIdx]) {
        const target = choices[markedIdx];
        if (!isAlreadySelected(target)) {
          await botClick(target, { mode: clickMode, pin: true });
        }
        return true;
      }
    }

    if (Array.isArray(ch.correctIndices) && ch.correctIndices.length > 0) {
      const targets = ch.correctIndices
        .map((idx) => choices[idx])
        .filter((t) => t && !isAlreadySelected(t));
      const actedAny = ch.correctIndices.some((idx) => Boolean(choices[idx]));
      if (targets.length > 0) {
        await botClickSequence(targets, { minDebounce: 50, pin: true });
        return true;
      }
      if (actedAny) return true;
    }

    const candidateAnswers = [];
    if (typeof ch.bestSolution === "string") candidateAnswers.push(ch.bestSolution);
    if (Array.isArray(ch.correctSolutions)) {
      candidateAnswers.push(...ch.correctSolutions);
    }
    if (typeof ch.solutionTranslation === "string") {
      candidateAnswers.push(ch.solutionTranslation);
    }
    if (typeof ch.answer === "string") candidateAnswers.push(ch.answer);
    if (typeof ch.correctAnswer === "string") {
      candidateAnswers.push(ch.correctAnswer);
    }
    if (typeof ch.prompt === "string") candidateAnswers.push(ch.prompt);
    if (Array.isArray(ch.correctTokens) && ch.correctTokens.length > 0) {
      candidateAnswers.push(ch.correctTokens.join(" "));
    }
    if (Array.isArray(ch.choices) && typeof ch.correctIndex === "number") {
      const raw = ch.choices[ch.correctIndex];
      const txt =
        typeof raw === "string"
          ? raw
          : raw?.text || raw?.phrase || raw?.character || raw?.tts;
      if (txt) candidateAnswers.push(txt);
    }

    for (const ans of candidateAnswers) {
      const targetNorm = normToken(ans);
      const targetClean = cleanToken(ans);
      if (!targetNorm) continue;

      const match = choices.find((choice) => {
        const textEl =
          choice.querySelector('[data-test="challenge-judge-text"]') || choice;
        const txt = textEl.innerText || textEl.textContent || "";
        return (
          normToken(txt) === targetNorm ||
          (targetClean && cleanToken(txt) === targetClean)
        );
      });
      if (match) {
        if (!isAlreadySelected(match)) {
          await botClick(match, { pin: true });
        }
        return true;
      }
    }

    return false;
  }

  function getInlineSizerAnswer(input) {
    const parent = input?.parentElement;
    if (!parent) return null;

    const siblingDiv = parent.querySelector("div");
    if (!siblingDiv) return null;

    // Ignore virtual keyboard / accent bars
    if (
      siblingDiv.querySelector("button") ||
      siblingDiv.hasAttribute("lang") ||
      /[↑↓]/.test(siblingDiv.textContent || "")
    ) {
      return null;
    }

    const raw = (siblingDiv.textContent || "").trim();
    if (!raw) return null;

    const isUnderscoreSizer = /^_.+_$/s.test(raw);
    const isInsideLabel = Boolean(parent.closest("label"));
    if (!isUnderscoreSizer && !isInsideLabel) return null;

    const cleaned = raw.replace(/^_+/, "").replace(/_+$/, "").trim();
    return cleaned || null;
  }

  async function solveCompleteReverseTranslation(ch, scope) {
    const blankGroups = extractBlankInputGroups(ch);

    const editables = Array.from(
      scope.querySelectorAll('[contenteditable="true"]'),
    ).filter(isVisibleEditable);
    if (editables.length > 0 && blankGroups.length > 0) {
      let filledEditable = false;
      for (let idx = 0; idx < editables.length; idx++) {
        const text =
          editables.length === 1 ? blankGroups.join(" ") : blankGroups[idx];
        if (!text) continue;
        await typewriteContentEditable(editables[idx], text);
        filledEditable = true;
      }
      if (filledEditable) return true;
    }

    const inputs = Array.from(
      scope.querySelectorAll('input[data-test="challenge-text-input"]'),
    ).filter(isVisibleElement);
    if (inputs.length === 0) return false;

    let filled = false;

    if (blankGroups.length > 0) {
      for (let idx = 0; idx < inputs.length; idx++) {
        const text =
          inputs.length === 1 && blankGroups.length > 1
            ? blankGroups.join(" ")
            : blankGroups[idx];
        if (text) {
          await typewriteReactInput(inputs[idx], text);
          filled = true;
        }
      }
    }

    if (!filled && ch) {
      const chType = getChallengeType(ch);
      const solution =
        ch.bestSolution ||
        (Array.isArray(ch.correctSolutions) && ch.correctSolutions[0]) ||
        ch.solutionTranslation ||
        (Array.isArray(ch.correctTokens) && ch.correctTokens.join(" ")) ||
        (chType === "listenComplete" && ch.prompt) ||
        ch.answer ||
        ch.correctAnswer;

      if (solution) {
        await typewriteReactInput(inputs[0], solution);
        filled = true;
      }
    }

    if (!filled) {
      for (const input of inputs) {
        const answer = getInlineSizerAnswer(input);
        if (answer) {
          await typewriteReactInput(input, answer);
          filled = true;
        }
      }
    }

    return filled;
  }

  async function solveListen(ch, scope) {
    const chType = getChallengeType(ch);
    if (
      !ch ||
      (chType !== "listen" &&
        chType !== "listenTap" &&
        chType !== "listenComplete" &&
        chType !== "listenIsolation")
    ) {
      return false;
    }

    spawnAudioListenFx(scope);

    const textarea = scope.querySelector(
      'textarea[data-test="challenge-translate-input"], input[data-test="challenge-text-input"]',
    );
    if (textarea && isVisibleElement(textarea)) {
      const blankGroups = extractBlankInputGroups(ch);
      const solution =
        (blankGroups.length > 0 ? blankGroups.join(" ").trim() : null) ||
        ch.prompt ||
        ch.bestSolution ||
        (Array.isArray(ch.correctSolutions) && ch.correctSolutions[0]) ||
        (Array.isArray(ch.correctTokens) && ch.correctTokens.join(" "));

      if (solution) {
        await typewriteReactInput(textarea, solution);
        return true;
      }
    }

    if (Array.isArray(ch.correctTokens) && ch.correctTokens.length > 0) {
      if (await tapWordSequence(scope, ch.correctTokens, 36, "listen")) {
        return true;
      }
    }

    const fallbackSol =
      ch.prompt ||
      ch.bestSolution ||
      (Array.isArray(ch.correctSolutions) && ch.correctSolutions[0]);
    if (fallbackSol && scope.querySelector('[data-test="word-bank"]')) {
      return await tapSolutionGreedyFromBank(scope, fallbackSol, "listen");
    }

    return false;
  }

  const TAP_COMPLETE_TYPES = new Set([
    "patternTapComplete",
    "tapCloze",
    "tapClozeTable",
    "tapComplete",
    "tapCompleteTable",
    "orderTapComplete",
    "syllableTap",
    "syllableListenTap",
    "tapDescribe",
    "readTap",
  ]);

  async function solvePatternTapComplete(ch, scope) {
    if (!ch) return false;
    const chType = getChallengeType(ch);
    const blankTokens = extractBlankTokens(ch);

    if (!TAP_COMPLETE_TYPES.has(chType) && blankTokens.length === 0) {
      return false;
    }

    const { buttons: btns } = getEnabledBankButtons(scope);
    if (btns.length === 0) return false;

    if (typeof ch.correctIndex === "number") {
      if (Array.isArray(ch.choices) && ch.choices[ch.correctIndex]) {
        if (await tapWordSequence(scope, [ch.choices[ch.correctIndex]], 38)) {
          return true;
        }
      }
      if (btns[ch.correctIndex]) {
        await botClick(btns[ch.correctIndex], { pin: true });
        return true;
      }
    }

    if (Array.isArray(ch.correctIndices) && ch.correctIndices.length > 0) {
      // If ch.choices exists, match by text first in case buttons are shuffled
      if (Array.isArray(ch.choices)) {
        const indexedTokens = ch.correctIndices
          .map((idx) => ch.choices[idx])
          .filter(Boolean);
        if (indexedTokens.length > 0) {
          if (await tapWordSequence(scope, indexedTokens, 38)) {
            return true;
          }
        }
      }
      const selectedBtns = ch.correctIndices
        .map((idx) => btns[idx])
        .filter(Boolean);
      if (selectedBtns.length > 0) {
        await botClickSequence(selectedBtns, { minDebounce: 50, pin: true });
        return true;
      }
      return false;
    }

    const tokens =
      (Array.isArray(ch.correctTokens) && ch.correctTokens.length > 0
        ? ch.correctTokens
        : null) ||
      (blankTokens.length > 0 ? blankTokens : null) ||
      (Array.isArray(ch.correctSolutions) && ch.correctSolutions.length > 0
        ? ch.correctSolutions
        : null) ||
      (ch.bestSolution ? [ch.bestSolution] : null) ||
      (Array.isArray(ch.choices) && typeof ch.correctIndex === "number"
        ? [ch.choices[ch.correctIndex]]
        : null);

    if (tokens) {
      return await tapWordSequence(scope, tokens, 38);
    }

    return false;
  }

  async function solveTranslate(ch, scope) {
    if (!ch) return false;

    const bank = scope.querySelector('[data-test="word-bank"]');
    if (bank) {
      let tappedFromTokens = false;
      if (Array.isArray(ch.correctTokens) && ch.correctTokens.length > 0) {
        tappedFromTokens = await tapWordSequence(scope, ch.correctTokens, 36);
        if (
          tappedFromTokens &&
          isButtonEnabled(document.querySelector('[data-test="player-next"]'))
        ) {
          return true;
        }
      }
      const fallbackSolutions = [
        ch.bestSolution,
        ...(Array.isArray(ch.correctSolutions) ? ch.correctSolutions : []),
        ch.solutionTranslation,
      ].filter((s) => typeof s === "string" && s.trim().length > 0);
      for (const fallbackSol of fallbackSolutions) {
        if (await tapSolutionGreedyFromBank(scope, fallbackSol)) {
          return true;
        }
      }
      if (tappedFromTokens) return true;
    }

    const solution =
      ch.bestSolution ||
      (Array.isArray(ch.correctSolutions) && ch.correctSolutions[0]) ||
      ch.solutionTranslation ||
      (Array.isArray(ch.correctTokens) && ch.correctTokens.join(" "));

    if (solution) {
      const input = scope.querySelector(
        'textarea[data-test="challenge-translate-input"], input[data-test="challenge-text-input"]',
      );
      if (input && isVisibleElement(input)) {
        await typewriteReactInput(input, solution);
        return true;
      }
    }

    return false;
  }

  async function solveGenericInput(ch, scope) {
    if (!ch) return false;
    const chType = getChallengeType(ch);
    const solution =
      ch.answer ??
      ch.correctAnswer ??
      ch.bestSolution ??
      (Array.isArray(ch.correctSolutions) && ch.correctSolutions[0]) ??
      ch.solutionTranslation ??
      ch.sampleResponse ??
      ch.exampleResponse ??
      ch.prompt;

    const input = scope.querySelector(
      'textarea:not(:disabled), input[type="text"]:not(:disabled), input[type="number"]:not(:disabled), input:not([type]):not(:disabled)',
    );
    if (input && isVisibleElement(input) && !input.closest("#cerolingoModMenu")) {
      if (solution != null && solution !== "") {
        await typewriteReactInput(input, String(solution));
        return true;
      }
      if (chType === "freeResponse") {
        const skipBtn = document.querySelector('[data-test="player-skip"]');
        if (isButtonEnabled(skipBtn)) {
          await botClick(skipBtn);
          return true;
        }
      }
    }
    return false;
  }

  async function solveListenMatch(ch, scope) {
    if (scope.querySelector('[data-test="word-bank"]')) return false;

    const now = Date.now();
    const allButtons = Array.from(
      scope.querySelectorAll(
        'button[data-test*="-challenge-tap-token"]:not([disabled]):not([aria-disabled="true"])',
      ),
    ).filter(
      (b) =>
        isVisibleElement(b) &&
        now - Number(b._cerolingoMatchedAt || 0) >= 900,
    );
    if (allButtons.length < 2) return false;

    const groups = new Map();
    for (const btn of allButtons) {
      const dt = btn.getAttribute("data-test");
      if (!groups.has(dt)) groups.set(dt, []);
      groups.get(dt).push(btn);
    }

    const pairs = [];
    let showedListenFx = false;
    for (const pairBtns of groups.values()) {
      if (
        pairBtns.length === 2 &&
        isButtonEnabled(pairBtns[0]) &&
        isButtonEnabled(pairBtns[1])
      ) {
        if (!showedListenFx) {
          showedListenFx = true;
          spawnAudioListenFx(scope);
        }
        pairBtns[0]._cerolingoMatchedAt = now;
        pairBtns[1]._cerolingoMatchedAt = now;
        pairs.push([pairBtns[0], pairBtns[1]]);
      }
    }

    if (pairs.length === 0) return false;
    return (await botClickMatchPairs(pairs)) > 0;
  }

  async function solveMatch(ch, scope) {
    if (scope.querySelector('[data-test="word-bank"]')) return false;
    if (!ch || !Array.isArray(ch.pairs)) return false;

    const matchedInPass = new Set();
    const pairQueue = [];
    const now = Date.now();

    for (const pair of ch.pairs) {
      const leftWords = [
        pair.learningToken,
        pair.learningWord,
        pair.character,
        pair.phrase,
        pair.token,
        pair.a,
        pair.source,
        pair.prompt,
      ].filter(Boolean);
      const rightWords = [
        pair.fromToken,
        pair.fromWord,
        pair.translation,
        pair.transliteration,
        pair.toToken,
        pair.b,
        pair.target,
        pair.answer,
      ].filter(Boolean);
      const allWords = [...leftWords, ...rightWords];

      if (allWords.length < 2) continue;

      const available = Array.from(
        scope.querySelectorAll(
          'button[data-test*="-challenge-tap-token"]:not([disabled]):not([aria-disabled="true"])',
        ),
      ).filter(
        (b) =>
          isVisibleElement(b) &&
          !matchedInPass.has(b) &&
          now - Number(b._cerolingoMatchedAt || 0) >= 900,
      );

      const findBtn = (wordList, exclude) => {
        for (const w of wordList) {
          const found = available.find(
            (b) => b !== exclude && buttonMatchesToken(b, w),
          );
          if (found) return found;
        }
        return null;
      };

      // Match left-to-right pairs first
      let btn1 = findBtn(leftWords, null);
      let btn2 = btn1 ? findBtn(rightWords, btn1) : null;

      if (!btn1 || !btn2) {
        btn1 = null;
        btn2 = null;
        for (const word of allWords) {
          if (!btn1) btn1 = findBtn([word], null);
          else if (!btn2) btn2 = findBtn([word], btn1);
          if (btn1 && btn2) break;
        }
      }

      if (btn1 && btn2) {
        btn1._cerolingoMatchedAt = now;
        btn2._cerolingoMatchedAt = now;
        matchedInPass.add(btn1);
        matchedInPass.add(btn2);
        pairQueue.push([btn1, btn2]);
      }
    }

    if (pairQueue.length === 0) return false;
    return (await botClickMatchPairs(pairQueue)) > 0;
  }

  // Main loop
  function isStoryLessonPage(href) {
    if (href.includes("/story") || href.includes("/stories")) return true;
    return Boolean(
      document.querySelector(
        '[data-test="stories-element"], button[data-test="story-start"], button[data-test="stories-player-continue"], button[data-test="stories-player-done"], button[data-test="stories-choice"], img[src*="stories-cdn.duolingo.com"]',
      ),
    );
  }

  function isActiveLessonRoute(href) {
    let pathname = "";
    try {
      pathname = new URL(href).pathname;
    } catch {
      pathname = href;
    }
    if (
      pathname.includes("/lesson") ||
      pathname === "/practice" ||
      pathname.startsWith("/practice/") ||
      pathname.includes("/mistakes-review") ||
      pathname.includes("/skill/") ||
      pathname.includes("/alphabets")
    ) {
      return true;
    }
    if (
      pathname.startsWith("/practice-hub/") ||
      pathname.includes("/placement") ||
      pathname.includes("/checkpoint") ||
      pathname.includes("/test") ||
      pathname.includes("/review")
    ) {
      return Boolean(
        document.querySelector(
          '[data-test^="challenge "], [data-test="challenge"], [data-test="player-next"], [data-test="player-skip"]',
        ),
      );
    }
    return false;
  }

  function getChallengeSignature(activeEl) {
    const scope = activeEl || document;
    const dt = activeEl?.getAttribute("data-test") || "";
    const header = scope.querySelector(
      '[data-test="challenge-header"], h1, h2',
    );
    const headerTxt = normToken(header?.innerText || header?.textContent || "").slice(
      0,
      80,
    );
    const choicesCount = getChoiceElements(scope).length;
    const bankCount = getEnabledBankButtons(scope).buttons.length;
    const inputsCount = scope.querySelectorAll(
      'input:not(:disabled), textarea:not(:disabled), [contenteditable="true"]',
    ).length;
    const nextBtn = document.querySelector('[data-test="player-next"]');
    const nextState = nextBtn
      ? `${isButtonEnabled(nextBtn) ? "1" : "0"}:${normToken(
          nextBtn.innerText || nextBtn.textContent || "",
        ).slice(0, 20)}`
      : "none";
    const blame = hasBlameBannerVisible() ? "blame" : "clean";
    return `${window.location.pathname}|${dt}|${headerTxt}|c${choicesCount}b${bankCount}i${inputsCount}|${nextState}|${blame}`;
  }

  function resetStuckButtonCooldowns(scope) {
    scope.querySelectorAll("button, [role='radio'], [role='checkbox']").forEach((b) => {
      delete b._cerolingoMatchedAt;
      delete b._cerolingoLastClickAt;
    });
  }

  async function runStallRecovery(activeEl, ch, scope, elapsedMs, level) {
    lastRecoveryAt = Date.now();
    cLog("recovery", `Stall level ${level} after ${elapsedMs}ms`);

    if (level >= 1) {
      resetStuckButtonCooldowns(scope);

      const toggleKb = document.querySelector('[data-test="player-toggle-keyboard"]');
      const hasTextSol = Boolean(
        ch?.bestSolution ||
          (Array.isArray(ch?.correctSolutions) && ch.correctSolutions[0]) ||
          ch?.solutionTranslation ||
          ch?.prompt ||
          ch?.answer ||
          ch?.correctAnswer,
      );
      if (isButtonEnabled(toggleKb) && hasTextSol) {
        await botClick(toggleKb, { minDebounce: 120 });
        return true;
      }

      const localizedSkip = findSkipControlButton();
      if (
        isButtonEnabled(localizedSkip) &&
        SKIP_AUDIO_OR_SPEAK_REGEX.test(
          localizedSkip.innerText || localizedSkip.textContent || "",
        )
      ) {
        await botClick(localizedSkip, { mode: "mic" });
        return true;
      }
    }

    if (level >= 2) {
      const skipBtn = findSkipControlButton();
      if (isButtonEnabled(skipBtn)) {
        await botClick(skipBtn);
        return true;
      }
      if (await clickNext(false, { minDebounce: 80, mode: "confirm" })) {
        return true;
      }
    }

    if (level >= 3) {
      const emptyEditable = Array.from(
        scope.querySelectorAll('[contenteditable="true"]'),
      ).find((el) => isVisibleEditable(el) && !normToken(el.textContent));
      if (emptyEditable) {
        const text =
          ch?.bestSolution ||
          ch?.correctSolutions?.[0] ||
          ch?.prompt ||
          "ok";
        await typewriteContentEditable(emptyEditable, text);
        await clickCheckAndContinue();
        return true;
      }

      const emptyInput = Array.from(
        scope.querySelectorAll(
          'textarea:not(:disabled), input[type="text"]:not(:disabled), input:not([type]):not(:disabled)',
        ),
      ).find(
        (el) =>
          isVisibleElement(el) &&
          !el.closest("#cerolingoModMenu") &&
          !normToken(el.value),
      );
      if (emptyInput) {
        const text =
          ch?.bestSolution ||
          ch?.correctSolutions?.[0] ||
          ch?.solutionTranslation ||
          ch?.prompt ||
          "ok";
        await typewriteReactInput(emptyInput, text);
        await clickCheckAndContinue();
        return true;
      }

      const choices = getChoiceElements(scope);
      if (choices.length > 0) {
        const pick = choices[stallCount % choices.length];
        if (pick && !isAlreadySelected(pick)) {
          await botClick(pick, { pin: true });
        }
        await clickCheckAndContinue();
        return true;
      }

      const { bank, buttons } = getEnabledBankButtons(scope);
      if (buttons.length > 0) {
        if (bank) {
          for (let i = 0; i < Math.min(3, buttons.length); i++) {
            const nextBtn = document.querySelector('[data-test="player-next"]');
            if (isButtonEnabled(nextBtn)) break;
            if (isButtonEnabled(buttons[i])) {
              await botClick(buttons[i], { minDebounce: 60, pin: true });
              await sleep(24);
            }
          }
          await clickCheckAndContinue();
          return true;
        }
        if (buttons.length >= 2) {
          const b1 = buttons[0];
          const b2 = buttons[buttons.length - 1];
          const r1 = await botClick(b1, {
            minDebounce: 60,
            mode: "match",
            returnPin: true,
          });
          await sleep(30);
          if (r1?.clicked && isButtonEnabled(b2)) {
            spawnMatchLink(b1, b2);
            await botClick(b2, { minDebounce: 60, mode: "match" });
          }
          r1?.pin?.release?.();
          return true;
        }
      }

      const anyNext = findNextButton(false);
      if (isButtonEnabled(anyNext)) {
        await botClick(anyNext, { mode: "confirm" });
        return true;
      }
    }

    return false;
  }

  async function solveStreakGoal() {
    const goalOption = document.querySelector('[data-test="streak-goal-option"]');
    if (!goalOption || !isVisibleElement(goalOption)) return false;
    await botClick(goalOption, { pin: true });
    await clickCheckAndContinue();
    return true;
  }

  async function handleChallengeStep() {
    if (localStorage.getItem("autoSolver") === "false") {
      hideBotVisuals();
      return;
    }

    const href = window.location.href;
    if (isSolvingChallenge) {
      if (solvingStartedAt && Date.now() - solvingStartedAt > MAX_SOLVE_LOCK_MS) {
        cLog("recovery", "Resetting hung solver lock");
        isSolvingChallenge = false;
        solvingStartedAt = 0;
      } else {
        return;
      }
    }

    if (!isActiveLessonRoute(href)) {
      if (!isStoryLessonPage(href)) {
        hideBotVisuals();
      }
      lastSignature = "";
      stallCount = 0;
      stallSince = 0;
      return;
    }

    if (isStoryLessonPage(href)) {
      return;
    }

    const activeEl = getActiveChallengeEl();
    const loadingEl = document.querySelector('[data-test="loading-screen"]');
    if (!activeEl && loadingEl && isVisibleElement(loadingEl)) {
      return;
    }
    if (activeEl && isChallengeTransitioning(activeEl)) {
      return;
    }

    const sig = getChallengeSignature(activeEl);
    const now = Date.now();
    if (sig !== lastSignature) {
      lastSignature = sig;
      stallSince = now;
      stallCount = 0;
    } else {
      stallCount++;
    }

    // Advance if feedback banner is already visible
    if (hasBlameBannerVisible()) {
      isSolvingChallenge = true;
      solvingStartedAt = now;
      try {
        await withTimeout(
          clickNext(false, { minDebounce: 70, clearSelection: true }),
          5000,
          false,
        );
      } finally {
        isSolvingChallenge = false;
        solvingStartedAt = 0;
      }
      return;
    }

    if (findNextButton(Boolean(activeEl))) {
      isSolvingChallenge = true;
      solvingStartedAt = now;
      try {
        await withTimeout(
          clickNext(Boolean(activeEl), { minDebounce: 85 }),
          5000,
          false,
        );
      } finally {
        isSolvingChallenge = false;
        solvingStartedAt = 0;
      }
      return;
    }

    isSolvingChallenge = true;
    solvingStartedAt = now;
    try {
      if (!activeEl && (await solveStreakGoal())) {
        return;
      }

      const scope = activeEl || document;
      const ch = getChallenge(activeEl);
      const solved = await withTimeout(
        (async () => {
          let ok = false;
          if (await solveSpeak(ch, scope)) {
            ok = true;
          } else if (await solveCharacterTrace(ch, scope)) {
            ok = true;
          } else if (await solveMatch(ch, scope)) {
            ok = true;
          } else if (await solveListenMatch(ch, scope)) {
            ok = true;
          } else if (await solveName(ch, scope)) {
            ok = true;
          } else if (await solveRadioBinary(ch, scope)) {
            ok = true;
          } else if (await solveAssist(ch, scope)) {
            ok = true;
          } else if (await solveListen(ch, scope)) {
            ok = true;
          } else if (await solveCompleteReverseTranslation(ch, scope)) {
            ok = true;
          } else if (await solvePatternTapComplete(ch, scope)) {
            ok = true;
          } else if (await solveTranslate(ch, scope)) {
            ok = true;
          } else if (await solveGenericInput(ch, scope)) {
            ok = true;
          }

          if (ok) {
            await clickCheckAndContinue();
          }
          return ok;
        })(),
        8500,
        false,
      );

      const elapsed = Date.now() - stallSince;
      if (Date.now() - lastRecoveryAt >= 650) {
        if (elapsed >= 4200 && stallCount >= 6) {
          await withTimeout(
            runStallRecovery(activeEl, ch, scope, elapsed, 3),
            4000,
            false,
          );
        } else if (!solved && elapsed >= 2600 && stallCount >= 4) {
          await withTimeout(
            runStallRecovery(activeEl, ch, scope, elapsed, 2),
            4000,
            false,
          );
        } else if (!solved && elapsed >= 1200 && stallCount >= 2) {
          await withTimeout(
            runStallRecovery(activeEl, ch, scope, elapsed, 1),
            4000,
            false,
          );
        }
      }
    } finally {
      isSolvingChallenge = false;
      solvingStartedAt = 0;
    }
  }

  setInterval(handleChallengeStep, 75);
})();
