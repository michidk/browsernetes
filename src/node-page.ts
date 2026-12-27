import { keepAwake } from "./wake-lock.ts";
import { createTerminal } from "./terminal.ts";
import { Command, Result, NodeTabControl } from "./protocol.ts";
import { nodeOverview } from "./node-overview.ts";
import { MAX_NODES } from "./config.ts";
const [nonce, index] = location.hash.slice(1).split(":");
const title = document.querySelector("h1");
const status = document.querySelector("#node-status");
const target = document.querySelector("#terminal");
if (
  !nonce ||
  !/^[0-9a-f-]{36}$/.test(nonce) ||
  !index ||
  !/^[1-5]$/.test(index) ||
  Number(index) >= MAX_NODES ||
  !window.opener ||
  !title ||
  !status ||
  !(target instanceof HTMLElement)
) {
  if (status)
    status.textContent =
      "Open a worker with Add worker tab in the cluster control panel.";
  throw new Error("Open this worker from the cluster control panel.");
}
keepAwake();
title.textContent = `worker-${index}`;
document.title = `worker-${index} · Browsernetes`;
const renderOverview = nodeOverview(`worker-${index}`);
// A worker opened from another worker tab talks to that tab's control panel.
const control: Window | null = window.opener.location.pathname.endsWith(
  "/node.html",
)
  ? window.opener.opener
  : window.opener;
document
  .getElementById("open-control")
  ?.addEventListener("click", () => control?.focus());
document.getElementById("add-worker")?.addEventListener("click", () => {
  // Open the tab here, inside the click, so the popup blocker allows it.
  const blank = window.open("", "_blank");
  if (!blank) return;
  if (!control || control.closed || !control.addWorkerTab) blank.close();
  else control.addWorkerTab(blank);
});
const terminal = createTerminal(target);
const pane = target.closest<HTMLElement>(".node-terminal");
const logHost = document.querySelector("#node-logs");
const logs =
  logHost instanceof HTMLElement ? createTerminal(logHost) : undefined;
if (logs) {
  logs.options.disableStdin = true;
  logs.options.cursorBlink = false;
  logs.options.convertEol = true;
  logs.write("\x1b[?25l");
}
const show = (view: string) => {
  if (!pane) return;
  pane.dataset.view = view;
  for (const button of pane.querySelectorAll<HTMLElement>("[data-show]"))
    button.setAttribute("aria-pressed", String(button.dataset.show === view));
  if (view === "shell") terminal.focus();
};
pane?.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLElement>(
    "[data-show],[data-command]",
  );
  if (button?.dataset.show) show(button.dataset.show);
  if (button?.dataset.command) {
    show("shell");
    worker.postMessage({ kind: "input", text: `${button.dataset.command}\r` });
  }
});
const worker = new Worker(new URL("./node.worker.js", import.meta.url), {
  type: "module",
});
let port: MessagePort | undefined;
terminal.onData((text) => worker.postMessage({ kind: "input", text }));
terminal.onResize(({ cols, rows }) =>
  worker.postMessage({ kind: "resize", cols, rows }),
);
worker.onmessage = ({ data }: MessageEvent<unknown>) => {
  const parsed = Result.safeParse(data);
  if (!parsed.success) return;
  const message = parsed.data;
  if (message.kind === "output") terminal.write(message.bytes);
  if (message.kind === "log") logs?.write(message.text);
  if (message.kind === "booted") {
    status.textContent = "Linux running. Joining Kubernetes…";
    worker.postMessage({
      kind: "terminal",
      id: -1,
      cols: terminal.cols,
      rows: terminal.rows,
    });
  }
  if (message.kind === "exit") status.textContent = message.reason;
  port?.postMessage(message, message.kind === "route" ? [message.port] : []);
};
worker.onerror = (event) =>
  port?.postMessage({ kind: "exit", reason: event.message });
const connect = (event: MessageEvent<unknown>) => {
  if (
    event.source !== control ||
    event.origin !== location.origin ||
    !event.data ||
    typeof event.data !== "object" ||
    !("nonce" in event.data) ||
    event.data.nonce !== nonce ||
    !("kind" in event.data) ||
    event.data.kind !== "node-port" ||
    !event.ports[0] ||
    port
  )
    return;
  port = event.ports[0];
  port.onmessage = ({ data }: MessageEvent<unknown>) => {
    const control = NodeTabControl.safeParse(data);
    if (control.success) {
      if (control.data.kind === "node-status") {
        status.textContent = control.data.text;
      } else if (control.data.kind === "node-snapshot") {
        renderOverview(control.data);
      } else if (control.data.kind === "terminate") {
        worker.terminate();
        window.close();
      }
      return;
    }
    const parsed = Command.safeParse(data);
    if (!parsed.success) return;
    worker.postMessage(
      parsed.data,
      parsed.data.kind === "accept" || parsed.data.kind === "socket"
        ? [parsed.data.port]
        : [],
    );
  };
  window.removeEventListener("message", connect);
};
window.addEventListener("message", connect);
control?.postMessage(nonce, location.origin);
window.addEventListener("pagehide", () => {
  worker.terminate();
  port?.postMessage({ kind: "exit", reason: "Worker tab closed" });
  port?.close();
});
