// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// Unit tests for the HTTP/1.1 client (core/http.ts) without a kernel: a
// fake GuestConnect whose connections are in-memory web streams, with the
// test playing the guest's server byte by byte.
//
//   node --test test/http.test.ts
import assert from "node:assert/strict";
import type { ByteDuplex, GuestConnect } from "unkernel/node";
const enc = new TextEncoder();
const dec = new TextDecoder();
/** The server's side of one connection. */
class ServerConn {
  readonly port: number;
  readonly duplex: ByteDuplex;
  /** Everything the host sent. */
  received = new Uint8Array(0);
  /** How the host ended its sending side: "close" (a half-close), "abort", or not yet. */
  hostEnd: "close" | "abort" | undefined;
  /** The host cancelled its reading side. */
  readCancelled = false;
  /** Bytes handed to the host's reader. */
  delivered = 0;
  /** Called on a pull with nothing queued: return the next chunk, or null for EOF. */
  produce: (() => Uint8Array | string | null) | undefined;
  #queue: Array<Uint8Array | null | Error> = [];
  #rc!: ReadableStreamDefaultController<Uint8Array>;
  #want = false;
  #waiters: Array<() => void> = [];

  constructor(port: number) {
    this.port = port;
    const readable = new ReadableStream<Uint8Array>(
      {
        start: (c) => {
          this.#rc = c;
        },
        pull: () => {
          this.#want = true;
          this.#pump();
        },
        cancel: () => {
          this.readCancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const writable = new WritableStream<Uint8Array>({
      write: (chunk) => {
        if (this.hostEnd) throw new Error("write after end");
        const all = new Uint8Array(this.received.length + chunk.length);
        all.set(this.received);
        all.set(chunk, this.received.length);
        this.received = all;
        for (const w of this.#waiters.splice(0)) w();
      },
      close: () => {
        this.hostEnd = "close";
        for (const w of this.#waiters.splice(0)) w();
      },
      abort: () => {
        this.hostEnd = "abort";
        for (const w of this.#waiters.splice(0)) w();
      },
    });
    this.duplex = { readable, writable };
  }

  get text(): string {
    return dec.decode(this.received);
  }

  /** Wait until what the host sent satisfies `pred`. */
  async until(pred: (text: string) => boolean): Promise<string> {
    while (!pred(this.text)) {
      if (this.hostEnd)
        assert.fail(
          `host ended (${this.hostEnd}) with ${JSON.stringify(this.text)}`,
        );
      await new Promise<void>((r) => this.#waiters.push(r));
    }
    return this.text;
  }

  /** The request head, once it is all in. */
  head(): Promise<string> {
    return this.until((t) => t.includes("\r\n\r\n")).then((t) =>
      t.slice(0, t.indexOf("\r\n\r\n") + 4),
    );
  }

  /** Each send is one chunk for the host's reader. */
  send(...parts: Array<string | Uint8Array>): void {
    for (const p of parts)
      this.#queue.push(typeof p === "string" ? enc.encode(p) : p);
    this.#pump();
  }

  end(): void {
    this.#queue.push(null);
    this.#pump();
  }

  error(e: Error): void {
    this.#queue.push(e);
    this.#pump();
  }

  #pump(): void {
    if (!this.#want || this.readCancelled) return;
    let next = this.#queue.shift();
    if (next === undefined && this.produce) {
      const p = this.produce();
      next = p === null ? null : typeof p === "string" ? enc.encode(p) : p;
    }
    if (next === undefined) return;
    this.#want = false;
    if (next === null) this.#rc.close();
    else if (next instanceof Error) this.#rc.error(next);
    else {
      this.delivered += next.length;
      this.#rc.enqueue(next);
    }
  }
}

/** A GuestConnect whose connections the test serves. */
export function fake(serve?: (c: ServerConn) => void | Promise<void>) {
  const conns: ServerConn[] = [];
  let next: ((c: ServerConn) => void) | undefined;
  const connect: GuestConnect = async (port, opts) => {
    assert.ok("signal" in opts);
    const c = new ServerConn(port);
    conns.push(c);
    next?.(c);
    next = undefined;
    if (serve) void Promise.resolve(serve(c)).catch((e) => c.error(e));
    return c.duplex;
  };
  const accept = () =>
    conns.length
      ? Promise.resolve(conns[conns.length - 1]!)
      : new Promise<ServerConn>((r) => (next = r));
  return { connect, conns, accept };
}

/** Serve one fixed response once the request head is in. */
export const respond =
  (...parts: string[]) =>
  async (c: ServerConn) => {
    await c.head();
    c.send(...parts);
    c.end();
  };
