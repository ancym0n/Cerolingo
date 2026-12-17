loadedLog("solver");

let storySolverInterval = null;
let isStoryStepRunning = false;
let storyStepStartedAt = 0;
const MAX_STORY_LOCK_MS = 10000;

function storyWithTimeout(promise, ms, fallback = false) {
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
const storySleep = (ms) => new Promise((r) => setTimeout(r, ms));
const storyJitter = (base, spread = 14) =>
  Math.max(10, Math.round(base + (Math.random() - 0.5) * spread));
const isStoryFxEnabled = () =>
  getFx()?.isEnabled?.() ?? localStorage.getItem("botHighlight") !== "false";

function hideStoryVisuals() {
  getFx()?.hideVisuals?.();
}

function storySpawnMatchLink(el1, el2) {
  getFx()?.spawnMatchLink?.(el1, el2);
}

async function storyClick(el, opts = {}) {
  const fx = getFx();
  if (fx?.click) {
    return await fx.click(el, opts);
  }
  if (
    !el ||
    !el.isConnected ||
    el.disabled ||
    el.getAttribute?.("aria-disabled") === "true"
  ) {
    return opts.returnPin ? { clicked: false, pin: null } : false;
  }
  el.click();
  return opts.returnPin ? { clicked: true, pin: null } : true;
}

async function storyClickSequence(elements, opts = {}) {
  const fx = getFx();
  if (fx?.clickSequence) {
    return await fx.clickSequence(elements, opts);
  }
  let count = 0;
  for (const el of elements || []) {
    const clicked = await storyClick(el, opts);
    if (clicked) count++;
    await storySleep(12);
  }
  return count;
}

async function storyClickMatchPairs(pairs, opts = {}) {
  const fx = getFx();
  if (fx?.clickMatchPairs) {
    return await fx.clickMatchPairs(pairs, opts);
  }
  let matched = 0;
  for (const [btn1, btn2] of pairs || []) {
    const first = await storyClick(btn1, { minDebounce: 60, mode: "match", returnPin: true });
    await storySleep(16);
    if (first?.clicked && isElementActiveInStory(btn2)) {
      storySpawnMatchLink(btn1, btn2);
      if (await storyClick(btn2, { minDebounce: 60, mode: "match" })) {
        matched++;
      }
    }
    first?.pin?.release?.();
    await storySleep(18);
  }
  return matched;
}

async function storyTypewriteInput(el, value) {
  const fx = getFx();
  if (fx?.typewriteInput) {
    return await fx.typewriteInput(el, value);
  }
  if (!el || !value) return;
  const str = String(value);
  if (normText(el.value) === normText(str)) return;
  el.focus();
  const proto =
    el instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, str);
  else el.value = str;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function stopStorySolver() {
  if (storySolverInterval) {
    clearInterval(storySolverInterval);
    storySolverInterval = null;
  }
  isStoryStepRunning = false;
  storyStepStartedAt = 0;
  hideStoryVisuals();
}

// Text normalization & token lookup
function normText(str) {
  return typeof str === "string"
    ? str.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim()
    : "";
}

function cleanStoryToken(str) {
  return normText(str)
    .toLowerCase()
    .replace(/…/g, "...")
    .replace(/[’‘‚`´]/g, "'")
    .replace(/[“”„«»]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+([?.!,;:])/g, "$1")
    .replace(/^[?.!,;:"'¡¿…\s-]+|[?.!,;:"'¡¿…\s-]+$/g, "")
    .trim();
}

function isStoryTokenEqual(a, b) {
  const na = normText(a);
  const nb = normText(b);
  if (!na || !nb) return false;
  if (na === nb || na.toLowerCase() === nb.toLowerCase()) return true;
  const ca = cleanStoryToken(na);
  const cb = cleanStoryToken(nb);
  return Boolean(ca && cb && ca === cb);
}

function getStoryChoiceCandidates(btn) {
  if (!btn) return [];
  const rawBtn = btn.innerText || btn.textContent || "";
  const btnText = normText(rawBtn);
  const strippedText = normText(rawBtn.replace(/^\s*\d+[\s.\r\n)-]+/, ""));

  const candidates = [];
  if (btnText) candidates.push(btnText);
  if (strippedText) candidates.push(strippedText);

  // Read sibling/parent label only for unlabeled radio/checkbox controls
  const hasOwnLabel = Boolean(strippedText || (btnText && !/^\d+$/.test(btnText)));
  if (!hasOwnLabel) {
    const nextEl = btn.nextElementSibling;
    if (
      nextEl &&
      nextEl.tagName !== "BUTTON" &&
      nextEl.getAttribute?.("data-test") !== "stories-choice" &&
      !nextEl.querySelector?.('button[data-test="stories-choice"]')
    ) {
      const siblingText = normText(nextEl.innerText || nextEl.textContent);
      if (siblingText) candidates.push(siblingText);
    }

    const parent = btn.parentElement;
    if (
      parent &&
      parent.querySelectorAll('button[data-test="stories-choice"]').length === 1
    ) {
      const parentRaw = parent.innerText || parent.textContent || "";
      const parentText = normText(parentRaw);
      const parentStripped = normText(
        parentRaw.replace(/^\s*\d+[\s.\r\n)-]+/, ""),
      );
      if (parentText) candidates.push(parentText);
      if (parentStripped) candidates.push(parentStripped);
    }
  }

  return Array.from(new Set(candidates.filter(Boolean)));
}

function getStoryTokenCandidates(btn) {
  if (!btn) return [];
  const candidates = new Set();
  const add = (val) => {
    const n = normText(val);
    if (n) candidates.add(n);
  };

  const label = btn.querySelector('[data-test="challenge-tap-token-text"]');
  if (label) {
    add(label.textContent);
    add(label.innerText);
  }

  const rawInner = btn.innerText || "";
  const rawText = btn.textContent || "";
  add(rawInner);
  add(rawText);
  add(rawInner.replace(/^\s*\d+[\s.\r\n)-]+/, ""));
  add(rawText.replace(/^\s*\d+[\s.\r\n)-]+/, ""));

  // Strip hotkey digits only when text remains
  const strippedInner = normText(rawInner.replace(/[\d\r\n]/g, ""));
  if (strippedInner) add(strippedInner);
  const strippedText = normText(rawText.replace(/[\d\r\n]/g, ""));
  if (strippedText) add(strippedText);

  const dt = btn.getAttribute?.("data-test") || "";
  // "my house" can be encoded as "house-challenge-tap-token my".
  const dtMatch = dt.match(/^(.*?)-challenge-tap-token(?:\s+(.*))?$/);
  if (dtMatch) {
    add(dtMatch[1]);
    if (dtMatch[2]) add(`${dtMatch[2]} ${dtMatch[1]}`);
  }

  return Array.from(candidates);
}

function doesButtonMatchStoryAnswer(btn, ans) {
  if (!btn || !ans) return false;
  return getStoryTokenCandidates(btn).some((cand) =>
    isStoryTokenEqual(cand, ans),
  );
}

function getTapTokenElements(root = document) {
  const raw = Array.from(
    root.querySelectorAll('[data-test*="challenge-tap-token"]'),
  );
  const result = [];
  const seen = new Set();

  for (const el of raw) {
    let target = el;
    if (el.getAttribute("data-test") === "challenge-tap-token-text") {
      target =
        el.closest(
          'button, [role="button"], [data-test*="challenge-tap-token"]:not([data-test="challenge-tap-token-text"])',
        ) || el.parentElement;
    } else if (el.tagName !== "BUTTON") {
      target = el.querySelector("button") || el.closest("button") || el;
    }
    if (target && !seen.has(target)) {
      seen.add(target);
      result.push(target);
    }
  }
  return result;
}

function isElementActiveInStory(el) {
  if (
    !el ||
    !el.isConnected ||
    el.disabled ||
    el.getAttribute("aria-disabled") === "true" ||
    el.closest("[inert]")
  ) {
    return false;
  }
  let curr = el;
  while (curr && curr !== document.body) {
    const style = window.getComputedStyle(curr);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      parseFloat(style.opacity) === 0 ||
      style.pointerEvents === "none"
    ) {
      return false;
    }
    curr = curr.parentElement;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

// Story data & answer extraction
function readCachedStoryData() {
  const cached = document.documentElement?.getAttribute(
    "data-cerolingo-story-json",
  );
  if (!cached) return null;
  try {
    const parsed = JSON.parse(cached);
    if (parsed && Array.isArray(parsed.elements)) {
      return parsed;
    }
  } catch {}
  return null;
}

async function fetchStoryData(url) {
  for (let i = 0; i < 15; i++) {
    const cached = readCachedStoryData();
    if (cached) return cached;
    await storySleep(80);
  }

  const cookies = document.cookie;
  const jwtToken = cookies.match(/jwt_token=([^;]*)/)?.[1];
  const headers = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (jwtToken) {
    headers.Authorization = `Bearer ${jwtToken}`;
  }

  const response = await fetch(url, {
    method: "GET",
    credentials: "include",
    headers,
  });

  if (!response.ok) {
    throw new Error(`HTTP error! Status: ${response.status}`);
  }

  return response.json();
}

const CLOZE_STORY_TYPES = new Set([
  "GAP_FILL",
  "TAP_COMPLETE",
  "FILL_IN_THE_BLANK",
  "SELECT_WORDS",
  "CLOZE",
  "MULTIPLE_GAP_FILL",
]);

function extractOptionText(raw) {
  if (typeof raw === "string") return normText(raw);
  return normText(raw?.text ?? raw?.phrase ?? raw?.content?.text ?? "");
}

function extractClozeAnswers(element) {
  const results = [];
  const push = (val) => {
    const txt = extractOptionText(val);
    if (txt) results.push(txt);
  };

  if (Array.isArray(element.displayTokens)) {
    for (const t of element.displayTokens) {
      if (t && (t.isBlank || typeof t.damageStart === "number")) {
        push(t);
      }
    }
  }
  if (Array.isArray(element.correctTokens)) {
    element.correctTokens.forEach(push);
  }
  if (Array.isArray(element.hiddenTokens)) {
    element.hiddenTokens.forEach(push);
  }
  if (Array.isArray(element.blanks)) {
    element.blanks.forEach(push);
  }
  if (Array.isArray(element.transcriptParts)) {
    for (const part of element.transcriptParts) {
      if (part && (part.isBlank || part.selectable)) {
        push(part);
      }
    }
  }

  const list = Array.isArray(element.choices)
    ? element.choices
    : Array.isArray(element.answers)
      ? element.answers
      : [];
  if (Array.isArray(element.correctIndices)) {
    element.correctIndices.forEach((i) => push(list[i]));
  } else {
    const idx =
      typeof element.correctAnswerIndex === "number"
        ? element.correctAnswerIndex
        : element.correctIndex;
    if (typeof idx === "number" && list[idx] !== undefined) {
      push(list[idx]);
    }
  }

  return Array.from(new Set(results));
}

function isHiddenInlineBlank(el, wordBank) {
  if (!el || !el.isConnected || el.childElementCount > 0) return false;
  if (wordBank && (el.closest('[data-test="word-bank"]') || el.contains(wordBank))) {
    return false;
  }
  const txt = normText(el.innerText || el.textContent || "");
  if (!txt || txt.length > 64) return false;

  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") {
    return false;
  }
  const color = style.color || "";
  const isTransparentText =
    color === "transparent" ||
    /^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*0(?:\.0+)?\s*\)$/i.test(color) ||
    parseFloat(style.opacity) === 0;
  if (!isTransparentText) return false;

  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;

  let curr = el.parentElement;
  while (curr && curr !== document.body) {
    const ps = window.getComputedStyle(curr);
    if (
      ps.display === "none" ||
      ps.visibility === "hidden" ||
      parseFloat(ps.opacity) === 0
    ) {
      return false;
    }
    curr = curr.parentElement;
  }
  return true;
}

function getInlineBlankTargetWords(wordBank) {
  if (!wordBank) return [];
  const scope =
    wordBank.closest('[data-test="stories-element"]') ||
    wordBank.parentElement?.parentElement ||
    document;
  const words = [];
  const candidates = scope.querySelectorAll("span, div, p");
  for (const el of candidates) {
    if (isHiddenInlineBlank(el, wordBank)) {
      words.push(normText(el.innerText || el.textContent || ""));
    }
  }
  return words.filter(Boolean);
}

function buildChoiceQuestions(questionList) {
  const questions = [];
  for (const element of questionList) {
    if (
      !element ||
      (element.type !== "MULTIPLE_CHOICE" &&
        element.type !== "SELECT_PHRASE" &&
        !CLOZE_STORY_TYPES.has(element.type))
    ) {
      continue;
    }

    const list = Array.isArray(element.answers)
      ? element.answers
      : Array.isArray(element.choices)
        ? element.choices
        : [];
    const options = list.map(extractOptionText).filter(Boolean);
    const correct = [];

    if (Array.isArray(element.correctIndices) && element.correctIndices.length > 0) {
      for (const i of element.correctIndices) {
        const text = extractOptionText(list[i]);
        if (text) correct.push(text);
      }
    } else {
      const idx =
        typeof element.correctAnswerIndex === "number"
          ? element.correctAnswerIndex
          : element.correctIndex;
      if (typeof idx === "number" && list[idx] !== undefined) {
        const text = extractOptionText(list[idx]);
        if (text) correct.push(text);
      }
    }

    const prompt = normText(
      element.question?.text ??
        element.prompt?.text ??
        element.line?.content?.text ??
        "",
    );

    if (correct.length > 0) {
      questions.push({
        type: element.type,
        options,
        correct,
        prompt,
      });
    }
  }
  return questions;
}

function extractFreeformFallback(elements) {
  for (const el of elements) {
    if (!el) continue;
    if (el.type === "FREEFORM_WRITING_EXAMPLE_RESPONSE") {
      const txt = normText(
        el.text ?? el.exampleResponse ?? el.content?.text ?? el.line?.content?.text,
      );
      if (txt) return txt;
    }
    if (el.type === "FREEFORM_WRITING" || el.type === "TYPE_TEXT") {
      const txt = normText(el.exampleResponse ?? el.sampleAnswer ?? el.answer);
      if (txt) return txt;
    }
  }
  // Fallback to dialogue lines from the story
  const lines = elements
    .filter((el) => el?.type === "LINE")
    .map((el) => normText(el.line?.content?.text ?? el.content?.text))
    .filter((t) => t.length >= 6);
  if (lines.length > 0) {
    return lines.slice(0, 2).join(" ");
  }
  return "This story was interesting.";
}

function buildAnswerSets(data) {
  const elements = Array.isArray(data?.elements) ? data.elements : [];
  const questionList = elements.filter(
    (item) =>
      item &&
      item.type !== "LINE" &&
      item.type !== "CHALLENGE_PROMPT" &&
      item.type !== "HEADER",
  );

  const collectClozeFromList = (list) => {
    const out = [];
    for (const q of list) {
      if (q && CLOZE_STORY_TYPES.has(q.type)) {
        out.push(...extractClozeAnswers(q));
      }
    }
    return out;
  };

  return {
    answerMP: getAnswers(questionList, "MULTIPLE_CHOICE", elements),
    answerSP: getAnswers(questionList, "SELECT_PHRASE", elements),
    answerPTP: getAnswers(questionList, "POINT_TO_PHRASE", elements),
    answerA: getAnswers(questionList, "ARRANGE", elements),
    answerM: getAnswers(questionList, "MATCH", elements),
    answerGF: Array.from(
      new Set([
        ...getAnswers(questionList, "GAP_FILL", elements),
        ...collectClozeFromList(questionList),
      ]),
    ),
    choiceQuestions: buildChoiceQuestions(questionList),
    freeformFallback: extractFreeformFallback(elements),
  };
}

function pickBestChoiceQuestion(choiceList, choiceQuestions) {
  if (!Array.isArray(choiceQuestions) || choiceQuestions.length === 0) {
    return null;
  }

  const domButtonCandidates = choiceList.map(getStoryChoiceCandidates);
  const pageText = normText(document.body?.innerText || "").toLowerCase();

  let best = null;
  let bestScore = -1;

  for (const q of choiceQuestions) {
    if (q.options.length === 0) continue;

    let matchedDomCount = 0;
    for (const cands of domButtonCandidates) {
      const hitsOption = q.options.some((opt) =>
        cands.some((c) => isStoryTokenEqual(c, opt)),
      );
      if (hitsOption) matchedDomCount++;
    }

    if (matchedDomCount === 0) continue;

    const exactCountMatch =
      matchedDomCount === choiceList.length &&
      q.options.length === choiceList.length;
    const allDomMatched = matchedDomCount === choiceList.length;
    const promptVisible =
      q.prompt.length >= 4 && pageText.includes(q.prompt.toLowerCase());

    const score =
      matchedDomCount * 10 +
      (allDomMatched ? 40 : 0) +
      (exactCountMatch ? 30 : 0) +
      (promptVisible ? 50 : 0);

    if (score > bestScore) {
      bestScore = score;
      best = q;
    }
  }

  return bestScore >= 20 ? best : null;
}

// Story solver loop
async function autoAnswerBot(url) {
  stopStorySolver();

  let answerMP = [];
  let answerSP = [];
  let answerPTP = [];
  let answerA = [];
  let answerM = [];
  let answerGF = [];
  let choiceQuestions = [];
  let freeformFallback = "This story was interesting.";
  let lastCachedAttr = null;
  let fetchedUrl = null;
  let fetchingUrl = false;
  let fetchAttempts = 0;
  let lastFetchAttemptAt = 0;
  let storySignature = "";
  let storyPromptSig = "";
  let storyStallSince = 0;
  let storyPromptSince = 0;
  let storyStallCount = 0;
  let storyRecoveryCursor = 0;
  let storyLastRecoveryAt = 0;

  const hasAnyAnswers = () =>
    answerMP.length +
      answerSP.length +
      answerPTP.length +
      answerA.length +
      answerM.length +
      answerGF.length >
    0;

  const applyData = (data) => {
    if (!data || !Array.isArray(data.elements)) return;
    const sets = buildAnswerSets(data);
    answerMP = sets.answerMP;
    answerSP = sets.answerSP;
    answerPTP = sets.answerPTP;
    answerA = sets.answerA;
    answerM = sets.answerM;
    answerGF = sets.answerGF;
    choiceQuestions = sets.choiceQuestions;
    freeformFallback = sets.freeformFallback;
  };

  const tryFetchFromUrl = async (targetUrl) => {
    if (!targetUrl || fetchingUrl || targetUrl === fetchedUrl) return;
    if (fetchAttempts >= 3) return;
    if (fetchAttempts > 0 && Date.now() - lastFetchAttemptAt < 1200) return;
    fetchingUrl = true;
    lastFetchAttemptAt = Date.now();
    fetchAttempts++;
    try {
      const data = await storyWithTimeout(fetchStoryData(targetUrl), 6000, null);
      if (data && Array.isArray(data.elements)) {
        fetchedUrl = targetUrl;
        applyData(data);
      }
    } catch (error) {
      cerolingoLog("solver", "Error fetching story JSON", error);
    } finally {
      fetchingUrl = false;
    }
  };

  const tryClickContinueSoon = async () => {
    await storySleep(isStoryFxEnabled() ? 155 : 18);
    const cont = document.querySelector(
      'button[data-test="stories-player-continue"]',
    );
    if (
      cont &&
      !cont.disabled &&
      cont.getAttribute("aria-disabled") !== "true" &&
      isElementActiveInStory(cont)
    ) {
      await storyClick(cont, {
        minDebounce: 85,
        mode: "confirm",
        clearSelection: true,
      });
      return true;
    }
    return false;
  };

  const getStorySignatureParts = () => {
    const cont = document.querySelector(
      'button[data-test="stories-player-continue"], button[data-test="stories-player-done"]',
    );
    const contState = cont && !cont.disabled && cont.getAttribute("aria-disabled") !== "true"
      ? normText(cont.innerText || cont.textContent || "cont")
      : "none";
    const choicesLen = document.querySelectorAll(
      'button[data-test="stories-choice"]:not([disabled])',
    ).length;
    const tapsLen = getTapTokenElements(document).filter(
      (b) => !b.disabled && b.getAttribute("aria-disabled") !== "true",
    ).length;
    const inputsLen = document.querySelectorAll("textarea:not(:disabled)").length;
    const wordBankCount = document.querySelectorAll('[data-test="word-bank"]').length;
    const storyElCount = document.querySelectorAll('[data-test="stories-element"]').length;
    return {
      full: `${window.location.pathname}|${contState}|c${choicesLen}t${tapsLen}i${inputsLen}`,
      prompt: `${window.location.pathname}|${contState}|c${choicesLen}w${wordBankCount}s${storyElCount}i${inputsLen}`,
    };
  };

  const runStoryStep = async () => {
    if (localStorage.getItem("autoSolver") === "false") {
      hideStoryVisuals();
      return;
    }
    if (isStoryStepRunning) {
      if (
        storyStepStartedAt &&
        Date.now() - storyStepStartedAt > MAX_STORY_LOCK_MS
      ) {
        cerolingoLog("recovery", "Resetting hung story solver lock");
        isStoryStepRunning = false;
        storyStepStartedAt = 0;
      } else {
        return;
      }
    }

    isStoryStepRunning = true;
    storyStepStartedAt = Date.now();
    try {
      const now = Date.now();
      const { full: sig, prompt: promptSig } = getStorySignatureParts();
      if (promptSig !== storyPromptSig) {
        storyPromptSig = promptSig;
        storyPromptSince = now;
        storyRecoveryCursor = 0;
      }
      if (sig !== storySignature) {
        storySignature = sig;
        storyStallSince = now;
        storyStallCount = 0;
      } else {
        storyStallCount++;
      }

  
      const storyStartButton = document.querySelector(
        'button[data-test="story-start"]',
      );
      if (
        storyStartButton &&
        !storyStartButton.disabled &&
        storyStartButton.getAttribute("aria-disabled") !== "true" &&
        isElementActiveInStory(storyStartButton) &&
        now - (storyStartButton._cerolingoStartClickedAt || 0) >= 350
      ) {
        storyStartButton._cerolingoStartClickedAt = now;
        await storyClick(storyStartButton, { mode: "confirm" });
        return;
      }

  
      const currentCachedAttr = document.documentElement?.getAttribute(
        "data-cerolingo-story-json",
      );
      if (currentCachedAttr && currentCachedAttr !== lastCachedAttr) {
        lastCachedAttr = currentCachedAttr;
        const parsed = readCachedStoryData();
        if (parsed) applyData(parsed);
      }

      if (!hasAnyAnswers() && !fetchingUrl) {
        const discoveredUrl =
          typeof findStoryJsonUrl === "function"
            ? findStoryJsonUrl()
            : document.documentElement?.getAttribute("data-cerolingo-story-url");
        if (discoveredUrl && discoveredUrl !== fetchedUrl) {
          tryFetchFromUrl(discoveredUrl);
        }
      }

  
      const continueButton = document.querySelector(
        'button[data-test="stories-player-continue"]',
      );
      if (
        continueButton &&
        !continueButton.disabled &&
        continueButton.getAttribute("aria-disabled") !== "true" &&
        isElementActiveInStory(continueButton)
      ) {
        await storyClick(continueButton, {
          minDebounce: 95,
          mode: "confirm",
          clearSelection: true,
        });
        return;
      }

  
      const allChoiceButtons = Array.from(
        document.querySelectorAll('button[data-test="stories-choice"]'),
      ).filter(
        (btn) => !btn.disabled && btn.getAttribute("aria-disabled") !== "true",
      );
      const visibleChoices = allChoiceButtons.filter(isElementActiveInStory);
      const flatChoiceAnswers = [...answerSP, ...answerMP, ...answerGF];

      const tryClickChoices = async (choiceList) => {
        if (choiceList.length === 0) return false;

        const scopedQuestion = pickBestChoiceQuestion(
          choiceList,
          choiceQuestions,
        );
        const targetAnswers = scopedQuestion
          ? scopedQuestion.correct
          : flatChoiceAnswers;
        const singleSelect = !scopedQuestion || scopedQuestion.correct.length === 1;

        let clicked = false;
        for (const btn of choiceList) {
          if (Date.now() - (btn._cerolingoChoiceClickedAt || 0) < 320) continue;
          const candidates = getStoryChoiceCandidates(btn);
          const matched = candidates.some((cand) =>
            targetAnswers.some((ans) => isStoryTokenEqual(cand, ans)),
          );
          if (matched) {
            btn._cerolingoChoiceClickedAt = Date.now();
            clicked = true;
            await storyClick(btn, { pin: true });
            if (singleSelect) break;
            await storySleep(isStoryFxEnabled() ? storyJitter(38, 12) : 14);
          }
        }
        return clicked;
      };

      const clickedChoice = await tryClickChoices(visibleChoices);
      if (clickedChoice) {
        await tryClickContinueSoon();
        return;
      }

  
      let handledTap = false;
      const allDomTapButtons = getTapTokenElements(document);
      const allTapButtons = allDomTapButtons.filter(
        (btn) => !btn.disabled && btn.getAttribute("aria-disabled") !== "true",
      );
      const visibleTapButtons = allTapButtons.filter(isElementActiveInStory);
      const challengeButtons =
        visibleTapButtons.length > 0 ? visibleTapButtons : allTapButtons;

      if (challengeButtons.length > 0) {
        const tryInlineStoryBlanks = async () => {
          const wordBank = Array.from(
            document.querySelectorAll('[data-test="word-bank"]'),
          ).find(isElementActiveInStory);
          if (!wordBank) return false;

          const blankWords = getInlineBlankTargetWords(wordBank);
          if (blankWords.length === 0) return false;

          const livePool = getTapTokenElements(wordBank).filter(
            (btn) =>
              !btn.disabled &&
              btn.getAttribute("aria-disabled") !== "true" &&
              isElementActiveInStory(btn) &&
              Date.now() - (btn._cerolingoTapClickedAt || 0) >= 320,
          );
          const usedBtns = new Set();
          const targets = [];
          const nowTs = Date.now();
          for (const word of blankWords) {
            const targetBtn = livePool.find(
              (btn) => !usedBtns.has(btn) && doesButtonMatchStoryAnswer(btn, word),
            );
            if (targetBtn) {
              usedBtns.add(targetBtn);
              targetBtn._cerolingoTapClickedAt = nowTs;
              targets.push(targetBtn);
            }
          }
          if (targets.length === 0) return false;
          return (await storyClickSequence(targets, { minDebounce: 60, pin: true })) > 0;
        };

        const tryGapFill = async () => {
          if (await tryInlineStoryBlanks()) {
            return true;
          }
          const wordBank = document.querySelector('[data-test="word-bank"]');
          if (!wordBank || answerGF.length === 0) return false;
          const bankTokens = getTapTokenElements(wordBank).filter(
            (btn) =>
              !btn.disabled &&
              btn.getAttribute("aria-disabled") !== "true" &&
              isElementActiveInStory(btn),
          );
          const pool = bankTokens.length > 0 ? bankTokens : challengeButtons;

          const scopedGF = pickBestChoiceQuestion(
            pool,
            choiceQuestions.filter((q) => CLOZE_STORY_TYPES.has(q.type)),
          );
          const targets = scopedGF ? scopedGF.correct : answerGF;

          const usedBtns = new Set();
          const matchedBtns = [];
          const nowTs = Date.now();
          for (const ans of targets) {
            const targetBtn = pool.find(
              (btn) =>
                !usedBtns.has(btn) &&
                nowTs - (btn._cerolingoTapClickedAt || 0) >= 320 &&
                doesButtonMatchStoryAnswer(btn, ans),
            );
            if (targetBtn) {
              usedBtns.add(targetBtn);
              targetBtn._cerolingoTapClickedAt = nowTs;
              matchedBtns.push(targetBtn);
              if (scopedGF && scopedGF.correct.length === 1) break;
            }
          }
          if (matchedBtns.length === 0) return false;
          return (await storyClickSequence(matchedBtns, { pin: true })) > 0;
        };

        const tryArrange = async () => {
          if (answerA.length === 0) return false;
          const wordBank = document.querySelector('[data-test="word-bank"]');
          const bankDomButtons = wordBank
            ? getTapTokenElements(wordBank)
            : allDomTapButtons;

      
          let bestArrange = null;
          let bestScore = -1;
          for (const ansA of answerA) {
            if (!Array.isArray(ansA) || ansA.length === 0) continue;
            const allRequiredExist = ansA.every((a) =>
              allDomTapButtons.some((cbtn) =>
                doesButtonMatchStoryAnswer(cbtn, a),
              ),
            );
            if (!allRequiredExist) continue;

            const exactMatch = bankDomButtons.every((cbtn) =>
              ansA.some((a) => doesButtonMatchStoryAnswer(cbtn, a)),
            );
            const score = ansA.length * 10 + (exactMatch ? 100 : 0);
            if (score > bestScore) {
              bestScore = score;
              bestArrange = ansA;
            }
          }

          if (!bestArrange) return false;

          const livePool = (
            wordBank ? getTapTokenElements(wordBank) : getTapTokenElements(document)
          ).filter(
            (cbtn) =>
              !cbtn.disabled &&
              cbtn.getAttribute("aria-disabled") !== "true" &&
              isElementActiveInStory(cbtn) &&
              Date.now() - (cbtn._cerolingoTapClickedAt || 0) >= 250,
          );
          const used = new Set();
          const chosen = [];
          const nowTs = Date.now();
          for (const a of bestArrange) {
            const targetBtn = livePool.find(
              (cbtn) => !used.has(cbtn) && doesButtonMatchStoryAnswer(cbtn, a),
            );
            if (targetBtn) {
              used.add(targetBtn);
              targetBtn._cerolingoTapClickedAt = nowTs;
              chosen.push(targetBtn);
            }
          }
          if (chosen.length === 0) return false;
          return (await storyClickSequence(chosen, { minDebounce: 55, pin: true })) > 0;
        };

        const tryPointToPhrase = async () => {
          if (answerPTP.length === 0) return false;
          let clicked = false;
          for (const btn of challengeButtons) {
            if (Date.now() - (btn._cerolingoTapClickedAt || 0) < 320) continue;
            if (answerPTP.some((ans) => doesButtonMatchStoryAnswer(btn, ans))) {
              btn._cerolingoTapClickedAt = Date.now();
              clicked = true;
              await storyClick(btn, { pin: true });
              break;
            }
          }
          return clicked;
        };

        const tryMatch = async () => {
          if (answerM.length === 0 || challengeButtons.length < 2) return false;
          const matchedInPass = new Set();
          const pairQueue = [];
          const nowTs = Date.now();
          const liveButtons = getTapTokenElements(document).filter(
            (btn) =>
              !btn.disabled &&
              btn.getAttribute("aria-disabled") !== "true" &&
              isElementActiveInStory(btn) &&
              nowTs - (btn._cerolingoMatchedAt || 0) >= 750,
          );

          for (const match of answerM) {
            const btn1 = liveButtons.find(
              (btn) => !matchedInPass.has(btn) && doesButtonMatchStoryAnswer(btn, match[0]),
            );
            const btn2 = btn1
              ? liveButtons.find(
                  (btn) =>
                    !matchedInPass.has(btn) &&
                    btn !== btn1 &&
                    doesButtonMatchStoryAnswer(btn, match[1]),
                )
              : null;

            if (btn1 && btn2) {
              btn1._cerolingoMatchedAt = nowTs;
              btn2._cerolingoMatchedAt = nowTs;
              matchedInPass.add(btn1);
              matchedInPass.add(btn2);
              pairQueue.push([btn1, btn2]);
            }
          }
          if (pairQueue.length === 0) return false;
          return (await storyClickMatchPairs(pairQueue)) > 0;
        };

        const isListLayout = challengeButtons.some((btn) =>
          Boolean(btn.closest("ul, li")),
        );

        if (isListLayout) {
          handledTap =
            (await tryMatch()) ||
            (await tryGapFill()) ||
            (await tryArrange()) ||
            (await tryPointToPhrase());
        } else {
          handledTap =
            (await tryGapFill()) ||
            (await tryArrange()) ||
            (await tryPointToPhrase()) ||
            (await tryMatch());
        }
      }

      if (handledTap) {
        await tryClickContinueSoon();
        return;
      }

  
      if (visibleChoices.length === 0 && allChoiceButtons.length > 0) {
        const clickedFallback = await tryClickChoices(allChoiceButtons);
        if (clickedFallback) {
          await tryClickContinueSoon();
          return;
        }
      }

  
      const endButton = document.querySelector(
        'button[data-test="stories-player-done"], button[data-test="player-next"], button[data-test="secondary-continue-button"], button[data-test="plus-no-thanks"], button[data-test="quests-continue-button"], button[data-test="notification-drawer-no-thanks-button"], button[data-test="practice-reminder-no-thanks"], button[data-test="streak-freeze-no-thanks"]',
      );
      if (
        endButton &&
        !endButton.disabled &&
        endButton.getAttribute("aria-disabled") !== "true" &&
        isElementActiveInStory(endButton)
      ) {
        await storyClick(endButton, { mode: "confirm", clearSelection: true });
        return;
      }

  
      const textInput = document.querySelector(
        'textarea[data-test*="story"], textarea[data-test*="freeform"], textarea[data-test="challenge-translate-input"], textarea:not(:disabled)',
      );
      if (textInput && isElementActiveInStory(textInput) && !textInput.closest("#cerolingoModMenu")) {
        const skipButton = document.querySelector(
          'button[data-test="stories-player-skip"], button[data-test="player-skip"]',
        );
        if (
          skipButton &&
          !skipButton.disabled &&
          skipButton.getAttribute("aria-disabled") !== "true" &&
          isElementActiveInStory(skipButton)
        ) {
          await storyClick(skipButton);
          return;
        }
        if (!textInput.value?.trim()) {
          await storyTypewriteInput(textInput, freeformFallback);
          await tryClickContinueSoon();
          return;
        }
      }

      const inStall =
        Date.now() - storyStallSince >= 2200 && storyStallCount >= 5;
      const inPromptStall =
        Date.now() - storyPromptSince >= 1800 && storyRecoveryCursor > 0;

      if (
        (inStall || inPromptStall) &&
        Date.now() - storyLastRecoveryAt >= (inPromptStall ? 420 : 800)
      ) {
        storyLastRecoveryAt = Date.now();
        cerolingoLog("recovery", "Recovering stalled story step");

        const cachedNow = readCachedStoryData();
        if (cachedNow) applyData(cachedNow);

        const skipBtn = document.querySelector(
          'button[data-test="stories-player-skip"], button[data-test="player-skip"]',
        );
        if (
          skipBtn &&
          !skipBtn.disabled &&
          skipBtn.getAttribute("aria-disabled") !== "true" &&
          isElementActiveInStory(skipBtn)
        ) {
          await storyClick(skipBtn);
          return;
        }

        if (visibleChoices.length > 0) {
          const fallbackChoice =
            visibleChoices.find((b) => !b._cerolingoChoiceClickedAt) ||
            visibleChoices[storyRecoveryCursor % visibleChoices.length];
          if (fallbackChoice) {
            storyRecoveryCursor++;
            fallbackChoice._cerolingoChoiceClickedAt = Date.now();
            await storyClick(fallbackChoice, { pin: true });
            await tryClickContinueSoon();
            return;
          }
        }

        if (challengeButtons.length > 0) {
          const untriedTap =
            challengeButtons.find((b) => !b._cerolingoTapClickedAt) ||
            challengeButtons[storyRecoveryCursor % challengeButtons.length];
          if (untriedTap) {
            storyRecoveryCursor++;
            untriedTap._cerolingoTapClickedAt = Date.now();
            await storyClick(untriedTap, { pin: true });
            await tryClickContinueSoon();
            return;
          }
        }

        if (textInput && textInput.value?.trim()) {
          textInput.dispatchEvent(new Event("input", { bubbles: true }));
          textInput.dispatchEvent(new Event("change", { bubbles: true }));
        }

        const anyContinue = document.querySelector(
          'button[data-test="stories-player-continue"], button[data-test="stories-player-done"], button[data-test="player-next"]',
        );
        if (
          anyContinue &&
          !anyContinue.disabled &&
          anyContinue.getAttribute("aria-disabled") !== "true" &&
          isElementActiveInStory(anyContinue)
        ) {
          await storyClick(anyContinue, { mode: "confirm", clearSelection: true });
        }
      }
    } finally {
      isStoryStepRunning = false;
      storyStepStartedAt = 0;
    }
  };

  storySolverInterval = setInterval(runStoryStep, 70);

  const initialCached = readCachedStoryData();
  if (initialCached) {
    applyData(initialCached);
  }
  if (url) {
    await tryFetchFromUrl(url);
  }
}

function getAnswers(elements, type, allElements = []) {
  const filteredElements = elements.filter((item) => item?.type === type);
  const answers = [];

  filteredElements.forEach((element) => {
    try {
      if (type === "MULTIPLE_CHOICE" || type === "SELECT_PHRASE") {
        const list = Array.isArray(element.answers)
          ? element.answers
          : Array.isArray(element.choices)
            ? element.choices
            : [];
        const idx =
          typeof element.correctAnswerIndex === "number"
            ? element.correctAnswerIndex
            : element.correctIndex;
        if (typeof idx === "number" && list[idx] !== undefined) {
          const text = extractOptionText(list[idx]);
          if (text) answers.push(text);
        }
        if (Array.isArray(element.correctIndices)) {
          element.correctIndices.forEach((i) => {
            const text = extractOptionText(list[i]);
            if (text) answers.push(text);
          });
        }
      } else if (type === "POINT_TO_PHRASE") {
        const parts = Array.isArray(element.transcriptParts)
          ? element.transcriptParts
          : [];
        const selectableTranscript = parts.filter(
          (item) => item && item.selectable === true,
        );
        const idx =
          typeof element.correctAnswerIndex === "number"
            ? element.correctAnswerIndex
            : element.correctIndex;
        const raw = selectableTranscript[idx] ?? parts[idx] ?? element.correctAnswer;
        const text = extractOptionText(raw);
        if (text) answers.push(text);
      } else if (type === "MATCH") {
        const lists = [
          element.matches,
          element.fallbackHints,
          element.pairs,
        ].filter(Array.isArray);
        lists.forEach((matchList) => {
          matchList.forEach((m) => {
            const left = Array.isArray(m)
              ? m[0]
              : (m?.phrase ??
                m?.learningToken ??
                m?.fromToken ??
                m?.learningWord ??
                m?.token);
            const right = Array.isArray(m)
              ? m[1]
              : (m?.translation ?? m?.toToken ?? m?.fromWord);
            if (left && right) {
              answers.push([normText(left), normText(right)]);
            }
          });
        });
        if (element.dictionary && typeof element.dictionary === "object") {
          Object.entries(element.dictionary).forEach(([k, v]) => {
            const right = typeof v === "string" ? v : v?.translation;
            if (!right) return;
            if (k.includes(":")) {
              const parts = k.split(":");
              const first = normText(parts[0]);
              const rest = normText(parts.slice(1).join(":"));
              if (rest && !/^\d+$/.test(rest)) {
                answers.push([rest, normText(right)]);
              }
              if (first && !/^\d+$/.test(first)) {
                answers.push([first, normText(right)]);
              }
            } else {
              answers.push([normText(k), normText(right)]);
            }
          });
        }
      } else if (type === "ARRANGE") {
        if (
          Array.isArray(element.phraseOrder) &&
          Array.isArray(element.selectablePhrases)
        ) {
          const tempanswers = element.phraseOrder
            .map((idx) => extractOptionText(element.selectablePhrases[idx]))
            .filter(Boolean);
          if (tempanswers.length > 0) {
            answers.push(tempanswers);
          }
        }
      } else if (type === "GAP_FILL") {
        const list = Array.isArray(element.choices)
          ? element.choices
          : Array.isArray(element.answers)
            ? element.answers
            : [];
        if (Array.isArray(element.correctIndices)) {
          element.correctIndices.forEach((i) => {
            const text = extractOptionText(list[i]);
            if (text) answers.push(text);
          });
        } else {
          const idx =
            typeof element.correctAnswerIndex === "number"
              ? element.correctAnswerIndex
              : element.correctIndex;
          if (typeof idx === "number") {
            const text = extractOptionText(list[idx]);
            if (text) answers.push(text);
          }
        }
      }
    } catch {}
  });

  if (type === "MATCH" && Array.isArray(allElements)) {
    allElements.forEach((element) => {
      try {
        const content = element?.line?.content || element?.content || element;
        if (
          typeof content?.text === "string" &&
          Array.isArray(content?.hintMap) &&
          Array.isArray(content?.hints)
        ) {
          content.hintMap.forEach((h) => {
            if (
              typeof h?.rangeFrom === "number" &&
              typeof h?.rangeTo === "number" &&
              typeof h?.hintIndex === "number"
            ) {
              const phrase = normText(
                content.text.substring(h.rangeFrom, h.rangeTo + 1),
              );
              const rawHint = content.hints[h.hintIndex];
              const translation = normText(
                typeof rawHint === "string" ? rawHint : rawHint?.text,
              );
              if (phrase && translation) {
                answers.push([phrase, translation]);
              }
            }
          });
        }
      } catch {}
    });
  }

  return answers;
}
