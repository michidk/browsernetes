import { basePath } from "./site-path.ts";
import type { Cluster } from "./cluster.ts";
import {
  bridgeAddress,
  connectLocalBridge,
  localKubeconfig,
  terminalCommand,
} from "./local-bridge.ts";

export function localBridgePanel(getCluster: () => Cluster | undefined) {
  const host = document.getElementById("local-bridge");
  if (!host) throw new Error("Missing terminal connection panel.");
  let connection: ReturnType<typeof connectLocalBridge> | undefined;
  let owner: Cluster | undefined;
  let apiPort: number | undefined;
  let sessionStarted = false;
  const command = document.createElement("textarea");
  command.readOnly = true;
  command.rows = 2;
  command.setAttribute("aria-label", "Python terminal bridge command");
  command.value = terminalCommand(location.origin, basePath);
  const copy = document.createElement("button");
  copy.type = "button";
  copy.textContent = "Copy connection command";
  copy.disabled = false;
  const address = document.createElement("input");
  address.type = "text";
  address.placeholder = "http://127.0.0.1:…/#…";
  address.setAttribute("aria-label", "Connection address printed by Python");
  address.autocomplete = "off";
  const connect = document.createElement("button");
  connect.type = "button";
  connect.textContent = "Connect";
  const disconnect = document.createElement("button");
  disconnect.type = "button";
  disconnect.textContent = "Disconnect";
  const download = document.createElement("button");
  download.type = "button";
  download.textContent = "Open temporary shell";
  const status = document.createElement("p");
  status.className = "hint";
  status.setAttribute("role", "status");
  const instructions = document.createElement("p");
  instructions.className = "hint";
  instructions.textContent =
    "Run this command on your PC (curl + Python 3). Paste its connection address below, connect, then open the temporary shell. Use kubectl or Helm there as usual. Type exit to disconnect and delete its temporary kubeconfig. Your existing config stays untouched. Keep the control tab open and allow local network access in browser site permissions. Experimental.";
  host.append(
    instructions,
    command,
    copy,
    address,
    connect,
    download,
    disconnect,
    status,
  );
  copy.onclick = () => {
    void navigator.clipboard
      .writeText(command.value)
      .then(() => {
        status.textContent = "Command copied.";
      })
      .catch(() => {
        command.select();
        status.textContent =
          "Copy the selected command using your browser's copy shortcut.";
      });
  };
  const close = () => {
    connection?.close();
    connection = undefined;
    owner = undefined;
    apiPort = undefined;
    sessionStarted = false;
    render();
  };
  connect.onclick = () => {
    const cluster = getCluster();
    if (!cluster || cluster.views[0]?.phase !== "ready") {
      status.textContent = "Start the control plane first.";
      return;
    }
    try {
      const base = bridgeAddress(address.value.trim());
      close();
      owner = cluster;
      status.textContent = "Connecting to your PC…";
      connection = connectLocalBridge(cluster, base, (message) => {
        status.textContent = message;
        render();
      });
      const active = connection;
      void active.ready
        .then((info) => {
          if (connection === active) {
            apiPort = info.apiPort;
            render();
          }
        })
        .catch(() => {
          if (connection === active) close();
        });
    } catch (e) {
      status.textContent = String(e);
    }
  };
  disconnect.onclick = () => {
    close();
    status.textContent =
      "Disconnected. Type exit in the temporary shell, or press Ctrl+C if still waiting to pair.";
  };
  download.onclick = () => {
    const cluster = owner;
    const port = apiPort;
    if (!cluster || !port) {
      status.textContent = "Connect the Python command first.";
      return;
    }
    const active = connection;
    if (!active) return;
    sessionStarted = true;
    render();
    void cluster
      .run(0, "cat /etc/rancher/k3s/k3s.yaml")
      .then(async (source) => {
        if (owner !== cluster || connection !== active) return;
        await active.configure(localKubeconfig(source, port));
        if (connection === active) {
          status.textContent =
            "Temporary shell opened on your PC. Run kubectl get nodes. Type exit there to end the session.";
          sessionStarted = true;
          render();
        }
      })
      .catch((e: unknown) => {
        sessionStarted = false;
        status.textContent = String(e);
        render();
      });
  };
  window.addEventListener("pagehide", close);
  function render() {
    const cluster = getCluster();
    if (owner && (owner !== cluster || !connection?.connected)) close();
    connect.disabled = !cluster || cluster.views[0]?.phase !== "ready";
    download.disabled = !apiPort || sessionStarted;
    disconnect.disabled = !connection;
  }
  return { render };
}
