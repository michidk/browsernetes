# Temporary PC terminal session

Open **Inspect → Connect your terminal** and copy its short curl command. Curl
streams the public Python file straight into the existing Python 3 interpreter.
It does not install packages or save the downloaded script. Python's `-B` flag
disables bytecode cache writes.

1. Start the browser control plane.
2. Paste the curl command into a PC terminal and leave it running.
3. Paste the connection address it prints into the website and click Connect.
   Allow local network access if the browser asks.
4. Click **Open temporary shell**. In that shell, use existing tools normally:

   ```sh
   kubectl get nodes
   helm list -A
   ```

5. Type `exit` or press Ctrl+D to close the session. The bridge closes its ports
   and deletes the temporary kubeconfig and its private directory. Ctrl+C cancels
   before the session shell opens; inside the shell it interrupts commands.

Requires existing curl, Python 3, a POSIX terminal and whichever client tools you
want to use. Supported environments are macOS, Linux and WSL. This is not a native
PowerShell command. The interactive session uses `/bin/sh` with startup hooks and
history-file persistence disabled, so it will not load your usual aliases.

## Temporary state

The bridge creates one private system-temporary directory and a kubeconfig with
mode 0600. The cluster's administrator credentials travel to the local bridge
only when you click Open temporary shell. The child shell alone receives its
`KUBECONFIG` environment variable. The parent shell's environment, existing
`~/.kube/config`, current context, shell startup files and installed software are
untouched. Commands users deliberately run in the child shell may have their own
side effects.

Normal exit, cancellation, SIGTERM and terminal hangup clean up the temporary
credentials. Forced termination with SIGKILL or a power loss cannot run cleanup;
any leftover directory is in the OS temporary location. No background service is
installed. The browser must remain open for the cluster to function. If browser
polling stops, client connections close after 35 seconds; exit the shell to end
the local session completely.

For noninteractive use, append `--command 'kubectl get nodes'` to the Python part
of the generated command. The command runs after pairing, then cleanup occurs.

## Transport

Two ephemeral ports listen on `127.0.0.1`: a TCP entrance for kubectl and an HTTP
endpoint for the browser. Bounded HTTP long polling carries client TCP chunks to
the page; binary POST requests carry guest TCP chunks back. Each connection has
an independent ID. The existing MessagePort transport opens a raw guest socket to
port 6443, preserving Kubernetes TLS and streaming upgrades as bytes.

Pairing uses a random 256-bit token. Python checks the token, Host header and
exact website Origin. CORS and private-network preflight responses allow only
that origin. Do not share the pairing address. The temporary kubeconfig retains
the CA and client credentials and uses the API's 10.77.0.1 certificate name while
connecting through the local TCP port.

The website remains static. Browser localhost and local-network policies vary,
so this remains experimental. The shared Chrome preview denied loopback access;
a complete PC kubectl session has not been verified there. The visitor must allow
local network access in a supporting browser. No security flags were disabled.

## Verification

`bun test src/local-bridge.test.ts` runs Python without site packages and checks
concurrent binary TCP streams, half-close, origin/token rejection, private-network
preflight headers, kubeconfig TLS settings, and temporary-session cleanup. The
guest endpoint is a Web Stream echo endpoint, not a running Kubernetes API.

The downloadable source is `public/terminal-bridge.py`.
