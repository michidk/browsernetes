import { expect, test } from "bun:test";
import { createConnection } from "node:net";
import { GuestWebSocket } from "./app-socket.ts";
import { serveWebSocket } from "./websocket.ts";

async function tcp(port: number) {
  const connection = createConnection({ host: "127.0.0.1", port });
  await new Promise<void>((resolve, reject) => {
    connection.once("connect", resolve);
    connection.once("error", reject);
  });
  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      connection.on("data", (bytes) =>
        controller.enqueue(
          typeof bytes === "string"
            ? new TextEncoder().encode(bytes)
            : new Uint8Array(bytes),
        ),
      );
      connection.on("end", () => controller.close());
      connection.on("error", (error) => controller.error(error));
    },
  });
  const writable = new WritableStream<Uint8Array>({
    write(bytes) {
      return new Promise<void>((resolve, reject) =>
        connection.write(bytes, (error) => (error ? reject(error) : resolve())),
      );
    },
  });
  return {
    readable,
    writable,
    close: async () => {
      connection.destroy();
    },
  };
}

function connect(port: number, path = "/logs") {
  return new GuestWebSocket(
    `ws://localhost:${port}${path}`,
    ["base64.binary.k8s.io"],
    (url, protocols, channel) => {
      void tcp(port).then((socket) =>
        serveWebSocket(channel, socket, url, protocols),
      );
    },
  );
}
function nextMessage(socket: GuestWebSocket) {
  return new Promise<MessageEvent>((resolve) =>
    socket.addEventListener(
      "message",
      (event) => {
        if (event instanceof MessageEvent) resolve(event);
      },
      { once: true },
    ),
  );
}

test("guest WebSocket carries real streaming text, binary, ping and close through a MessageChannel", async () => {
  let pong = false;
  const server = Bun.serve({
    port: 0,
    fetch(request, server) {
      if (
        server.upgrade(request, {
          headers: { "sec-websocket-protocol": "base64.binary.k8s.io" },
        })
      )
        return;
      return new Response("Not a socket", { status: 400 });
    },
    websocket: {
      open(socket) {
        socket.ping("probe");
      },
      pong() {
        pong = true;
      },
      message(socket, message) {
        socket.send(message);
      },
    },
  });
  const socket = connect(server.port!);
  socket.binaryType = "arraybuffer";
  try {
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error("Socket did not open"));
    });
    expect(socket.protocol).toBe("base64.binary.k8s.io");
    const text = nextMessage(socket);
    socket.send("2026-11-27T23:00:00Z live guest log\n");
    expect((await text).data).toBe("2026-11-27T23:00:00Z live guest log\n");
    const binary = nextMessage(socket);
    const bytes = new Uint8Array(70000).fill(123);
    socket.send(bytes);
    expect(new Uint8Array((await binary).data)).toEqual(bytes);
    expect(pong).toBe(true);
    const closed = new Promise<CloseEvent>((resolve) => {
      socket.onclose = resolve;
    });
    socket.close(1000, "done");
    expect((await closed).wasClean).toBe(true);
    expect(socket.readyState).toBe(socket.CLOSED);
  } finally {
    socket.close();
    server.stop(true);
  }
}, 10000);

test("failed upgrade reports error and closes instead of leaving a blank connecting view", async () => {
  const server = Bun.serve({
    port: 0,
    fetch: () => new Response("Denied", { status: 403 }),
  });
  const socket = connect(server.port!);
  let error = false;
  socket.onerror = () => {
    error = true;
  };
  try {
    const closed = await new Promise<CloseEvent>((resolve) => {
      socket.onclose = resolve;
    });
    expect(error).toBe(true);
    expect(closed.code).toBe(1006);
    expect(closed.wasClean).toBe(false);
  } finally {
    server.stop(true);
  }
}, 10000);

test("fragmented UTF-8 messages survive interleaved ping frames and fragmented handshake bytes", async () => {
  const channel = new MessageChannel();
  const messages: unknown[] = [];
  let pongs = 0;
  let feed: ReadableStreamDefaultController<Uint8Array>;
  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      feed = controller;
    },
  });
  const encoder = new TextEncoder();
  const writable = new WritableStream<Uint8Array>({
    async write(bytes) {
      if (bytes[0] !== 71) {
        if ((bytes[0]! & 15) === 10) pongs++;
        return;
      }
      const key = /Sec-WebSocket-Key: (.+)\r\n/.exec(
        new TextDecoder().decode(bytes),
      )?.[1];
      if (!key) throw new Error("Missing key");
      const digest = await crypto.subtle.digest(
        "SHA-1",
        encoder.encode(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"),
      );
      const accept = btoa(String.fromCharCode(...new Uint8Array(digest)));
      const response = encoder.encode(
        `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
      for (let i = 0; i < response.length; i += 7)
        feed.enqueue(response.slice(i, i + 7));
      // "é" split across continuation frames with a ping between them, then close.
      feed.enqueue(
        new Uint8Array([
          0x01, 1, 0xc3, 0x89, 1, 42, 0x80, 1, 0xa9, 0x88, 2, 3, 232,
        ]),
      );
    },
  });
  const done = new Promise<void>((resolve) => {
    channel.port1.onmessage = ({ data }) => {
      messages.push(data);
      if (data.kind === "close") resolve();
    };
  });
  await serveWebSocket(
    channel.port2,
    { readable, writable, close: async () => {} },
    "http://localhost/logs",
    [],
  );
  await done;
  channel.port1.close();
  expect(messages).toContainEqual({ kind: "message", data: "é" });
  expect(messages).toContainEqual({
    kind: "close",
    code: 1000,
    reason: "",
    clean: true,
  });
  expect(pongs).toBe(1);
});
