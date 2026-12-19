import type { DemoLaunch } from "./demo-launch.ts";
export function launchPresentation(
  launch: Pick<DemoLaunch, "state" | "message" | "nodes">,
  views: { phase: string; detail: string }[],
  applicationReady: boolean,
) {
  const controlReady = views[0]?.phase === "ready";
  const ready = views.filter((v) => v.phase === "ready").length;
  const workersReady = Math.max(0, ready - (controlReady ? 1 : 0));
  const workers = launch.nodes - 1;
  const complete = launch.state === "complete" && applicationReady;
  const failed = launch.state === "failed";
  const blocked = launch.state === "blocked";
  const state = (done: boolean, active: boolean) =>
    done ? "done" : active ? "active" : "waiting";
  const steps = [
    {
      label: "Start control plane",
      state: state(controlReady, !controlReady),
      text: controlReady
        ? "Ready"
        : views[0]?.phase === "joining"
          ? "Starting Kubernetes"
          : "Booting Linux",
    },
  ];
  if (workers)
    steps.push({
      label: `Join ${workers} worker tab${workers === 1 ? "" : "s"}`,
      state: state(
        workersReady >= workers,
        !!controlReady && workersReady < workers,
      ),
      text: blocked
        ? "Your click is needed"
        : `${workersReady} / ${workers} ready`,
    });
  steps.push({
    label: "Deploy application",
    state: state(complete, !!controlReady && ready >= launch.nodes),
    text: complete
      ? "Ready to open"
      : launch.state === "complete"
        ? "Waiting for pods"
        : launch.state === "deploying"
          ? "Installing"
          : "Queued automatically",
  });
  return {
    title: failed
      ? "Demo setup stopped"
      : blocked
        ? "Open a worker tab to continue"
        : complete
          ? "Your demo is ready"
          : "Your demo is starting",
    status: failed
      ? launch.message
      : blocked
        ? "Your browser blocked an automatic worker tab."
        : complete
          ? "The application is running in your cluster."
          : launch.state === "deploying"
            ? "Preparing images and installing the application…"
            : launch.state === "complete"
              ? "Installed. Waiting for the application to become ready…"
              : !controlReady
                ? views[0]?.detail || "Starting the control plane…"
                : `Connecting worker tabs. ${ready} / ${launch.nodes} nodes ready.`,
    guidance: failed
      ? "View startup logs for details, or reset the cluster to stop this attempt."
      : blocked
        ? "Click the button below. The worker will join and setup will continue automatically. Your browser may ask again for the next worker."
        : complete
          ? "Open the application, or inspect its pods and node placement."
          : "No action needed. Startup can take several minutes.",
    steps,
  };
}
