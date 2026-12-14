const CHROME_EXTENSION_ID = "apgkphplddmjkoogmoijendkdjaaeiii";
const FIREFOX_ADDON_SLUG = "cerolingo";
const GITHUB_REPO = "ancym0n/Cerolingo";

const STATS_CACHE_KEY = "cerolingo:stats-v3";
const STATS_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 3200;
const STATS_SNAPSHOT_URL =
  "https://raw.githubusercontent.com/ancym0n/Cerolingo/stats/stats.json";
const STATS_FALLBACK_URL = "src/data/stats.json";

let latestStatsState = {};
let latestTimeZone = null;

function tr(key, params = null, fallback = "") {
  if (window.cerolingoI18n?.t) {
    return window.cerolingoI18n.t(key, params, fallback);
  }
  if (!params) return fallback || key;
  return (fallback || key).replace(/\{(\w+)\}/g, (_, name) =>
    params[name] !== undefined && params[name] !== null
      ? String(params[name])
      : `{${name}}`,
  );
}

function parseCount(raw) {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    return Math.round(raw);
  }
  if (typeof raw !== "string") return null;

  const cleaned = raw.trim().toLowerCase().replace(/,/g, "");
  const match = cleaned.match(/^([\d.]+)\s*([km])?\+?$/);
  if (!match) return null;

  const num = parseFloat(match[1]);
  if (!Number.isFinite(num) || num < 0) return null;

  if (match[2] === "k") return Math.round(num * 1000);
  if (match[2] === "m") return Math.round(num * 1000000);
  return Math.round(num);
}

function parseRating(raw) {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return Math.min(5, raw);
  }
  if (typeof raw !== "string") return null;

  const match = raw.trim().match(/^(\d+(?:\.\d+)?)(?:\s*\/\s*5)?/);
  if (!match) return null;

  const num = parseFloat(match[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.min(5, num);
}

function parseVersionTag(raw) {
  if (typeof raw !== "string") return null;
  const match = raw.match(/v?(\d+\.\d+(?:\.\d+)?(?:-[\w.-]+)?)/i);
  return match ? `v${match[1]}` : null;
}

async function fetchWithTimeout(url, timeoutMs = REQUEST_TIMEOUT_MS, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, timeoutMs = REQUEST_TIMEOUT_MS) {
  const res = await fetchWithTimeout(url, timeoutMs);
  return res.json();
}

async function fetchShieldsValue(url, timeoutMs = REQUEST_TIMEOUT_MS) {
  const data = await fetchJson(url, timeoutMs);
  if (!data || data.isError) return null;
  const val = data.value ?? data.message;
  if (typeof val !== "string") return null;
  if (
    /invalid|not found|inaccessible|unparseable|unavailable|error|unknown/i.test(
      val,
    )
  ) {
    return null;
  }
  return val.trim();
}

async function fetchBadgenValue(url, timeoutMs = REQUEST_TIMEOUT_MS) {
  const res = await fetchWithTimeout(url, timeoutMs);
  const svg = await res.text();
  const titleMatch =
    svg.match(/<title>([^<]+)<\/title>/i) ||
    svg.match(/aria-label="([^"]+)"/i);
  if (!titleMatch) return null;
  const raw = titleMatch[1];
  const colonIdx = raw.indexOf(":");
  const val = (colonIdx >= 0 ? raw.slice(colonIdx + 1) : raw).trim();
  if (!val || /unknown|not found|error|invalid|n\/a/i.test(val)) return null;
  return val;
}

// Return the first non-null result from parallel tasks
function raceValid(tasks) {
  if (!tasks.length) return Promise.resolve(null);
  return new Promise((resolve) => {
    let remaining = tasks.length;
    let settled = false;

    const done = (val) => {
      if (settled) return;
      if (val !== null && val !== undefined) {
        settled = true;
        resolve(val);
        return;
      }
      remaining -= 1;
      if (remaining === 0) {
        settled = true;
        resolve(null);
      }
    };

    for (const task of tasks) {
      Promise.resolve()
        .then(task)
        .then(done, () => done(null));
    }
  });
}

function setVersionText(rawTag) {
  const versionEl = document.getElementById("version");
  const tag = parseVersionTag(rawTag);
  if (!versionEl || !tag) return;
  versionEl.textContent = tag;
}

function readCachedStats() {
  try {
    const raw = localStorage.getItem(STATS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.at !== "number" ||
      Date.now() - parsed.at > STATS_CACHE_MAX_AGE_MS
    ) {
      return null;
    }
    return parsed.data || null;
  } catch {
    return null;
  }
}

function writeCachedStats(data) {
  try {
    localStorage.setItem(
      STATS_CACHE_KEY,
      JSON.stringify({ data, at: Date.now() }),
    );
  } catch {
    /* ignore storage quota / privacy mode errors */
  }
}

async function fetchGitHubStats() {
  const apiReleasesPromise = fetchJson(
    `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=100`,
    2800,
  ).catch(() => null);

  const apiRepoPromise = fetchJson(
    `https://api.github.com/repos/${GITHUB_REPO}`,
    2800,
  ).catch(() => null);

  const versionPromise = raceValid([
    async () => {
      const releases = await apiReleasesPromise;
      if (Array.isArray(releases) && releases[0]?.tag_name) {
        return parseVersionTag(releases[0].tag_name);
      }
      return null;
    },
    async () =>
      parseVersionTag(
        await fetchShieldsValue(
          `https://img.shields.io/github/v/release/${GITHUB_REPO}.json`,
        ),
      ),
    async () =>
      parseVersionTag(
        await fetchBadgenValue(
          `https://badgen.net/github/release/${GITHUB_REPO}`,
        ),
      ),
  ]);

  const downloadsPromise = raceValid([
    async () => {
      const releases = await apiReleasesPromise;
      if (!Array.isArray(releases) || releases.length === 0) return null;
      let total = 0;
      for (const rel of releases) {
        if (Array.isArray(rel?.assets)) {
          for (const asset of rel.assets) {
            if (typeof asset?.download_count === "number") {
              total += asset.download_count;
            }
          }
        }
      }
      return total;
    },
    async () =>
      parseCount(
        await fetchShieldsValue(
          `https://img.shields.io/github/downloads/${GITHUB_REPO}/total.json`,
        ),
      ),
  ]);

  const starsPromise = raceValid([
    async () => {
      const repo = await apiRepoPromise;
      return typeof repo?.stargazers_count === "number"
        ? repo.stargazers_count
        : null;
    },
    async () =>
      parseCount(
        await fetchShieldsValue(
          `https://img.shields.io/github/stars/${GITHUB_REPO}.json`,
        ),
      ),
    async () =>
      parseCount(
        await fetchBadgenValue(
          `https://badgen.net/github/stars/${GITHUB_REPO}`,
        ),
      ),
  ]);

  const [version, downloads, stars] = await Promise.all([
    versionPromise,
    downloadsPromise,
    starsPromise,
  ]);

  if (version) setVersionText(version);
  return { version, downloads, stars };
}

async function fetchChromeUsersOnce(timeoutMs = REQUEST_TIMEOUT_MS) {
  return raceValid([
    async () => {
      const val = await fetchShieldsValue(
        `https://img.shields.io/chrome-web-store/users/${CHROME_EXTENSION_ID}.json`,
        timeoutMs,
      );
      const count = parseCount(val);
      return count !== null && count > 0 ? count : null;
    },
    async () => {
      const val = await fetchBadgenValue(
        `https://badgen.net/chrome-web-store/users/${CHROME_EXTENSION_ID}`,
        timeoutMs,
      );
      const count = parseCount(val);
      return count !== null && count > 0 ? count : null;
    },
  ]);
}

async function fetchChromeRatingOnce(timeoutMs = REQUEST_TIMEOUT_MS) {
  return raceValid([
    async () =>
      parseRating(
        await fetchShieldsValue(
          `https://img.shields.io/chrome-web-store/rating/${CHROME_EXTENSION_ID}.json`,
          timeoutMs,
        ),
      ),
    async () =>
      parseRating(
        await fetchBadgenValue(
          `https://badgen.net/chrome-web-store/rating/${CHROME_EXTENSION_ID}`,
          timeoutMs,
        ),
      ),
  ]);
}

async function fetchChromeStats() {
  const [users, rating] = await Promise.all([
    fetchChromeUsersOnce(),
    fetchChromeRatingOnce(),
  ]);

  return {
    users,
    downloads: users,
    rating,
  };
}

async function fetchFirefoxUsersBackup(timeoutMs = REQUEST_TIMEOUT_MS) {
  return raceValid([
    async () =>
      parseCount(
        await fetchShieldsValue(
          `https://img.shields.io/amo/users/${FIREFOX_ADDON_SLUG}.json`,
          timeoutMs,
        ),
      ),
    async () =>
      parseCount(
        await fetchBadgenValue(
          `https://badgen.net/amo/users/${FIREFOX_ADDON_SLUG}`,
          timeoutMs,
        ),
      ),
  ]);
}

async function fetchFirefoxRatingBackup(timeoutMs = REQUEST_TIMEOUT_MS) {
  return raceValid([
    async () =>
      parseRating(
        await fetchShieldsValue(
          `https://img.shields.io/amo/rating/${FIREFOX_ADDON_SLUG}.json`,
          timeoutMs,
        ),
      ),
    async () =>
      parseRating(
        await fetchBadgenValue(
          `https://badgen.net/amo/rating/${FIREFOX_ADDON_SLUG}`,
          timeoutMs,
        ),
      ),
  ]);
}

async function fetchFirefoxWeeklyBackup(timeoutMs = REQUEST_TIMEOUT_MS) {
  return raceValid([
    async () => {
      const val = await fetchShieldsValue(
        `https://img.shields.io/amo/dw/${FIREFOX_ADDON_SLUG}.json`,
        timeoutMs,
      );
      if (!val) return null;
      return parseCount(val.replace(/\/week/i, ""));
    },
  ]);
}

async function fetchFirefoxStats() {
  let users = null;
  let weeklyDownloads = null;
  let rating = null;

  try {
    const data = await fetchJson(
      `https://addons.mozilla.org/api/v5/addons/addon/${FIREFOX_ADDON_SLUG}/`,
      2600,
    );
    if (typeof data?.average_daily_users === "number") {
      users = Math.round(data.average_daily_users);
    }
    if (typeof data?.weekly_downloads === "number") {
      weeklyDownloads = Math.round(data.weekly_downloads);
    }
    const avgRating = parseRating(data?.ratings?.average);
    if (avgRating !== null) {
      rating = avgRating;
    }
  } catch (_) {}

  // Fetch backups only for missing fields
  const [backupUsers, backupWeekly, backupRating] = await Promise.all([
    users === null ? fetchFirefoxUsersBackup() : Promise.resolve(users),
    weeklyDownloads === null
      ? fetchFirefoxWeeklyBackup()
      : Promise.resolve(weeklyDownloads),
    rating === null ? fetchFirefoxRatingBackup() : Promise.resolve(rating),
  ]);

  users = backupUsers;
  weeklyDownloads = backupWeekly;
  rating = backupRating;

  const downloads =
    users !== null
      ? Math.max(users + (weeklyDownloads || 0), users)
      : weeklyDownloads;

  return { users, downloads, rating };
}

function normalizeSnapshot(raw) {
  if (!raw || typeof raw !== "object") return {};

  const chromeUsers = parseCount(raw.chrome?.users);
  const chromeRating = parseRating(raw.chrome?.rating);
  const firefoxUsers = parseCount(raw.firefox?.users);
  const firefoxWeekly = parseCount(raw.firefox?.weeklyDownloads);
  const firefoxRating = parseRating(raw.firefox?.rating);
  const firefoxDownloads =
    firefoxUsers !== null
      ? Math.max(firefoxUsers + (firefoxWeekly || 0), firefoxUsers)
      : firefoxWeekly;

  return {
    version: parseVersionTag(raw.version),
    ghDownloads: parseCount(raw.github?.downloads),
    ghStars: parseCount(raw.github?.stars),
    chromeUsers,
    chromeDownloads: chromeUsers,
    chromeRating,
    firefoxUsers,
    firefoxDownloads,
    firefoxRating,
  };
}

async function fetchSnapshotStats() {
  for (const url of [STATS_SNAPSHOT_URL, STATS_FALLBACK_URL]) {
    try {
      const data = await fetchJson(url, REQUEST_TIMEOUT_MS);
      const parsed = normalizeSnapshot(data);
      if (
        parsed.chromeUsers !== null ||
        parsed.firefoxUsers !== null ||
        parsed.version !== null
      ) {
        return parsed;
      }
    } catch {
      /* try next snapshot source */
    }
  }
  return {};
}

function updateStatDividers() {
  const statsContainer = document.getElementById("stats");
  if (!statsContainer || statsContainer.hidden) return;

  const markRowStarts = (items) => {
    let prevTop = null;
    for (const item of items) {
      const top = item.offsetTop;
      const isRowStart = prevTop === null || Math.abs(top - prevTop) > 4;
      item.classList.toggle("is-row-start", isRowStart);
      prevTop = top;
    }
  };

  const skeletons = Array.from(
    statsContainer.querySelectorAll(".stat-skeleton"),
  ).filter((el) => el.offsetParent !== null);
  if (skeletons.length > 0) markRowStarts(skeletons);

  const realItems = Array.from(
    statsContainer.querySelectorAll(".stat-item:not([hidden])"),
  ).filter((el) => el.offsetParent !== null);
  if (realItems.length > 0) markRowStarts(realItems);
}

function mergeStatsState(base, incoming) {
  const next = { ...(base || {}) };
  for (const [key, val] of Object.entries(incoming || {})) {
    if (val !== null && val !== undefined) {
      next[key] = val;
    }
  }
  return next;
}

function buildPendingItems(state) {
  const activeUsersEl = document.getElementById("active-users");
  const totalDownloadsEl = document.getElementById("total-downloads");
  const githubStarsEl = document.getElementById("github-stars");
  const chromeRatingEl = document.getElementById("chrome-rating");
  const firefoxRatingEl = document.getElementById("firefox-rating");

  const chromeUsers =
    typeof state.chromeUsers === "number" ? state.chromeUsers : null;
  const firefoxUsers =
    typeof state.firefoxUsers === "number" ? state.firefoxUsers : null;
  const ghDownloads =
    typeof state.ghDownloads === "number" ? state.ghDownloads : null;
  const chromeDownloads =
    typeof state.chromeDownloads === "number"
      ? state.chromeDownloads
      : chromeUsers;
  const firefoxDownloads =
    typeof state.firefoxDownloads === "number"
      ? state.firefoxDownloads
      : firefoxUsers;

  const totalActiveUsers = (chromeUsers || 0) + (firefoxUsers || 0);
  const totalDownloads =
    (ghDownloads || 0) + (chromeDownloads || 0) + (firefoxDownloads || 0);

  const pending = [];

  if (
    activeUsersEl &&
    (chromeUsers !== null || firefoxUsers !== null) &&
    totalActiveUsers > 0
  ) {
    pending.push({
      el: activeUsersEl,
      text: tr(
        "stats.users",
        { count: totalActiveUsers.toLocaleString() },
        "Users: {count}",
      ),
    });
  }

  if (
    totalDownloadsEl &&
    (ghDownloads !== null ||
      chromeDownloads !== null ||
      firefoxDownloads !== null) &&
    totalDownloads > 0
  ) {
    pending.push({
      el: totalDownloadsEl,
      text: tr(
        "stats.downloads",
        { count: totalDownloads.toLocaleString() },
        "Downloads: {count}",
      ),
    });
  }

  if (
    githubStarsEl &&
    typeof state.ghStars === "number" &&
    state.ghStars >= 0
  ) {
    pending.push({
      el: githubStarsEl,
      text: tr(
        "stats.github",
        { count: state.ghStars.toLocaleString() },
        "GitHub: ★ {count}",
      ),
    });
  }

  if (chromeRatingEl && typeof state.chromeRating === "number") {
    pending.push({
      el: chromeRatingEl,
      text: tr(
        "stats.chrome",
        { rating: state.chromeRating.toFixed(1) },
        "Chrome: ★ {rating}",
      ),
    });
  }

  if (firefoxRatingEl && typeof state.firefoxRating === "number") {
    pending.push({
      el: firefoxRatingEl,
      text: tr(
        "stats.firefox",
        { rating: state.firefoxRating.toFixed(1) },
        "Firefox: ★ {rating}",
      ),
    });
  }

  return pending;
}

function renderStatsBar(state, { isFinal = false } = {}) {
  latestStatsState = state || latestStatsState;
  const statsContainer = document.getElementById("stats");
  if (!statsContainer || statsContainer.hidden) return;

  const pending = buildPendingItems(state);
  const hasAnyStat = pending.length > 0;

  // Update values in place after initial render
  if (statsContainer.classList.contains("is-loaded")) {
    if (!hasAnyStat) return;
    let changed = false;
    for (const { el, text } of pending) {
      if (el.textContent !== text || el.hidden) {
        el.textContent = text;
        el.hidden = false;
        changed = true;
      }
    }
    if (changed) updateStatDividers();
    return;
  }

  const STATS_RESIZE_MS = 450;
  const reduceMotion =
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    document.documentElement.classList.contains("is-booting");

  const measure = () => {
    const cs = getComputedStyle(statsContainer);
    return { width: parseFloat(cs.width), height: parseFloat(cs.height) };
  };

  const animateResize = (mutate, onDone) => {
    const from = measure();
    mutate();
    const to = measure();

    if (
      reduceMotion ||
      (Math.abs(from.width - to.width) < 1 &&
        Math.abs(from.height - to.height) < 1)
    ) {
      onDone();
      return;
    }

    statsContainer.classList.add("is-resizing");
    statsContainer.style.width = `${from.width}px`;
    statsContainer.style.height = `${from.height}px`;
    void statsContainer.offsetWidth;
    statsContainer.style.width = `${to.width}px`;
    statsContainer.style.height = `${to.height}px`;

    setTimeout(() => {
      statsContainer.style.width = "";
      statsContainer.style.height = "";
      statsContainer.classList.remove("is-resizing");
      onDone();
    }, STATS_RESIZE_MS);
  };

  if (hasAnyStat) {
    animateResize(
      () => {
        for (const { el, text } of pending) {
          el.textContent = text;
          el.hidden = false;
        }
        statsContainer.removeAttribute("aria-busy");
        statsContainer.classList.add("is-swapping");
        statsContainer.classList.remove("is-loading");
        updateStatDividers();
      },
      () => {
        updateStatDividers();
        statsContainer.classList.add("is-loaded");
        setTimeout(
          () => statsContainer.classList.remove("is-swapping"),
          reduceMotion ? 0 : 350,
        );
      },
    );
  } else if (isFinal) {
    statsContainer.removeAttribute("aria-busy");
    const gap = parseFloat(
      getComputedStyle(statsContainer.parentElement).rowGap || "0",
    );
    statsContainer.classList.add("is-resizing");
    statsContainer.style.height = `${statsContainer.offsetHeight}px`;
    void statsContainer.offsetWidth;
    statsContainer.classList.add("is-empty");
    statsContainer.style.height = "0px";
    statsContainer.style.minHeight = "0px";
    statsContainer.style.paddingTop = "0px";
    statsContainer.style.paddingBottom = "0px";
    statsContainer.style.borderWidth = "0px";
    statsContainer.style.marginTop = `${-gap}px`;
    statsContainer.style.marginBottom = "0px";
    setTimeout(
      () => {
        statsContainer.hidden = true;
        statsContainer.removeAttribute("style");
        statsContainer.classList.remove("is-resizing", "is-loading");
      },
      reduceMotion ? 0 : STATS_RESIZE_MS,
    );
  }
}

async function loadAllStats() {
  const statsContainer = document.getElementById("stats");
  let state = readCachedStats() || {};

  if (state.version) {
    setVersionText(state.version);
  }

  // Render cached stats immediately while refreshing in the background
  const hasCachedRender =
    statsContainer &&
    !statsContainer.hidden &&
    buildPendingItems(state).length > 0;
  if (hasCachedRender) {
    renderStatsBar(state);
  }

  const refreshLive = async () => {
    const [snapshot, github, chrome, firefox] = await Promise.all([
      fetchSnapshotStats(),
      fetchGitHubStats(),
      fetchChromeStats(),
      fetchFirefoxStats(),
    ]);

    state = mergeStatsState(state, snapshot);
    state = mergeStatsState(state, {
      version: github.version,
      ghDownloads: github.downloads,
      ghStars: github.stars,
      chromeUsers: chrome.users,
      chromeDownloads: chrome.downloads,
      chromeRating: chrome.rating,
      firefoxUsers: firefox.users,
      firefoxDownloads: firefox.downloads,
      firefoxRating: firefox.rating,
    });

    if (state.version) setVersionText(state.version);

    const needsChromeUsersRetry = state.chromeUsers === null || state.chromeUsers === undefined;
    const needsChromeRatingRetry = state.chromeRating === null || state.chromeRating === undefined;
    const needsFirefoxUsersRetry = state.firefoxUsers === null || state.firefoxUsers === undefined;
    const needsFirefoxRatingRetry = state.firefoxRating === null || state.firefoxRating === undefined;
    const hasMissingStoreStat =
      needsChromeUsersRetry ||
      needsChromeRatingRetry ||
      needsFirefoxUsersRetry ||
      needsFirefoxRatingRetry;

    if (!hasMissingStoreStat || hasCachedRender) {
      renderStatsBar(state, { isFinal: !hasMissingStoreStat });
    }

    if (hasMissingStoreStat) {
      // Retry missing store stats
      await wait(650);
      const [rChromeUsers, rChromeRating, rFirefoxUsers, rFirefoxRating] =
        await Promise.all([
          needsChromeUsersRetry ? fetchChromeUsersOnce(4500) : null,
          needsChromeRatingRetry ? fetchChromeRatingOnce(4500) : null,
          needsFirefoxUsersRetry ? fetchFirefoxUsersBackup(4500) : null,
          needsFirefoxRatingRetry ? fetchFirefoxRatingBackup(4500) : null,
        ]);

      state = mergeStatsState(state, {
        chromeUsers: rChromeUsers,
        chromeDownloads: rChromeUsers,
        chromeRating: rChromeRating,
        firefoxUsers: rFirefoxUsers,
        firefoxDownloads:
          rFirefoxUsers !== null ? rFirefoxUsers : null,
        firefoxRating: rFirefoxRating,
      });
    }

    renderStatsBar(state, { isFinal: true });

    if (buildPendingItems(state).length > 0 || state.version) {
      writeCachedStats(state);
    }
  };

  // Do not block initial reveal if cached stats are already visible
  const livePromise = refreshLive();
  if (hasCachedRender) {
    return;
  }
  await livePromise;
}

// ---------- Privacy policy "last updated" date ----------
// Uses the latest commit on the `page` branch (any file, not just the policy).
const LAST_UPDATED_CACHE_KEY = "cerolingo:page-last-commit";
const LAST_UPDATED_CACHE_MS = 10 * 60 * 1000;

async function fetchPageLastCommitDate() {
  try {
    const cached = JSON.parse(
      sessionStorage.getItem(LAST_UPDATED_CACHE_KEY) || "null",
    );
    if (cached && Date.now() - cached.at < LAST_UPDATED_CACHE_MS) {
      return cached.date;
    }
  } catch {
    /* storage unavailable: just fetch */
  }

  const commits = await fetchJson(
    `https://api.github.com/repos/${GITHUB_REPO}/commits?sha=page&per_page=1`,
  );
  const commit = Array.isArray(commits) ? commits[0] : null;
  const date =
    commit?.commit?.committer?.date || commit?.commit?.author?.date || null;
  if (!date) throw new Error("No commit date");

  try {
    sessionStorage.setItem(
      LAST_UPDATED_CACHE_KEY,
      JSON.stringify({ date, at: Date.now() }),
    );
  } catch {
    /* ignore */
  }
  return date;
}

async function loadLastUpdated() {
  const wrapper = document.getElementById("last-updated");
  const dateEl = document.getElementById("last-updated-date");
  if (!wrapper || !dateEl) return;

  const [commitRes, tzRes] = await Promise.allSettled([
    fetchPageLastCommitDate(),
    fetchVisitorTimeZone(),
  ]);

  const iso =
    (commitRes.status === "fulfilled" && commitRes.value) ||
    dateEl.dataset.fallback ||
    "";
  const timeZone =
    (tzRes.status === "fulfilled" && tzRes.value) ||
    Intl.DateTimeFormat().resolvedOptions().timeZone;

  if (iso) {
    const date = new Date(iso);
    const time = document.createElement("time");
    time.dateTime = iso;
    time.textContent = formatTimestamp(date, timeZone);
    dateEl.replaceChildren(time);
    latestTimeZone = timeZone;
    dateEl.title = tr(
      "privacy.timeZoneTitle",
      { tz: timeZone },
      "Time zone: {tz}",
    );
  } else {
    dateEl.textContent = tr("privacy.seeHistory", null, "see history on GitHub");
  }
  wrapper.removeAttribute("aria-busy");
  dateEl.classList.add("is-ready");
}

function formatTimestamp(date, timeZone) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hourCycle: "h23",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).formatToParts(date);
  } catch {
    return formatTimestamp(date, undefined);
  }
  const p = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${p.hour}:${p.minute}:${p.second} ${p.day}.${p.month}.${p.year}`;
}

const TZ_CACHE_KEY = "cerolingo:visitor-tz";

async function fetchVisitorTimeZone() {
  try {
    const cached = sessionStorage.getItem(TZ_CACHE_KEY);
    if (cached) return cached;
  } catch {
    /* ignore */
  }

  const lookups = [
    () => fetchJson("https://ipapi.co/json/", 2500).then((d) => d.timezone),
    () =>
      fetchJson("https://get.geojs.io/v1/ip/geo.json", 2500).then(
        (d) => d.timezone,
      ),
  ];

  for (const lookup of lookups) {
    try {
      const tz = await lookup();
      if (typeof tz === "string" && tz.includes("/")) {
        try {
          sessionStorage.setItem(TZ_CACHE_KEY, tz);
        } catch {
          /* ignore */
        }
        return tz;
      }
    } catch {
      /* try the next provider */
    }
  }
  throw new Error("IP time zone lookup failed");
}

// ---------- Loading screen ----------
const LOADER_MIN_MS = 320;
const LOADER_MAX_MS = 1400;
const LOADER_EXIT_MS = 360;
const loaderStart = performance.now();

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setLoaderProgress(value) {
  const loader = document.getElementById("loader");
  if (loader) loader.style.setProperty("--progress", String(value));
}

function trackLoadTasks(tasks) {
  let done = 0;
  const bump = () => {
    done += 1;
    setLoaderProgress(0.12 + (done / tasks.length) * 0.78);
  };
  return Promise.allSettled(tasks.map((t) => Promise.resolve(t).finally(bump)));
}

async function hideLoader() {
  const root = document.documentElement;
  const loader = document.getElementById("loader");
  if (!loader || !root.classList.contains("is-booting")) {
    root.classList.remove("is-booting");
    return;
  }

  const elapsed = performance.now() - loaderStart;
  if (elapsed < LOADER_MIN_MS) await wait(LOADER_MIN_MS - elapsed);

  setLoaderProgress(1);
  await wait(160);

  loader.classList.add("is-leaving");
  loader.setAttribute("aria-hidden", "true");
  root.classList.remove("is-booting");
  await wait(LOADER_EXIT_MS);
  loader.remove();
}

function setupScrollReveal() {
  const targets = Array.from(document.querySelectorAll("[data-reveal]"));
  if (targets.length === 0) return;

  const reduced = window.matchMedia?.(
    "(prefers-reduced-motion: reduce)",
  )?.matches;
  if (reduced || typeof IntersectionObserver !== "function") {
    targets.forEach((el) => el.classList.add("is-revealed"));
    return;
  }

  document.documentElement.classList.add("has-reveal");
  const revealNow = (el) => {
    const rect = el.getBoundingClientRect();
    return rect.top < window.innerHeight * 0.96;
  };

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-revealed");
          observer.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.06, rootMargin: "0px 0px -24px 0px" },
  );

  for (const el of targets) {
    if (revealNow(el)) {
      el.classList.add("is-revealed");
    } else {
      observer.observe(el);
    }
  }
}

function setupScrollCue() {
  const cueWrap = document.getElementById("scroll-cue-wrap");
  const target =
    document.getElementById("demo") ||
    document.getElementById("why") ||
    document.getElementById("faq");
  if (!cueWrap || !target) return;

  const update = () => {
    const targetTop = target.getBoundingClientRect().top;
    const isTargetVisible = targetTop <= window.innerHeight - 36;
    cueWrap.classList.toggle("is-hidden", isTargetVisible);
  };

  window.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update, { passive: true });
  update();
}

window.addEventListener("cerolingo:localechange", () => {
  if (Object.keys(latestStatsState).length > 0) {
    renderStatsBar(latestStatsState);
  }
  const dateEl = document.getElementById("last-updated-date");
  if (dateEl && latestTimeZone) {
    dateEl.title = tr(
      "privacy.timeZoneTitle",
      { tz: latestTimeZone },
      "Time zone: {tz}",
    );
  }
});

function formatVideoTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function setupVideoPlayer() {
  const player = document.querySelector(".video-player");
  const video = document.getElementById("demo-video");
  if (!player || !video) return;

  const stage = player.querySelector(".vp-stage");
  const bigPlay = player.querySelector(".vp-big-play");
  const playBtn = player.querySelector(".vp-play");
  const muteBtn = player.querySelector(".vp-mute");
  const fsBtn = player.querySelector(".vp-fullscreen");
  const timeEl = player.querySelector(".vp-time");
  const progressEl = player.querySelector(".vp-progress");
  const tooltipEl = player.querySelector(".vp-tooltip");
  const volumeEl = player.querySelector(".vp-volume");

  const updateLabels = () => {
    const isPlaying = !video.paused && !video.ended;
    player.dataset.state = isPlaying ? "playing" : "paused";
    if (playBtn) {
      playBtn.setAttribute(
        "aria-label",
        isPlaying
          ? tr("demo.pauseAria", null, "Pause video")
          : tr("demo.playAria", null, "Play video"),
      );
    }

    const isMuted = video.muted || video.volume === 0;
    player.dataset.muted = isMuted ? "true" : "false";
    if (muteBtn) {
      muteBtn.setAttribute(
        "aria-label",
        isMuted
          ? tr("demo.unmuteAria", null, "Unmute audio")
          : tr("demo.muteAria", null, "Mute audio"),
      );
    }

    const isFs = document.fullscreenElement === player;
    player.dataset.fullscreen = isFs ? "true" : "false";
    if (fsBtn) {
      fsBtn.setAttribute(
        "aria-label",
        isFs
          ? tr("demo.exitFullscreenAria", null, "Exit fullscreen")
          : tr("demo.fullscreenAria", null, "Enter fullscreen"),
      );
    }
  };

  const updateProgress = () => {
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const cur = video.currentTime || 0;
    const pct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;

    if (progressEl) {
      progressEl.style.setProperty("--progress", `${pct.toFixed(2)}%`);
      progressEl.setAttribute("aria-valuenow", String(Math.round(pct)));
      progressEl.setAttribute("aria-valuetext", formatVideoTime(cur));
      if (dur > 0 && video.buffered && video.buffered.length > 0) {
        const end = video.buffered.end(video.buffered.length - 1);
        const bufPct = Math.min(100, Math.max(0, (end / dur) * 100));
        progressEl.style.setProperty("--buffered", `${bufPct.toFixed(2)}%`);
      }
    }
    if (timeEl) {
      timeEl.textContent = `${formatVideoTime(cur)} / ${formatVideoTime(dur || 18)}`;
    }
  };

  const updateVolumeSlider = () => {
    if (!volumeEl) return;
    const val = video.muted ? 0 : video.volume;
    volumeEl.value = String(val);
    volumeEl.style.setProperty("--vol", `${Math.round(val * 100)}%`);
  };

  const togglePlay = () => {
    if (video.paused || video.ended) {
      if (video.ended) video.currentTime = 0;
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  };

  const toggleMute = () => {
    if (video.muted || video.volume === 0) {
      video.muted = false;
      if (video.volume === 0) video.volume = 0.8;
    } else {
      video.muted = true;
    }
    updateLabels();
    updateVolumeSlider();
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement === player) {
      document.exitFullscreen?.().catch(() => {});
    } else if (player.requestFullscreen) {
      player.requestFullscreen().catch(() => {});
    } else if (typeof video.webkitEnterFullscreen === "function") {
      video.webkitEnterFullscreen();
    }
  };

  const ratioFromClientX = (clientX) => {
    const rect = progressEl.getBoundingClientRect();
    if (!rect.width) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const seekByRatio = (ratio) => {
    if (Number.isFinite(video.duration) && video.duration > 0) {
      video.currentTime = ratio * video.duration;
      updateProgress();
    }
  };

  stage?.addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    togglePlay();
  });
  bigPlay?.addEventListener("click", togglePlay);
  playBtn?.addEventListener("click", togglePlay);
  muteBtn?.addEventListener("click", toggleMute);
  fsBtn?.addEventListener("click", toggleFullscreen);

  volumeEl?.addEventListener("input", () => {
    const v = Number(volumeEl.value);
    video.volume = v;
    video.muted = v === 0;
    updateLabels();
    updateVolumeSlider();
  });

  if (progressEl) {
    let scrubbing = false;
    const syncTip = (ratio) => {
      if (!tooltipEl) return;
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 18;
      tooltipEl.textContent = formatVideoTime(ratio * dur);
      progressEl.style.setProperty(
        "--tip-left",
        `${Math.min(96, Math.max(4, ratio * 100)).toFixed(2)}%`,
      );
    };

    progressEl.addEventListener("pointerdown", (e) => {
      scrubbing = true;
      progressEl.classList.add("is-scrubbing");
      progressEl.setPointerCapture?.(e.pointerId);
      const r = ratioFromClientX(e.clientX);
      seekByRatio(r);
      syncTip(r);
    });
    progressEl.addEventListener("pointermove", (e) => {
      const r = ratioFromClientX(e.clientX);
      syncTip(r);
      if (scrubbing) seekByRatio(r);
    });
    const endScrub = (e) => {
      if (!scrubbing) return;
      scrubbing = false;
      progressEl.classList.remove("is-scrubbing");
      progressEl.releasePointerCapture?.(e.pointerId);
    };
    progressEl.addEventListener("pointerup", endScrub);
    progressEl.addEventListener("pointercancel", endScrub);
  }

  player.addEventListener("keydown", (e) => {
    if (e.target === volumeEl && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      return;
    }
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (e.key === " " || e.key === "k" || e.key === "K") {
      if (e.target.tagName === "BUTTON" && e.key === " ") return;
      e.preventDefault();
      togglePlay();
    } else if (e.key === "m" || e.key === "M") {
      e.preventDefault();
      toggleMute();
    } else if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      toggleFullscreen();
    } else if (e.key === "ArrowLeft" && dur > 0) {
      e.preventDefault();
      video.currentTime = Math.max(0, video.currentTime - 5);
      updateProgress();
    } else if (e.key === "ArrowRight" && dur > 0) {
      e.preventDefault();
      video.currentTime = Math.min(dur, video.currentTime + 5);
      updateProgress();
    } else if (e.key === "Home" && dur > 0) {
      e.preventDefault();
      video.currentTime = 0;
      updateProgress();
    } else if (e.key === "End" && dur > 0) {
      e.preventDefault();
      video.currentTime = dur;
      updateProgress();
    }
  });

  ["loadedmetadata", "durationchange", "timeupdate", "seeking", "seeked", "progress"].forEach((ev) => {
    video.addEventListener(ev, updateProgress);
  });
  ["play", "pause", "ended"].forEach((ev) => {
    video.addEventListener(ev, updateLabels);
  });
  video.addEventListener("volumechange", () => {
    updateLabels();
    updateVolumeSlider();
  });
  document.addEventListener("fullscreenchange", updateLabels);
  window.addEventListener("cerolingo:localechange", updateLabels);

  updateLabels();
  updateProgress();
  updateVolumeSlider();
}

document.addEventListener("DOMContentLoaded", () => {
  setLoaderProgress(0.12);
  setupVideoPlayer();
  setupScrollReveal();
  setupScrollCue();
  updateStatDividers();
  window.addEventListener("resize", updateStatDividers, { passive: true });

  const pageLoaded = new Promise((resolve) => {
    if (document.readyState === "complete") resolve();
    else window.addEventListener("load", resolve, { once: true });
  });
  const fontsReady = document.fonts ? document.fonts.ready : Promise.resolve();
  const i18nReady = window.cerolingoI18n?.ready || Promise.resolve();
  const stats = i18nReady.then(() => loadAllStats());
  const lastUpdated = i18nReady.then(() => loadLastUpdated());

  const tasks = [pageLoaded, fontsReady, i18nReady];
  if (document.getElementById("stats")?.classList.contains("is-loading")) {
    tasks.push(stats);
  }
  if (document.getElementById("last-updated")) tasks.push(lastUpdated);

  Promise.race([trackLoadTasks(tasks), wait(LOADER_MAX_MS)]).then(hideLoader);
});
