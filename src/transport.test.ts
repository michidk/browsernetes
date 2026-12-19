import { test, expect } from "bun:test";
import { portConnection, servePort, nodeForAddress } from "./transport.ts";

test("private node routing does not capture internet destinations", () => {
  expect(nodeForAddress("10.77.0.1")).toBe(0);
  expect(nodeForAddress("10.77.0.3")).toBe(2);
  expect(nodeForAddress("10.77.0.6")).toBe(5);
  expect(nodeForAddress("10.43.0.1")).toBe(0);
  for (const host of [
    "10.77.0.7",
    "10.77.0.01",
    "10.77.0.1.evil",
    "1.1.1.1",
    "registry-1.docker.io",
  ])
    expect(nodeForAddress(host)).toBeNull();
});

test("the node tunnel preserves bytes and half-close with stream backpressure", async () => {
  const channel = new MessageChannel();
  const received: Uint8Array[] = [];
  let finish!: () => void;
  const ended = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const echo = new TransformStream<Uint8Array, Uint8Array>();
  let closedResolve!: (reason: "closed" | "reset") => void;
  const closed = new Promise<"closed" | "reset">((resolve) => {
    closedResolve = resolve;
  });
  const remote = {
    readable: echo.readable,
    writable: echo.writable,
    closed,
    close: async () => closedResolve("closed"),
  };
  const connected = Promise.withResolvers<void>();
  const backend = portConnection(channel.port1, {
    onConnect: () => connected.resolve(),
    onData: (bytes) => received.push(bytes),
    onDrain: () => {},
    onEnd: finish,
    onClose: () => {},
  });
  await servePort(channel.port2, remote);
  await connected.promise;
  const payload = crypto.getRandomValues(new Uint8Array(65536));
  backend.write(payload);
  backend.end();
  await Promise.race([
    ended,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("Tunnel stalled")), 2000),
    ),
  ]);
  expect(Buffer.concat(received)).toEqual(Buffer.from(payload));
  expect(backend.buffered).toBe(0);
  backend.destroy();
  closedResolve("closed");
});

test("a failed destination is reported to the caller", async () => {
  const ch = new MessageChannel();
  const failed = Promise.withResolvers<Error | null>();
  const conn = portConnection(ch.port1, {
    onConnect: () => {},
    onData: () => {},
    onEnd: () => {},
    onDrain: () => {},
    onClose: (e) => failed.resolve(e),
  });
  ch.port2.postMessage({ kind: "close", error: "Target node is not running" });
  expect((await failed.promise)?.message).toBe("Target node is not running");
  conn.destroy();
  ch.port2.close();
});
