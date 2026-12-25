// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// Test helpers for the network stack: synthetic guest frames, a stack whose
// output is parsed and checksum-checked, a TCP echo run, a fake Wisp server.
import assert from "node:assert/strict";
import { NetStack, ip4, type NetBackend } from "unkernel/node";
export const GUEST_MAC = [0x52, 0x54, 0, 0x12, 0x34, 0x56];
export const GUEST = ip4("10.0.2.15");

export function csum(u8: Uint8Array, off: number, len: number, s = 0): number {
  for (let i = 0; i < len; i += 2)
    s += (u8[off + i]! << 8) | (i + 1 < len ? u8[off + i + 1]! : 0);
  while (s > 0xffff) s = (s & 0xffff) + Math.floor(s / 65536);
  return ~s & 0xffff;
}

export function eth(
  type: number,
  body: Uint8Array,
  dst = [0x52, 0x55, 10, 0, 2, 2],
): Uint8Array {
  const f = new Uint8Array(14 + body.length);
  f.set(dst, 0);
  f.set(GUEST_MAC, 6);
  f[12] = type >> 8;
  f[13] = type & 255;
  f.set(body, 14);
  return f;
}

export function ipv4(
  proto: number,
  src: number,
  dst: number,
  l4: Uint8Array,
): Uint8Array {
  const p = new Uint8Array(20 + l4.length);
  const dv = new DataView(p.buffer);
  p[0] = 0x45;
  dv.setUint16(2, p.length);
  p[8] = 64;
  p[9] = proto;
  dv.setUint32(12, src);
  dv.setUint32(16, dst);
  dv.setUint16(10, csum(p, 0, 20));
  p.set(l4, 20);
  return eth(0x0800, p);
}

export function udp(
  sport: number,
  dst: number,
  dport: number,
  payload: Uint8Array,
  src = GUEST,
): Uint8Array {
  const u = new Uint8Array(8 + payload.length);
  const dv = new DataView(u.buffer);
  dv.setUint16(0, sport);
  dv.setUint16(2, dport);
  dv.setUint16(4, u.length);
  u.set(payload, 8);
  return ipv4(17, src, dst, u);
}

export function tcp(
  sport: number,
  dst: number,
  dport: number,
  seq: number,
  ack: number,
  flags: number,
  payload = new Uint8Array(0),
  opts: number[] = [],
): Uint8Array {
  const hl = 20 + opts.length;
  const t = new Uint8Array(hl + payload.length);
  const dv = new DataView(t.buffer);
  dv.setUint16(0, sport);
  dv.setUint16(2, dport);
  dv.setUint32(4, seq);
  dv.setUint32(8, ack);
  t[12] = (hl / 4) << 4;
  t[13] = flags;
  dv.setUint16(14, 65535);
  t.set(opts, 20);
  t.set(payload, hl);
  return ipv4(6, GUEST, dst, t);
}

export interface Parsed {
  type: number;
  f: Uint8Array;
  dv: DataView;
  proto?: number;
  src?: number;
  dst?: number;
  sport?: number;
  dport?: number;
  seq?: number;
  ack?: number;
  flags?: number;
  win?: number;
  icmpType?: number;
  payload: Uint8Array;
}

export function parse(f: Uint8Array): Parsed {
  const dv = new DataView(f.buffer, f.byteOffset, f.byteLength);
  const r: Parsed = {
    type: dv.getUint16(12),
    f,
    dv,
    payload: new Uint8Array(0),
  };
  if (r.type === 0x0800) {
    r.proto = f[23];
    r.src = dv.getUint32(26);
    r.dst = dv.getUint32(30);
    assert.equal(csum(f, 14, 20), 0, "ip checksum");
    const l4 = 34,
      len = dv.getUint16(16) - 20;
    if (r.proto === 6) {
      const ps =
        (r.src >>> 16) +
        (r.src & 0xffff) +
        (r.dst >>> 16) +
        (r.dst & 0xffff) +
        6 +
        len;
      assert.equal(csum(f, l4, len, ps), 0, "tcp checksum");
      r.sport = dv.getUint16(l4);
      r.dport = dv.getUint16(l4 + 2);
      r.seq = dv.getUint32(l4 + 4);
      r.ack = dv.getUint32(l4 + 8);
      r.flags = f[l4 + 13];
      r.win = dv.getUint16(l4 + 14);
      r.payload = f.subarray(l4 + (f[l4 + 12]! >> 4) * 4, l4 + len);
    } else if (r.proto === 17) {
      const ps =
        (r.src >>> 16) +
        (r.src & 0xffff) +
        (r.dst >>> 16) +
        (r.dst & 0xffff) +
        17 +
        len;
      if (dv.getUint16(l4 + 6))
        assert.equal(csum(f, l4, len, ps), 0, "udp checksum");
      r.sport = dv.getUint16(l4);
      r.dport = dv.getUint16(l4 + 2);
      r.payload = f.subarray(l4 + 8, l4 + dv.getUint16(l4 + 4));
    } else if (r.proto === 1) {
      r.icmpType = f[l4];
      assert.equal(csum(f, l4, len), 0, "icmp checksum");
    }
  }
  return r;
}

export function mkStack(backend: Partial<NetBackend>): {
  stack: NetStack;
  out: Parsed[];
} {
  const out: Parsed[] = [];
  const stack = new NetStack({
    backend: backend as NetBackend,
    hostLoopback: true,
  });
  stack.output = (f) => out.push(parse(f));
  return { stack, out };
}

export const until = async (cond: () => boolean, ms = 3000): Promise<void> => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 5));
  }
};
