(() => {
  const nativeLog =
    window[Symbol.for("cerolingo.log")] || console.log.bind(console);
  window[Symbol.for("cerolingo.log")] = nativeLog;

  function cLog(title, text, ...extra) {
    nativeLog(
      `%c Cerolingo · ${title} %c ${text} `,
      "background: #6877fe; color: #e7ecff; padding: 3px 6px; border-radius: 4px 0 0 4px; font-weight: bold; font-family: sans-serif;",
      "background: #a1b2ff; color: #454faa; padding: 3px 6px; border-radius: 0 4px 4px 0; font-weight: bold; font-family: sans-serif;",
      ...extra,
    );
  }

  cLog("audio.js", "loaded");

  performance.setResourceTimingBufferSize?.(5000);

  function isDuoRadioAudio(el, src) {
    return Boolean(
      src &&
        (src.includes("mixed_audio") ||
          src.includes("duo_radio") ||
          src.includes("duoradio") ||
          (Number.isFinite(el.duration) && el.duration > 6)),
    );
  }

  function fastFinishAudio(el, origPlay, args) {
    const jumpToEnd = () => {
      try {
        el.muted = true;
        el.playbackRate = 16;
        if (Number.isFinite(el.duration) && el.duration > 0.1) {
          el.currentTime = Math.max(0, el.duration - 0.05);
        }
      } catch {}
    };
    el.muted = true;
    if (Number.isFinite(el.duration) && el.duration > 0.1) {
      jumpToEnd();
    } else {
      el.addEventListener("loadedmetadata", jumpToEnd, { once: true });
      el.addEventListener("durationchange", jumpToEnd, { once: true });
    }
    try {
      const p = origPlay.apply(el, args);
      if (p && typeof p.catch === "function") {
        return p.catch(() => {});
      }
      return Promise.resolve();
    } catch {
      return Promise.resolve();
    }
  }

  function isSpeakChallengeActive() {
    return Boolean(
      document.querySelector(
        '[data-test*="challenge-speak"], [data-test*="challenge-listenSpeak"], [data-test="challenge-speak-button"]',
      ),
    );
  }

  const origAudioPlay = window.HTMLAudioElement?.prototype?.play;
  if (typeof origAudioPlay === "function") {
    window.HTMLAudioElement.prototype.play = function (...args) {
      if (localStorage.getItem("audioBlock") !== "false") {
        if (
          isSpeakChallengeActive() &&
          localStorage.getItem("autoSolver") === "false"
        ) {
          return origAudioPlay.apply(this, args);
        }
        const src = this.currentSrc || this.src || "";
        if (isDuoRadioAudio(this, src)) {
          cLog("bypass", "Duo Radio audio fast-forwarded");
          return fastFinishAudio(this, origAudioPlay, args);
        }
        cLog("bypass", "HTML5 Audio auto-blocked");
        setTimeout(() => {
          try {
            this.dispatchEvent(new Event("ended"));
          } catch {}
        }, 10);
        return Promise.resolve();
      }
      return origAudioPlay.apply(this, args);
    };
  }

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (AudioCtx?.prototype?.resume) {
    const origAudioCtxResume = AudioCtx.prototype.resume;
    AudioCtx.prototype.resume = function (...args) {
      if (
        localStorage.getItem("audioBlock") !== "false" &&
        !isSpeakChallengeActive()
      ) {
        cLog("bypass", "AudioContext auto-blocked");
        return Promise.resolve();
      }
      return origAudioCtxResume.apply(this, args);
    };
  }

  const STORY_ELEMENT_TYPES = new Set([
    "LINE",
    "HEADER",
    "CHALLENGE_PROMPT",
    "MULTIPLE_CHOICE",
    "SELECT_PHRASE",
    "POINT_TO_PHRASE",
    "ARRANGE",
    "MATCH",
    "GAP_FILL",
    "TAP_COMPLETE",
    "FILL_IN_THE_BLANK",
    "SELECT_WORDS",
    "CLOZE",
    "MULTIPLE_GAP_FILL",
    "STORY_CHALLENGE",
    "FREEFORM_WRITING",
    "FREEFORM_WRITING_PROMPT",
    "FREEFORM_WRITING_EXAMPLE_RESPONSE",
    "HINT_ONBOARDING",
    "BEATS",
    "TYPE_TEXT",
    "SENDER_RECEIVER",
    "SECTION_HEADER",
    "SUBHEADING",
    "DUO_POPUP",
  ]);

  const CORE_STORY_TYPES = new Set([
    "LINE",
    "HEADER",
    "MULTIPLE_CHOICE",
    "SELECT_PHRASE",
    "POINT_TO_PHRASE",
    "ARRANGE",
    "MATCH",
    "GAP_FILL",
    "TAP_COMPLETE",
    "FILL_IN_THE_BLANK",
    "SELECT_WORDS",
    "CLOZE",
    "MULTIPLE_GAP_FILL",
    "STORY_CHALLENGE",
    "FREEFORM_WRITING",
  ]);

  function getStoryElementsList(obj) {
    if (!obj || typeof obj !== "object") return null;
    if (Array.isArray(obj.elements) && obj.elements.length > 0) {
      return obj.elements;
    }
    if (Array.isArray(obj.storyElements) && obj.storyElements.length > 0) {
      return obj.storyElements;
    }
    return null;
  }

  function isStoryApiUrl(url) {
    return (
      typeof url === "string" &&
      (url.startsWith("https://stories.duolingo.") ||
        url.startsWith("https://stories-edge.duolingo.") ||
        url.includes("/api2/stories/") ||
        url.includes("/stories/")) &&
      !url.includes("/complete")
    );
  }

  function isStoryObj(obj) {
    const els = getStoryElementsList(obj);
    if (!els) return false;
    const hasStoryType = els.some(
      (el) => el && typeof el.type === "string" && STORY_ELEMENT_TYPES.has(el.type),
    );
    if (!hasStoryType) return false;
    const hasCoreStory = els.some(
      (el) => el && typeof el.type === "string" && CORE_STORY_TYPES.has(el.type),
    );
    if (hasCoreStory) return true;
    const isNonStory = els.some(
      (el) => el && (el.type === "audio" || el.type === "verticalSpace"),
    );
    return !isNonStory;
  }

  function findStoryInObject(
    obj,
    depth = 3,
    seen = new Set(),
    budget = { count: 0, max: 140, deadline: performance.now() + 6 },
  ) {
    if (!obj || typeof obj !== "object" || seen.has(obj)) return null;
    if (budget) {
      if (budget.count >= budget.max || performance.now() > budget.deadline) {
        return null;
      }
      budget.count++;
    }
    if (isStoryObj(obj)) return obj;
    if (depth <= 0 || obj instanceof Node || obj instanceof Window) return null;
    seen.add(obj);

    if (Array.isArray(obj)) {
      for (let i = 0; i < Math.min(obj.length, 25); i++) {
        const found = findStoryInObject(obj[i], depth - 1, seen, budget);
        if (found) return found;
      }
      return null;
    }

    const directKeys = [
      "story",
      "storyData",
      "currentStory",
      "session",
      "challenges",
      "data",
      "value",
      "props",
      "state",
    ];
    for (const k of directKeys) {
      if (obj[k] && typeof obj[k] === "object") {
        const found = findStoryInObject(obj[k], depth - 1, seen, budget);
        if (found) return found;
      }
    }

    const skipKeys = new Set([
      "return",
      "child",
      "sibling",
      "alternate",
      "stateNode",
      "_owner",
      "_store",
      "deps",
      "destroy",
    ]);

    const keys = Object.keys(obj);
    for (let i = 0; i < Math.min(keys.length, 28); i++) {
      const k = keys[i];
      if (skipKeys.has(k) || k.startsWith("__react")) continue;
      let val;
      try {
        val = obj[k];
      } catch {
        continue;
      }
      if (val && typeof val === "object") {
        const found = findStoryInObject(val, depth - 1, seen, budget);
        if (found) return found;
      }
    }

    return null;
  }

  function recordStoryUrl(url) {
    if (isStoryApiUrl(url)) {
      document.documentElement?.setAttribute("data-cerolingo-story-url", url);
    }
  }

  function recordStoryCandidate(candidate, url) {
    const els = getStoryElementsList(candidate);
    if (!els || !isStoryObj(candidate)) return false;
    document.documentElement?.setAttribute(
      "data-cerolingo-story-json",
      JSON.stringify({ id: candidate.id, elements: els }),
    );
    if (url && isStoryApiUrl(url)) {
      recordStoryUrl(url);
    } else if (
      typeof candidate.id === "string" &&
      candidate.id &&
      !document.documentElement?.hasAttribute("data-cerolingo-story-url")
    ) {
      recordStoryUrl(`https://stories.duolingo.com/api2/stories/${candidate.id}`);
    }
    return true;
  }

  function recordStoryJson(text, url) {
    if (
      typeof text !== "string" ||
      (!text.includes('"elements"') && !text.includes('"storyElements"'))
    ) {
      return;
    }
    try {
      const parsed = JSON.parse(text);
      const candidate = findStoryInObject(parsed, 4, new Set(), {
        count: 0,
        max: 400,
        deadline: performance.now() + 18,
      });
      if (candidate) {
        recordStoryCandidate(candidate, url);
      }
    } catch {}
  }

  if (typeof window.fetch === "function") {
    const origFetch = window.fetch;
    window.fetch = function (...args) {
      let reqUrl = "";
      try {
        reqUrl =
          typeof args[0] === "string"
            ? args[0]
            : args[0]?.url || args[0]?.href || "";
        recordStoryUrl(reqUrl);
      } catch {}
      const promise = origFetch.apply(this, args);
      if (
        !/\.(svg|png|jpe?g|gif|webp|woff2?|mp3|ogg|wav|css)(\?|$)/i.test(reqUrl)
      ) {
        promise
          .then((res) => res.clone().text())
          .then((text) => {
            recordStoryJson(text, reqUrl);
          })
          .catch(() => {});
      }
      return promise;
    };
  }

  if (window.XMLHttpRequest) {
    const origOpen = window.XMLHttpRequest.prototype.open;
    window.XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      try {
        const reqUrl =
          typeof url === "string" ? url : url?.href || String(url || "");
        recordStoryUrl(reqUrl);
        if (
          !/\.(svg|png|jpe?g|gif|webp|woff2?|mp3|ogg|wav|css)(\?|$)/i.test(
            reqUrl,
          )
        ) {
          this.addEventListener("load", function () {
            try {
              let text = "";
              if (!this.responseType || this.responseType === "text") {
                text =
                  typeof this.responseText === "string"
                    ? this.responseText
                    : "";
              } else if (this.response && typeof this.response === "object") {
                text = JSON.stringify(this.response);
              } else if (typeof this.response === "string") {
                text = this.response;
              }
              recordStoryJson(text, reqUrl);
            } catch {}
          });
        }
      } catch {}
      return origOpen.call(this, method, url, ...rest);
    };
  }

  let lastCapturedStoryPath = "";

  function searchFiberForStory(startNode, maxNodes, visited) {
    const queue = [startNode];
    let head = 0;
    const deadline = performance.now() + 8;
    const createBudget = () => ({
      count: 0,
      max: 90,
      deadline: Math.min(deadline, performance.now() + 3),
    });

    while (head < queue.length && visited.size < maxNodes && performance.now() < deadline) {
      const node = queue[head++];
      if (!node || visited.has(node)) continue;
      visited.add(node);

      const fromProps = findStoryInObject(node.memoizedProps, 3, new Set(), createBudget());
      if (fromProps && recordStoryCandidate(fromProps)) return true;

      let s = node.memoizedState;
      let hookSteps = 0;
      while (s && hookSteps < 20 && performance.now() < deadline) {
        hookSteps++;
        const ms = s.memoizedState ?? s;
        const fromState = findStoryInObject(ms, 3, new Set(), createBudget());
        if (fromState && recordStoryCandidate(fromState)) return true;
        const fromQueue = findStoryInObject(
          s.queue?.lastRenderedState,
          3,
          new Set(),
          createBudget(),
        );
        if (fromQueue && recordStoryCandidate(fromQueue)) return true;
        s = s.next;
      }

      if (node.child) queue.push(node.child);
      if (node.sibling) queue.push(node.sibling);
    }
    return false;
  }

  function extractStoryFromFiber() {
    const path = window.location.pathname;
    const onStoryRoute = path.includes("/story") || path.includes("/stories");
    const storyDomEl = document.querySelector(
      '[data-test="stories-element"], button[data-test="story-start"], button[data-test="stories-player-continue"], button[data-test="stories-player-done"], button[data-test="stories-choice"]',
    );
    if (!storyDomEl && !onStoryRoute) {
      lastCapturedStoryPath = "";
      return;
    }

    if (
      lastCapturedStoryPath === path &&
      document.documentElement?.hasAttribute("data-cerolingo-story-json")
    ) {
      return;
    }

    const anchorEl =
      storyDomEl ||
      document.querySelector('[data-test="word-bank"], #root');
    if (!anchorEl) return;

    const visited = new Set();
    const createBudget = () => ({
      count: 0,
      max: 120,
      deadline: performance.now() + 4,
    });

    const elFiberKey = Object.keys(anchorEl).find(
      (k) =>
        k.startsWith("__reactContainer$") ||
        k.startsWith("__reactFiber$") ||
        k.startsWith("__reactInternalInstance$"),
    );
    if (elFiberKey) {
      let curr = anchorEl[elFiberKey];
      while (curr) {
        const fromProps = findStoryInObject(curr.memoizedProps, 3, new Set(), createBudget());
        if (fromProps && recordStoryCandidate(fromProps)) {
          lastCapturedStoryPath = path;
          return;
        }

        let s = curr.memoizedState;
        let hookSteps = 0;
        while (s && hookSteps < 20) {
          hookSteps++;
          const ms = s.memoizedState ?? s;
          const fromState = findStoryInObject(ms, 3, new Set(), createBudget());
          if (fromState && recordStoryCandidate(fromState)) {
            lastCapturedStoryPath = path;
            return;
          }
          const fromQueue = findStoryInObject(
            s.queue?.lastRenderedState,
            3,
            new Set(),
            createBudget(),
          );
          if (fromQueue && recordStoryCandidate(fromQueue)) {
            lastCapturedStoryPath = path;
            return;
          }
          s = s.next;
        }

        curr = curr.return;
      }

      if (searchFiberForStory(anchorEl[elFiberKey], 350, visited)) {
        lastCapturedStoryPath = path;
        return;
      }
    }

    const root = document.querySelector("#root");
    if (root) {
      const fiberKey = Object.keys(root).find(
        (k) =>
          k.startsWith("__reactContainer$") ||
          k.startsWith("__reactFiber$") ||
          k.startsWith("__reactInternalInstance$"),
      );
      if (fiberKey && searchFiberForStory(root[fiberKey], 350, visited)) {
        lastCapturedStoryPath = path;
      }
    }
  }

  setInterval(extractStoryFromFiber, 900);
})();
