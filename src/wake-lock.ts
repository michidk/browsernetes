// Keeps the screen awake while the page is visible; browsers drop the lock when it is hidden.
export function keepAwake() {
  if (!("wakeLock" in navigator)) return;
  let lock: WakeLockSentinel | undefined;
  const acquire = () => {
    if (lock || document.visibilityState !== "visible") return;
    navigator.wakeLock.request("screen").then(
      (next) => {
        lock = next;
        next.addEventListener("release", () => {
          if (lock === next) lock = undefined;
        });
      },
      () => {},
    );
  };
  acquire();
  document.addEventListener("visibilitychange", acquire);
  window.addEventListener("pagehide", () => void lock?.release());
}
