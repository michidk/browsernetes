import { expect, test } from "bun:test";
import { BrowserNode, type NodeEndpoint } from "./node.ts";
import { Command } from "./protocol.ts";

test("HTTP proxy metadata cannot replace the node command or request id", async () => {
  const messages: unknown[] = [];
  const endpoint: NodeEndpoint = {
    onmessage: null,
    onerror: null,
    postMessage(message) {
      messages.push(message);
    },
    terminate() {},
  };
  const node = new BrowserNode(0, endpoint);
  const request = {
    kind: "http",
    service: "grafana",
    id: 999,
    port: 3000,
    url: "/apps/session/grafana/",
    method: "GET",
    headers: { accept: "text/html" },
  };
  const pending = node.fetch(request);
  try {
    const command = Command.parse(messages[0]);
    expect(command.kind).toBe("fetch");
    expect("id" in command && command.id).toBe(1);
    const body = new TextEncoder().encode("Grafana response");
    endpoint.onmessage?.(
      new MessageEvent("message", {
        data: {
          kind: "http",
          id: 1,
          status: 200,
          headers: { "content-type": "text/html" },
          body,
        },
      }),
    );
    expect(await pending).toMatchObject({
      status: 200,
      headers: { "content-type": "text/html" },
      body,
    });
  } finally {
    node.stop();
    await pending.catch(() => {});
  }
});

test("image progress stays attached to its request and successful imports are reused", async () => {
  const messages: unknown[] = [];
  const endpoint: NodeEndpoint = {
    onmessage: null,
    onerror: null,
    postMessage(message) {
      messages.push(message);
    },
    terminate() {},
  };
  const node = new BrowserNode(0, endpoint);
  const phases: string[] = [];
  const pending = node.image("postgres", (phase) => phases.push(phase));
  await Promise.resolve();
  const emit = (data: unknown) =>
    endpoint.onmessage?.(new MessageEvent("message", { data }));
  try {
    const command = Command.parse(messages[0]);
    expect(command.kind).toBe("image");
    if (command.kind !== "image") throw new Error("Expected image command");
    emit({ kind: "image-progress", id: command.id + 1, phase: "import" });
    emit({ kind: "image-progress", id: command.id, phase: "download" });
    emit({ kind: "image-progress", id: command.id, phase: "import" });
    emit({
      kind: "result",
      id: command.id,
      stdout: "",
      stderr: "",
      exitCode: 0,
      signal: null,
    });
    await pending;
    expect(phases).toEqual(["download", "import"]);
    await node.image("postgres");
    expect(messages).toHaveLength(1);
    emit({ kind: "image-progress", id: command.id, phase: "download" });
    expect(phases).toEqual(["download", "import"]);
  } finally {
    node.stop();
    await pending.catch(() => {});
  }
});
