import { sitePath } from "./site-path.ts";
import type { Cluster } from "./cluster.ts";
import {
  initializeVotingDatabase,
  votingBatchScript,
  votingDatabase,
  votingManifest,
  votingNamespace,
} from "./voting.ts";

export function votingPanel(
  current: () => Cluster | undefined,
  registered: () => void,
) {
  const form = document.querySelector("#voting-form"),
    replicas = document.querySelector("#voting-replicas"),
    install = document.querySelector("#voting-install"),
    batch = document.querySelector("#voting-batch"),
    preview = document.querySelector("#voting-manifest"),
    status = document.querySelector("#voting-status"),
    vote = document.querySelector("#voting-open"),
    results = document.querySelector("#voting-results");
  if (
    !(form instanceof HTMLFormElement) ||
    !(replicas instanceof HTMLInputElement) ||
    !(install instanceof HTMLButtonElement) ||
    !(batch instanceof HTMLButtonElement) ||
    !(preview instanceof HTMLButtonElement) ||
    !(status instanceof HTMLParagraphElement) ||
    !(vote instanceof HTMLAnchorElement) ||
    !(results instanceof HTMLAnchorElement)
  )
    throw new Error("Missing voting controls");
  let busy = false,
    message = "",
    generation = 0;
  const render = () => {
    const cluster = current();
    const workerCount =
      cluster?.views.filter((n) => n.role === "worker" && n.phase === "ready")
        .length ?? 0;
    const database = cluster && votingDatabase(cluster);
    const available = !!database && workerCount >= 1;
    install.disabled = busy || !available;
    install.textContent = busy ? "Working…" : "Deploy voting app";
    preview.disabled = !database;
    const pods =
      cluster?.pods.filter((p) => p.namespace === votingNamespace) ?? [];
    batch.disabled =
      busy ||
      !pods.some((p) => p.name === "redis" && p.ready) ||
      !pods.some(
        (p) =>
          p.labels.app === "voting-worker" &&
          p.ready &&
          cluster?.views.some((n) => n.name === p.node && n.phase === "ready"),
      );
    for (const [link, pod, service] of [
      [vote, "vote", "custom-voting-vote"],
      [results, "result", "custom-voting-result"],
    ] as const) {
      const ready =
        pods.some((p) => p.name === pod && p.ready) &&
        cluster?.views[0]?.phase === "ready";
      link.href = sitePath(
        `/apps/${cluster?.session ?? "stopped"}/${service}/`,
      );
      link.setAttribute("aria-disabled", String(!ready));
      link.tabIndex = ready ? 0 : -1;
      link.onclick = (e) => {
        if (!ready) e.preventDefault();
      };
    }
    const ready = pods.filter(
      (p) =>
        p.labels.app === "voting-worker" &&
        p.ready &&
        cluster?.views.some((n) => n.name === p.node && n.phase === "ready"),
    ).length;
    status.textContent =
      message ||
      (!available
        ? "Install the demo apps and add worker tabs first. Two workers demonstrate failover."
        : pods.length
          ? `${ready} voting worker${ready === 1 ? "" : "s"} ready. One per worker node.`
          : "Deploy, queue votes, then close a worker tab. Other workers keep processing.");
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    const cluster = current(),
      database = cluster && votingDatabase(cluster);
    if (!cluster || !database || busy) return;
    const manifest = votingManifest(database.address, Number(replicas.value));
    const run = ++generation;
    busy = true;
    message = "Preparing voting images…";
    render();
    try {
      for (const [index, node] of cluster.nodes.entries()) {
        if (cluster.views[index]?.phase !== "ready") continue;
        const names =
          index === 0
            ? (["pause", "votingRedis", "votingVote", "votingResult"] as const)
            : (["pause", "votingWorker"] as const);
        for (const name of names) {
          message = `Preparing ${name} on ${cluster.views[index]?.name}…`;
          render();
          const result = await node.image(name);
          if (cluster !== current()) return;
          if (result.exitCode !== 0)
            throw new Error(result.stderr || result.stdout);
        }
      }
      message = "Starting the voting app…";
      render();
      await cluster.run(0, initializeVotingDatabase());
      if (cluster !== current()) return;
      await cluster.deploy(manifest);
      if (cluster !== current()) return;
      registered();
      await cluster.resources();
      if (cluster !== current()) return;
      message = "";
    } catch (error) {
      if (cluster === current()) message = String(error);
    } finally {
      if (run === generation) {
        busy = false;
        render();
      }
    }
  };
  batch.onclick = async () => {
    const cluster = current();
    if (!cluster || busy) return;
    const run = ++generation;
    busy = true;
    message = "Queueing 100 votes…";
    render();
    try {
      await cluster.run(0, votingBatchScript(crypto.randomUUID()));
      if (cluster === current())
        message =
          "100 votes queued, split evenly between Cats and Dogs. Open results or inspect worker logs in Headlamp.";
    } catch (error) {
      if (cluster === current()) message = String(error);
    } finally {
      if (run === generation) {
        busy = false;
        render();
      }
    }
  };
  preview.onclick = () => {
    const cluster = current(),
      database = cluster && votingDatabase(cluster);
    const field = document.querySelector("#manifest-input"),
      panel = document.querySelector("details.deployment-panel");
    if (
      !database ||
      !(field instanceof HTMLTextAreaElement) ||
      !(panel instanceof HTMLDetailsElement)
    )
      return;
    field.value = votingManifest(database.address, Number(replicas.value));
    panel.open = true;
    field.focus();
    field.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  return {
    render,
    reset() {
      generation++;
      busy = false;
      message = "";
    },
  };
}
