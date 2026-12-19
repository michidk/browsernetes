import { sitePath } from "./site-path.ts";
import type { Cluster } from "./cluster.ts";
import { rendererManifest, rendererTargets } from "./scaling.ts";
export function scalingPanel(current: () => Cluster | undefined) {
  const form = document.querySelector("#scaling-form");
  const replicas = document.querySelector("#scale-replicas");
  const apply = document.querySelector("#scale-apply");
  const link = document.querySelector("#scale-open");
  const status = document.querySelector("#scale-status");
  if (
    !(form instanceof HTMLFormElement) ||
    !(replicas instanceof HTMLInputElement) ||
    !(apply instanceof HTMLButtonElement) ||
    !(link instanceof HTMLAnchorElement) ||
    !(status instanceof HTMLParagraphElement)
  )
    throw new Error("Missing rendering controls");
  let busy = false,
    deployed = false,
    failure = "";
  let generation = 0;
  const render = () => {
    const cluster = current();
    apply.disabled =
      busy ||
      !cluster?.views.some((v) => v.role === "worker" && v.phase === "ready");
    apply.textContent = busy ? "Deploying…" : "Apply replicas";
    const ready = cluster ? rendererTargets(cluster).length : 0;
    status.textContent =
      failure ||
      (deployed
        ? `${ready} rendering replica${ready === 1 ? "" : "s"} ready. One replica per worker; extra replicas wait for capacity.`
        : "Independent image tiles, distributed across workers. No database required.");
    status.classList.toggle("error", !!failure);
    link.href = sitePath(`/scale.html#${cluster?.session ?? ""}`);
    link.setAttribute("aria-disabled", String(!ready));
    link.tabIndex = ready ? 0 : -1;
    link.onclick = (event) => {
      if (!ready) event.preventDefault();
    };
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const cluster = current();
    if (!cluster || busy) return;
    const manifest = rendererManifest(Number(replicas.value));
    const operation = ++generation;
    busy = true;
    failure = "";
    render();
    try {
      for (const [index, node] of cluster.nodes.entries()) {
        if (
          cluster.views[index]?.role !== "worker" ||
          cluster.views[index]?.phase !== "ready"
        )
          continue;
        for (const name of ["pause", "guestbook"] as const) {
          const result = await node.image(name);
          if (result.exitCode !== 0)
            throw new Error(result.stderr || result.stdout);
          if (cluster !== current()) return;
        }
      }
      await cluster.deploy(manifest);
      if (cluster !== current()) return;
      deployed = true;
      await cluster.resources();
    } catch (error) {
      if (cluster === current()) failure = String(error);
    } finally {
      if (operation === generation) {
        busy = false;
        render();
      }
    }
  };
  return {
    render,
    reset() {
      generation++;
      deployed = false;
      failure = "";
      busy = false;
      render();
    },
  };
}
