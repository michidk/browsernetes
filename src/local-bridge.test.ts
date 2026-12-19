import { mkdtemp, readdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { createConnection } from "node:net";
import { expect, test } from "bun:test";
import {
  bridgeAddress,
  connectLocalBridge,
  localKubeconfig,
  terminalCommand,
} from "./local-bridge.ts";
import { servePort } from "./transport.ts";
import type { Cluster } from "./cluster.ts";
import { BrowserNode } from "./node.ts";
import { z } from "zod";

const origin = "https://playground.example";
test("terminal pairing accepts only a loopback address and preserves Kubernetes TLS verification", () => {
  const token = "a".repeat(43);
  expect(bridgeAddress(`http://127.0.0.1:1234/#${token}`)).toBe(
    `http://127.0.0.1:1234/${token}`,
  );
  for (const address of [
    `http://example.org:1234/#${token}`,
    `http://127.0.0.1:1234/path#${token}`,
    "http://127.0.0.1:1234/#short",
  ])
    expect(() => bridgeAddress(address)).toThrow();
  const config =
    "clusters:\n- cluster:\n    certificate-authority-data: CA\n    server: https://127.0.0.1:6443\n  name: default\nusers:\n- name: default\n  user:\n    client-key-data: PRIVATE\n";
  const result = localKubeconfig(config, 16443);
  expect(result).toContain(
    "    server: https://127.0.0.1:16443\n    tls-server-name: 10.77.0.1\n  name: default",
  );
  expect(result).toContain("certificate-authority-data: CA");
  expect(result).toContain("client-key-data: PRIVATE");
  expect(result).not.toContain("insecure-skip-tls-verify");
});

test("inline Python bridge forwards concurrent binary TCP streams, half-close and rejects other origins", async () => {
  // -S disables site packages, proving the command does not require pip packages.
  const program = await Bun.file("public/terminal-bridge.py").text();
  const child = Bun.spawn(["python3", "-S", "-", origin], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  child.stdin.write(program);
  child.stdin.end();
  const reader = child.stdout.getReader();
  let output = "";
  let connectionAddress = "";
  while (!connectionAddress) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error("Python bridge exited before listening");
    output += new TextDecoder().decode(chunk.value);
    connectionAddress =
      /http:\/\/127\.0\.0\.1:\d+\/#\S+/.exec(output)?.[0] ?? "";
  }
  const base = bridgeAddress(connectionAddress);
  const originalFetch = globalThis.fetch;
  // Bun is the browser-side transport in this test; browsers add Origin themselves.
  globalThis.fetch = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      originalFetch(input, {
        ...init,
        headers: { ...init?.headers, Origin: origin },
      }),
    { preconnect: originalFetch.preconnect },
  );
  let bridge: ReturnType<typeof connectLocalBridge> | undefined;
  const ports: MessagePort[] = [];
  try {
    expect(
      (
        await originalFetch(`${base}/hello`, {
          headers: { Origin: "https://other.example" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await originalFetch(`${base.replace(/[^/]+$/, "wrong")}/hello`, {
          headers: { Origin: origin },
        })
      ).status,
    ).toBe(403);
    const preflight = await originalFetch(`${base}/hello`, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Private-Network": "true",
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(origin);
    expect(preflight.headers.get("access-control-allow-private-network")).toBe(
      "true",
    );
    const errors: string[] = [];
    const endpoint = {
      onmessage: null,
      onerror: null,
      terminate() {},
      postMessage(data: unknown) {
        const command = z
          .object({
            kind: z.literal("accept"),
            guestPort: z.literal(6443),
            port: z.instanceof(MessagePort),
          })
          .parse(data);
        ports.push(command.port);
        const transform = new TransformStream<Uint8Array, Uint8Array>();
        // A real Web Stream models a guest TCP echo endpoint, including half-close.
        void servePort(command.port, {
          readable: transform.readable,
          writable: transform.writable,
          closed: new Promise<"closed" | "reset">(() => {}),
          async close() {},
        });
      },
    };
    const cluster: Pick<Cluster, "nodes"> = {
      nodes: [new BrowserNode(0, endpoint)],
    };
    bridge = connectLocalBridge(cluster, base, (text) => {
      if (!text.startsWith("Connected")) errors.push(text);
    });
    const { apiPort } = await bridge.ready;
    await Bun.sleep(50);
    const exchange = async (size: number) => {
      const payload = new Uint8Array(size);
      for (let i = 0; i < size; i++) payload[i] = i % 251;
      let received = new Uint8Array();
      let resolve: (() => void) | undefined;
      let reject: ((error: Error) => void) | undefined;
      const done = new Promise<void>((yes, no) => {
        resolve = yes;
        reject = no;
      });
      const socket = createConnection({
        host: "127.0.0.1",
        port: apiPort,
        allowHalfOpen: true,
      });
      socket.on("connect", () => socket.write(payload));
      socket.on("data", (bytes) => {
        if (typeof bytes === "string")
          throw new Error("Expected binary TCP data");
        const combined = new Uint8Array(received.length + bytes.length);
        combined.set(received);
        combined.set(bytes, received.length);
        received = combined;
        if (received.length === payload.length) socket.end();
      });
      socket.on("end", () => resolve?.());
      socket.on("error", (e) => reject?.(e));
      try {
        await Promise.race([
          done,
          Bun.sleep(10000).then(() => {
            throw new Error(
              `TCP exchange timed out: received=${received.length}, endpoints=${ports.length}, errors=${errors.join(";")}`,
            );
          }),
        ]);
        expect(received).toEqual(payload);
      } finally {
        socket.destroy();
      }
    };
    await Promise.all([exchange(100000), exchange(65537)]);
    expect(errors).toEqual([]);
    expect(bridge.connected).toBe(true);
    bridge.close();
    expect(bridge.connected).toBe(false);
  } finally {
    bridge?.close();
    for (const port of ports) port.close();
    globalThis.fetch = originalFetch;
    child.kill("SIGINT");
    await child.exited;
    reader.releaseLock();
  }
}, 20000);

test("curl command executes streamed Python without saving source or bytecode", async () => {
  const sandbox = await mkdtemp(join(tmpdir(), "browser-kube-curl-test-"));
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      if (new URL(request.url).pathname !== "/terminal-bridge.py")
        return new Response(null, { status: 404 });
      return new Response(
        "import sys\nprint(sys.argv[1])\nprint(sys.dont_write_bytecode)\n",
      );
    },
  });
  try {
    const site = server.url.origin;
    const child = Bun.spawn(["/bin/sh", "-c", terminalCommand(site)], {
      cwd: sandbox,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(await new Response(child.stdout).text()).toBe(`${site}\nTrue\n`);
    expect(await child.exited).toBe(0);
    expect(await readdir(sandbox)).toEqual([]);
    expect(() => terminalCommand("https://playground.example/path")).toThrow();
  } finally {
    server.stop(true);
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("session command uses private temporary credentials and removes them without changing user config", async () => {
  const sandbox = await mkdtemp(join(tmpdir(), "browser-kube-session-test-"));
  const existing = join(sandbox, "existing-kubeconfig");
  await Bun.write(existing, "existing context: keep me\n");
  const source = await Bun.file("public/terminal-bridge.py").text();
  const inspection =
    'import os,json,stat; p=os.environ["KUBECONFIG"]; print("SESSION_CHECK "+json.dumps({"path":p,"mode":stat.S_IMODE(os.stat(p).st_mode),"config":open(p).read(),"history":os.environ["HISTFILE"],"env":os.environ["ENV"]}),flush=True)';
  const shellCommand = `python3 -c '${inspection}'`;
  const child = Bun.spawn(
    ["python3", "-B", "-S", "-", origin, "--command", shellCommand],
    {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, HOME: sandbox, KUBECONFIG: existing },
    },
  );
  child.stdin.write(source);
  child.stdin.end();
  const reader = child.stdout.getReader();
  let output = "";
  try {
    let address = "";
    while (!address) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("Bridge did not start");
      output += new TextDecoder().decode(chunk.value);
      address = /http:\/\/127\.0\.0\.1:\d+\/#\S+/.exec(output)?.[0] ?? "";
    }
    const base = bridgeAddress(address);
    const hello = z
      .object({ apiPort: z.number() })
      .parse(
        await (
          await fetch(`${base}/hello`, { headers: { Origin: origin } })
        ).json(),
      );
    const response = await fetch(`${base}/config`, {
      method: "POST",
      headers: { Origin: origin },
      body: "test session credentials\n",
    });
    expect(response.status).toBe(204);
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      output += new TextDecoder().decode(chunk.value);
    }
    expect(await child.exited).toBe(0);
    const check = /SESSION_CHECK (.+)/.exec(output)?.[1];
    if (!check)
      throw new Error("Session shell did not inspect its credentials");
    const info = z
      .object({
        path: z.string(),
        mode: z.number(),
        config: z.string(),
        history: z.string(),
        env: z.string(),
      })
      .parse(JSON.parse(check));
    expect(info.mode).toBe(0o600);
    expect(info.config).toBe("test session credentials\n");
    expect(info.path).not.toBe(existing);
    expect(info.history).toBe("/dev/null");
    expect(info.env).toBe("");
    expect(await Bun.file(info.path).exists()).toBe(false);
    expect(existsSync(dirname(info.path))).toBe(false);
    expect(await Bun.file(existing).text()).toBe("existing context: keep me\n");
    expect(await readdir(sandbox)).toEqual(["existing-kubeconfig"]);
    expect(output).toContain("Temporary kubeconfig removed.");
    await expect(
      fetch(`${base}/hello`, {
        signal: AbortSignal.timeout(500),
        headers: { Origin: origin },
      }),
    ).rejects.toThrow();
    const socket = createConnection({ host: "127.0.0.1", port: hello.apiPort });
    await new Promise<void>((resolve, reject) => {
      socket.once("error", () => resolve());
      socket.once("connect", () => {
        socket.destroy();
        reject(new Error("API listener survived session exit"));
      });
    });
  } finally {
    if (child.exitCode === null) child.kill("SIGTERM");
    await child.exited;
    reader.releaseLock();
    await rm(sandbox, { recursive: true, force: true });
  }
}, 10000);

test("terminal command downloads the bridge from a Pages subpath while allowing only the origin", () => {
  const command = terminalCommand(
    "https://michidk.github.io",
    "/browsernetes/",
  );
  expect(command).toContain(
    "https://michidk.github.io/browsernetes/terminal-bridge.py",
  );
  expect(command).toEndWith("python3 -B - 'https://michidk.github.io'");
  expect(() =>
    terminalCommand("https://michidk.github.io", "//elsewhere/"),
  ).toThrow();
});
