(() => {
  const DEFAULT_LOCALE = "en";
  const SUPPORTED_LOCALES = ["en"];
  const STORAGE_KEY = "cerolingo:lang";

  const scriptSrc = document.currentScript?.src || window.location.href;
  const localesBaseUrl = new URL("../locales/", scriptSrc);

  let currentLocale = DEFAULT_LOCALE;
  let messages = {};
  let baseMessages = {};

  function normalizeLocale(raw) {
    if (typeof raw !== "string") return null;
    const lower = raw.trim().toLowerCase().replace(/_/g, "-");
    if (!lower) return null;
    if (SUPPORTED_LOCALES.includes(lower)) return lower;
    const base = lower.split("-")[0];
    if (SUPPORTED_LOCALES.includes(base)) return base;
    return null;
  }

  function detectLocale() {
    try {
      const param = new URLSearchParams(window.location.search).get("lang");
      const fromParam = normalizeLocale(param);
      if (fromParam) return fromParam;
    } catch {}

    try {
      const fromStorage = normalizeLocale(localStorage.getItem(STORAGE_KEY));
      if (fromStorage) return fromStorage;
    } catch {}

    const navLangs = Array.isArray(navigator.languages)
      ? navigator.languages
      : [navigator.language];
    for (const candidate of navLangs) {
      const matched = normalizeLocale(candidate);
      if (matched) return matched;
    }
    return DEFAULT_LOCALE;
  }

  function getPath(obj, key) {
    if (!obj || typeof key !== "string") return undefined;
    return key.split(".").reduce((acc, part) => {
      if (acc == null) return undefined;
      return acc[part];
    }, obj);
  }

  function interpolate(template, params) {
    if (typeof template !== "string" || !params) return template;
    return template.replace(/\{(\w+)\}/g, (_, name) =>
      params[name] !== undefined && params[name] !== null
        ? String(params[name])
        : `{${name}}`,
    );
  }

  function t(key, params = null, fallback = "") {
    const raw = getPath(messages, key) ?? getPath(baseMessages, key);
    if (typeof raw === "string") {
      return interpolate(raw, params);
    }
    return interpolate(fallback || key, params);
  }

  async function fetchLocale(locale) {
    const url = new URL(`${locale}.json`, localesBaseUrl);
    const res = await fetch(url.toString());
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  function applyTranslations(root = document) {
    document.documentElement.lang = currentLocale;

    const titleKey = document.documentElement.getAttribute("data-i18n-title");
    if (titleKey) {
      const translatedTitle = t(titleKey, null, "");
      if (translatedTitle && translatedTitle !== titleKey) {
        document.title = translatedTitle;
      }
    }

    root.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      const val = getPath(messages, key) ?? getPath(baseMessages, key);
      if (typeof val === "string") {
        el.textContent = val;
      }
    });

    root.querySelectorAll("[data-i18n-html]").forEach((el) => {
      const key = el.getAttribute("data-i18n-html");
      const val = getPath(messages, key) ?? getPath(baseMessages, key);
      if (typeof val === "string") {
        el.innerHTML = val;
      }
    });

    root.querySelectorAll("[data-i18n-attr]").forEach((el) => {
      const raw = el.getAttribute("data-i18n-attr") || "";
      raw.split(",").forEach((pair) => {
        const [attr, key] = pair.split(":").map((s) => s.trim());
        if (!attr || !key) return;
        const val = getPath(messages, key) ?? getPath(baseMessages, key);
        if (typeof val === "string") {
          el.setAttribute(attr, val);
        }
      });
    });
  }

  async function loadLocale(locale, persist = false) {
    const target = normalizeLocale(locale) || DEFAULT_LOCALE;
    currentLocale = target;

    try {
      if (!Object.keys(baseMessages).length) {
        baseMessages = await fetchLocale(DEFAULT_LOCALE);
      }
      messages =
        target === DEFAULT_LOCALE
          ? baseMessages
          : await fetchLocale(target).catch(() => baseMessages);
    } catch {
      messages = baseMessages;
    }

    if (persist) {
      try {
        localStorage.setItem(STORAGE_KEY, currentLocale);
      } catch {}
    }

    if (document.readyState === "loading") {
      await new Promise((resolve) =>
        document.addEventListener("DOMContentLoaded", resolve, { once: true }),
      );
    }

    applyTranslations();
    window.dispatchEvent(
      new CustomEvent("cerolingo:localechange", {
        detail: { locale: currentLocale },
      }),
    );
    return currentLocale;
  }

  const ready = loadLocale(detectLocale(), false);

  window.cerolingoI18n = {
    SUPPORTED_LOCALES,
    ready,
    t,
    getLocale: () => currentLocale,
    setLocale: (locale) => loadLocale(locale, true),
    applyTranslations,
  };
})();
