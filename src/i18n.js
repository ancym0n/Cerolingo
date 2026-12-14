function t(key, substitutions = null, fallback = "") {
  if (typeof chrome !== "undefined" && chrome.i18n?.getMessage) {
    const subs =
      substitutions == null
        ? undefined
        : Array.isArray(substitutions)
          ? substitutions.map(String)
          : String(substitutions);
    const msg = chrome.i18n.getMessage(key, subs);
    if (msg) return msg;
  }

  let out = fallback || key;
  if (substitutions != null) {
    const list = Array.isArray(substitutions) ? substitutions : [substitutions];
    list.forEach((val, idx) => {
      out = out.replaceAll(`$${idx + 1}`, String(val));
    });
  }
  return out;
}

function applyI18n(root = document) {
  if (typeof chrome !== "undefined" && chrome.i18n?.getUILanguage) {
    const uiLang = chrome.i18n.getUILanguage();
    if (uiLang) document.documentElement.lang = uiLang;
  }

  root.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (!key) return;
    const msg = t(key, null, "");
    if (msg && msg !== key) {
      el.textContent = msg;
    }
  });

  root.querySelectorAll("[data-i18n-attr]").forEach((el) => {
    const raw = el.getAttribute("data-i18n-attr") || "";
    raw.split(",").forEach((pair) => {
      const [attr, key] = pair.split(":").map((s) => s.trim());
      if (!attr || !key) return;
      const msg = t(key, null, "");
      if (msg && msg !== key) {
        el.setAttribute(attr, msg);
      }
    });
  });
}
