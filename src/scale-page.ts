import { sitePath } from "./site-path.ts";
export {};
function element<T extends HTMLElement>(id: string, Type: new () => T): T {
  const result = document.getElementById(id);
  if (!(result instanceof Type)) throw new Error(`Missing ${id}`);
  return result;
}
const session = location.hash.slice(1);
if (!/^[0-9a-f-]{36}$/.test(session))
  throw new Error("Open this example from the cluster control panel.");
const form = element("traffic-form", HTMLFormElement),
  start = element("traffic-start", HTMLButtonElement),
  stop = element("traffic-stop", HTMLButtonElement);
const concurrency = element("traffic-concurrency", HTMLInputElement),
  work = element("traffic-work", HTMLInputElement),
  status = element("traffic-status", HTMLParagraphElement);
const grid = element("tile-grid", HTMLDivElement),
  workers = element("render-workers", HTMLDivElement);
let run: AbortController | undefined;
let completed = 0,
  errors = 0,
  retries = 0,
  latency = 0,
  started = 0;
const counts = new Map<string, number>(),
  urls: string[] = [];
function stats() {
  for (const [id, value] of Object.entries({
    "traffic-completed": completed,
    "traffic-errors": errors,
    "traffic-retries": retries,
    "traffic-rate": started
      ? (completed / Math.max(1, (performance.now() - started) / 1000)).toFixed(
          2,
        )
      : "0",
    "traffic-latency": completed ? Math.round(latency / completed) : 0,
  }))
    element(id, HTMLElement).textContent = String(value);
  workers.replaceChildren(
    ...[...counts].map(([node, count]) => {
      const item = document.createElement("span");
      item.textContent = `${node}: ${count} tiles`;
      return item;
    }),
  );
}
async function lane(controller: AbortController) {
  while (!controller.signal.aborted) {
    const began = performance.now();
    try {
      const response = await fetch(
        sitePath(
          `/apps/${session}/renderer/api/tile?seed=${Math.floor(Math.random() * 1000000)}&work=${work.value}`,
        ),
        {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(45000),
          ]),
          cache: "no-store",
        },
      );
      if (!response.ok) throw new Error(await response.text());
      if (!response.headers.get("content-type")?.startsWith("image/png"))
        throw new Error("The replica did not return a tile");
      const bytes = await response.blob();
      if (controller.signal.aborted) break;
      const node = response.headers.get("x-render-node") || "unknown node";
      const pod = response.headers.get("x-render-pod") || "";
      const elapsed = performance.now() - began;
      completed++;
      latency += elapsed;
      retries += Number(response.headers.get("x-render-retries") || 0);
      counts.set(node, (counts.get(node) ?? 0) + 1);
      const figure = document.createElement("figure"),
        image = document.createElement("img"),
        caption = document.createElement("figcaption");
      const url = URL.createObjectURL(bytes);
      urls.unshift(url);
      image.src = url;
      image.alt = `Fractal rendered on ${node}`;
      image.width = 192;
      image.height = 128;
      caption.textContent = `${node} · ${Math.round(elapsed)} ms`;
      figure.title = pod;
      figure.append(image, caption);
      grid.prepend(figure);
      if (urls.length > 36) {
        const old = urls.pop();
        if (old) URL.revokeObjectURL(old);
        grid.lastElementChild?.remove();
      }
      status.textContent =
        "Rendering. Close a worker tab to test continued service.";
    } catch (error) {
      if (controller.signal.aborted) break;
      errors++;
      status.textContent = String(error);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    if (run === controller) stats();
  }
}
form.onsubmit = (event) => {
  event.preventDefault();
  if (run) return;
  if (!form.reportValidity()) return;
  completed = errors = retries = latency = 0;
  counts.clear();
  started = performance.now();
  for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  grid.replaceChildren();
  stats();
  const controller = new AbortController();
  run = controller;
  start.disabled = true;
  stop.disabled = false;
  concurrency.disabled = work.disabled = true;
  for (let i = 0; i < Number(concurrency.value); i++) void lane(controller);
};
stop.onclick = () => {
  run?.abort();
  run = undefined;
  start.disabled = false;
  stop.disabled = true;
  concurrency.disabled = work.disabled = false;
  status.textContent = "Traffic stopped.";
};
window.addEventListener("pagehide", () => {
  run?.abort();
  for (const url of urls) URL.revokeObjectURL(url);
});
