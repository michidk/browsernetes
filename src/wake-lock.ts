export function wakeLockControl(host: HTMLElement) {
  const label = document.createElement("label");
  label.className = "wake-control";
  const input = document.createElement("input");
  input.type = "checkbox";
  const text = document.createElement("span");
  const status = document.createElement("small");
  status.setAttribute("role", "status");
  text.textContent = "Keep screen awake";
  label.append(input, text);
  host.append(label, status);
  let lock: WakeLockSentinel | undefined;
  let generation = 0;
  const supported = "wakeLock" in navigator;
  input.disabled = !supported;
  status.textContent = supported
    ? "Prevents screen sleep while this page is visible."
    : "Screen wake lock is unavailable in this browser.";
  const acquire = async () => {
    const run = ++generation;
    if (!input.checked || document.visibilityState !== "visible") return;
    try {
      const next = await navigator.wakeLock.request("screen");
      if (
        run !== generation ||
        !input.checked ||
        document.visibilityState !== "visible"
      ) {
        await next.release();
        return;
      }
      lock = next;
      status.textContent =
        "Screen wake lock active. Background tabs may still be suspended.";
      next.addEventListener("release", () => {
        if (lock !== next) return;
        lock = undefined;
        status.textContent = input.checked
          ? "Wake lock released. Return to this tab to reacquire it."
          : "Screen may sleep.";
      });
    } catch (error) {
      if (run !== generation || !input.checked) return;
      status.textContent = `Wake lock unavailable: ${String(error)}`;
    }
  };
  input.onchange = () => {
    generation++;
    if (input.checked) void acquire();
    else {
      void lock?.release();
      lock = undefined;
      status.textContent = "Screen may sleep.";
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (!lock && input.checked && document.visibilityState === "visible")
      void acquire();
  });
  window.addEventListener("pagehide", () => {
    generation++;
    void lock?.release();
  });
}
