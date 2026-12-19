(async () => {
  if (!("serviceWorker" in navigator)) return;
  const base = new URL("./", document.currentScript.src);
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!crossOriginIsolated && !reloading) { reloading = true; location.reload(); }
  });
  try {
    await navigator.serviceWorker.register(new URL("sw.js", base), { scope: base.pathname, type: "module", updateViaCache: "none" });
    await navigator.serviceWorker.ready;
    if (!crossOriginIsolated && navigator.serviceWorker.controller && !reloading) {
      reloading = true; location.reload();
    }
  } catch (error) { console.error("Browsernetes isolation setup failed", error); }
})();
