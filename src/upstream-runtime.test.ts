// SPDX-License-Identifier: MIT
// Tests adapted from unkernel's http, net and block tests.
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
import { expect, test } from "bun:test";
import { BaseDisk, CowDisk, ZeroBase, fetchOver, ip4 } from "unkernel/node";
import { fake, respond } from "./upstream-http-helpers.ts";
import { mkStack, tcp, until } from "./upstream-net-helpers.ts";

test("base reads fill caller views without allocating an intermediate zero buffer", async () => {
  class DirectBase extends ZeroBase {
    calls = 0;
    override read(): Uint8Array {
      throw new Error("copied instead of direct read");
    }
    readInto(_off: number, views: Uint8Array[]) {
      this.calls++;
      for (const view of views) view.fill(7);
    }
  }
  const base = new DirectBase(8192);
  for (const disk of [new BaseDisk(base), new CowDisk(base)]) {
    const views = [new Uint8Array(512), new Uint8Array(512)];
    await disk.read(0, views);
    expect(views.every((v) => v.every((b) => b === 7))).toBe(true);
  }
  expect(base.calls).toBe(2);
  const cow = new CowDisk(base);
  cow.write(0, [new Uint8Array(4096).fill(9)]);
  const written = new Uint8Array(512);
  await cow.read(0, [written]);
  expect(written.every((b) => b === 9)).toBe(true);
});

test("direct base reads respect subclasses overriding read and empty requests", async () => {
  class OverrideBase extends ZeroBase {
    override read(_off: number, len: number) {
      return new Uint8Array(len).fill(3);
    }
  }
  for (const disk of [
    new BaseDisk(new OverrideBase(4096)),
    new CowDisk(new OverrideBase(4096)),
  ]) {
    const view = new Uint8Array(512);
    await disk.read(0, [view]);
    expect(view.every((b) => b === 3)).toBe(true);
    await disk.read(0, []);
  }
});

test("HTTP sends POST bodies when Firefox's Request has no body getter", async () => {
  const getter = Object.getOwnPropertyDescriptor(Request.prototype, "body")!;
  Reflect.deleteProperty(Request.prototype, "body");
  try {
    for (const asRequest of [false, true]) {
      const server = fake(respond("HTTP/1.1 204 No Content\r\n\r\n"));
      const url = "http://localhost:8000/";
      const init = { method: "POST", body: "direct" };
      await fetchOver(
        server.connect,
        asRequest ? new Request(url, init) : url,
        asRequest ? undefined : init,
      );
      expect(server.conns[0]!.text).toMatch(
        /\r\nContent-Length: 6\r\n[^]*\r\n\r\ndirect$/,
      );
    }
    const server = fake(async (c) => {
      await c.until((s) => s.endsWith("0\r\n\r\n"));
      c.send("HTTP/1.1 204 No Content\r\n\r\n");
      c.end();
    });
    const body = new Blob(["abc"]).stream();
    await fetchOver(server.connect, "http://localhost:8000/", {
      method: "POST",
      body,
    });
    expect(server.conns[0]!.text).toMatch(
      /Transfer-Encoding: chunked\r\n[^]*\r\n\r\n3\r\nabc\r\n0\r\n\r\n$/,
    );
    await expect(
      fetchOver(server.connect, "http://localhost:8000/", {
        method: "POST",
        body,
      }),
    ).rejects.toBeInstanceOf(TypeError);
  } finally {
    Object.defineProperty(Request.prototype, "body", getter);
  }
});

test("TCP acknowledges keepalive probes without answering ordinary ACKs", async () => {
  const { stack, out } = mkStack({
    connect(_, events) {
      queueMicrotask(() => events.onConnect());
      return {
        write() {},
        end() {},
        destroy() {},
        pause() {},
        resume() {},
        buffered: 0,
      };
    },
  });
  try {
    const dst = ip4("93.184.215.14");
    stack.send(tcp(40006, dst, 80, 1, 0, 2));
    await until(() => out.length === 1);
    const rcv = (out.shift()!.seq! + 1) >>> 0;
    stack.send(tcp(40006, dst, 80, 2, rcv, 16));
    expect(out).toHaveLength(0);
    stack.send(tcp(40006, dst, 80, 1, rcv, 16));
    expect(out.map((r) => [r.flags, r.seq, r.ack, r.payload.length])).toEqual([
      [16, rcv, 2, 0],
    ]);
  } finally {
    stack.close();
  }
});
