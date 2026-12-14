document.addEventListener("DOMContentLoaded", () => {
  if (typeof applyI18n === "function") {
    applyI18n();
  }

  const versionElement = document.getElementById("version");
  if (!versionElement) return;

  const { version } = chrome.runtime.getManifest();
  versionElement.textContent = `v${version}`;
});
