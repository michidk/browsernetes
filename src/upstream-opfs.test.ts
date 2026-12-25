// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// Upstream unkernel OPFS regressions over in-memory synchronous file handles.
import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  DiskInUseError,
  OPFS_EXTENT,
  OpfsDisk,
  type OpfsDiskDir,
  type OpfsSyncFile,
} from "unkernel/node";
const B = 4096;

const E = OPFS_EXTENT;

const MiB = 1048576;

class FakeFile {
  data = new Uint8Array(0);
  durable = new Uint8Array(0);
  open = false;
  flushes = 0;
}

const named = (name: string, msg: string) =>
  Object.assign(new Error(msg), { name });

class FakeDir implements OpfsDiskDir {
  files = new Map<string, FakeFile>();
  holdOpens = false;
  pending: Array<() => void> = [];
  opens = 0;
  quota = Infinity;
  failFlush = false;

  async list(): Promise<string[]> {
    return [...this.files.keys()];
  }

  open(name: string, create: boolean): Promise<OpfsSyncFile> {
    const run = (): OpfsSyncFile => {
      let f = this.files.get(name);
      if (!f) {
        if (!create) throw named("NotFoundError", `${name}: not found`);
        f = new FakeFile();
        this.files.set(name, f);
      }
      if (f.open) throw new DiskInUseError(`${name}: open elsewhere`);
      f.open = true;
      this.opens++;
      return this.#handle(f);
    };
    return new Promise((resolve, reject) => {
      const go = () => {
        try {
          resolve(run());
        } catch (e) {
          reject(e);
        }
      };
      if (this.holdOpens) this.pending.push(go);
      else setTimeout(go, 0);
    });
  }

  #handle(f: FakeFile): OpfsSyncFile {
    let closed = false;
    const live = () => {
      if (closed) throw named("InvalidStateError", "closed");
    };
    const used = () => {
      let n = 0;
      for (const x of this.files.values()) n += x.data.length;
      return n;
    };
    return {
      read: (buf, { at }) => {
        live();
        const n = Math.max(0, Math.min(buf.length, f.data.length - at));
        buf.set(f.data.subarray(at, at + n));
        return n;
      },
      write: (buf, { at }) => {
        live();
        const end = at + buf.length;
        if (end > f.data.length) {
          if (used() + end - f.data.length > this.quota)
            throw named("QuotaExceededError", "quota");
          const d = new Uint8Array(end);
          d.set(f.data);
          f.data = d;
        }
        f.data.set(buf, at);
        return buf.length;
      },
      getSize: () => {
        live();
        return f.data.length;
      },
      flush: () => {
        live();
        if (this.failFlush) throw new Error("disk gone");
        f.durable = f.data.slice();
        f.flushes++;
      },
      close: () => {
        if (!closed) {
          closed = true;
          f.open = false;
        }
      },
    };
  }

  async remove(name: string): Promise<void> {
    const f = this.files.get(name);
    if (f?.open) throw new DiskInUseError(`${name}: open`);
    this.files.delete(name);
  }

  async size(name: string): Promise<number> {
    const f = this.files.get(name);
    if (!f) throw named("NotFoundError", name);
    return f.data.length;
  }

  release(): void {
    this.pending.shift()!();
  }
  releaseAll(): void {
    while (this.pending.length) this.release();
  }

  /** The page or browser died: every handle is gone, and each file is as at its last flush. */
  crash(): void {
    for (const f of this.files.values()) {
      f.data = f.durable.slice();
      f.open = false;
    }
  }

  extents(): number[] {
    return [...this.files.keys()]
      .filter((n) => /^e\d+$/.test(n))
      .map((n) => Number(n.slice(1)))
      .sort((a, b) => a - b);
  }
}

const fill = (v: number, n = B) => new Uint8Array(n).fill(v);

const tick = () => new Promise((r) => setTimeout(r, 0));

const quiet = { log: () => {} };

async function rd(
  d: { read(off: number, v: Uint8Array[]): unknown },
  off: number,
  len: number,
): Promise<Uint8Array> {
  const v = new Uint8Array(len);
  await d.read(off, [v]);
  return v;
}

async function fresh(
  size = 64 * MiB,
  opts: { maxOpen?: number; onError?: (e: unknown) => void } = {},
) {
  const dir = new FakeDir();
  const d = await OpfsDisk.open(dir, {
    name: "kwdisk:test",
    ...quiet,
    ...opts,
  });
  await d.format({ identity: `test size=${size}`, size });
  return { dir, d };
}

test("a short generation header write fails before writing any extent", async () => {
  const { d, dir } = await fresh();
  await d.write(0, [fill(1)]);
  await d.flush();
  d.close();
  const open = dir.open.bind(dir);
  dir.open = async (name, create) => {
    const file = await open(name, create);
    if (name === "meta") {
      const write = file.write;
      file.write = (buf, pos) => write(buf.subarray(0, 20), pos);
    }
    return file;
  };
  const reopened = await OpfsDisk.open(dir, { name: d.name, ...quiet });
  assert.throws(
    () => reopened.write(0, [fill(2), fill(2)]),
    /short header write/,
  );
  assert.equal(reopened.gen, 1);
  assert.deepEqual(await rd(reopened, 0, B), fill(1));
  reopened.close();
});

test("a short extent write returns an error but its written prefix remains dirty", async () => {
  const { d, dir } = await fresh();
  const open = dir.open.bind(dir);
  dir.open = async (name, create) => {
    const file = await open(name, create);
    if (name === "e0") {
      const write = file.write;
      file.write = (buf, pos) => write(buf.subarray(0, B), pos);
    }
    return file;
  };
  await assert.rejects(
    d.write(0, [fill(1), fill(2)]) as Promise<void>,
    /short write/,
  );
  assert.equal(d.storedBytes, B);
  await d.flush();
  assert.deepEqual(dir.files.get("e0")?.durable, fill(1));
  d.close();
});

test("warm fragmented transfers stay synchronous and zero-fill a short extent", async () => {
  const { d } = await fresh();
  await d.write(0, [fill(1)]);
  const a = fill(2),
    b = fill(3),
    c = fill(4);
  const before = d.stats.fileWrites;
  assert.equal(d.write(0, [a, b]), undefined);
  assert.equal(d.stats.fileWrites - before, 1);
  const reads = d.stats.fileReads;
  assert.equal(d.read(0, [a, b, c]), undefined);
  assert.deepEqual(a, fill(2));
  assert.deepEqual(b, fill(3));
  assert.deepEqual(c, fill(0));
  assert.equal(d.stats.fileReads - reads, 1);
  d.close();
});

test("a queued fragmented write owns its input, and large transfers use bounded spans", async () => {
  const { d, dir } = await fresh();
  const a = fill(1, 320 * 1024),
    b = fill(2, 320 * 1024);
  dir.holdOpens = true;
  const written = d.write(0, [a, b]);
  a.fill(0);
  b.fill(0);
  dir.releaseAll();
  await written;
  assert.equal(d.stats.fileWrites, 2);
  assert.equal(d.read(0, [a, b]), undefined);
  assert.equal(d.stats.fileReads, 2);
  assert.deepEqual(a, fill(1, a.length));
  assert.deepEqual(b, fill(2, b.length));
  d.close();
});

test("sequential fragmented reads reuse a bounded window without stale bytes after writes or discard", async () => {
  const { d } = await fresh();
  const part = 64 * 1024,
    step = 2 * part;
  await d.write(0, [fill(1, 6 * step)]);
  const a = fill(9, part),
    b = fill(9, part);
  const reads = d.stats.fileReads;
  for (let i = 0; i < 3; i++) await d.read(i * step, [a, b]);
  assert.equal(
    d.stats.fileReads - reads,
    2,
    "third read uses the second read's prefetched bytes",
  );
  assert.deepEqual(a, fill(1, part));
  await d.write(3 * step, [fill(2, part)]);
  await d.read(3 * step, [a, b]);
  assert.deepEqual(a, fill(2, part));
  assert.deepEqual(b, fill(1, part));
  await d.discard(4 * step, step);
  await d.read(4 * step, [a, b]);
  assert.deepEqual(a, fill(0, part));
  assert.deepEqual(b, fill(0, part));
  await d.discard(0, E);
  await d.read(5 * step, [a, b]);
  assert.deepEqual(a, fill(0, part));
  d.close();
});

test("a failed extent cannot complete a read while a sibling can still write guest memory", async () => {
  const { d, dir } = await fresh();
  await d.write(E - B, [fill(1), fill(2)]);
  await d.flush();
  d.close();
  const reopened = await OpfsDisk.open(dir, { name: d.name, ...quiet });
  const open = dir.open.bind(dir);
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  dir.open = async (name, create) => {
    if (name === "e1") throw new Error("cannot read e1");
    if (name === "e0") await hold;
    return open(name, create);
  };
  const dst = fill(0);
  let settled = false;
  const res = Promise.resolve(reopened.read(E - B, [dst, fill(0)]));
  void res.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  await tick();
  assert.equal(settled, false);
  release();
  await assert.rejects(res, /cannot read e1/);
  assert.deepEqual(dst, fill(1));
  reopened.close();
});

test("reads and writes across an extent boundary and over several views", async () => {
  const { dir, d } = await fresh();
  const a = fill(1, 3 * B),
    b = fill(2, 2 * B);
  await d.write(E - 2 * B, [a, b]); // 5 blocks from 2 before the boundary
  assert.equal(
    d.stats.fileWrites,
    2,
    "one write for each contiguous span on disk",
  );
  assert.deepEqual(dir.extents(), [0, 1]);
  assert.equal(dir.files.get("e0")!.data.length, E);
  assert.equal(dir.files.get("e1")!.data.length, 3 * B);
  const x = new Uint8Array(B),
    y = new Uint8Array(4 * B);
  await d.read(E - 2 * B, [x, y]);
  assert.equal(
    d.stats.fileReads,
    2,
    "one read for each contiguous span on disk",
  );
  assert.deepEqual(x, fill(1));
  assert.deepEqual(y, Uint8Array.from([...fill(1, 2 * B), ...fill(2, 2 * B)]));
  // 512-byte writes need no read-modify-write.
  await d.write(E + 512, [fill(9, 512)]);
  assert.deepEqual(
    (await rd(d, E, B)).subarray(0, 1536),
    Uint8Array.from([...fill(1, 512), ...fill(9, 512), ...fill(1, 512)]),
  );
});

test("flush: only the extents written since the last flush; a crash keeps exactly what was flushed", async () => {
  const { dir, d } = await fresh();
  await d.write(0, [fill(1)]);
  await d.write(2 * E, [fill(2)]);
  await d.flush();
  assert.equal(dir.files.get("e0")!.flushes, 1);
  assert.equal(dir.files.get("e2")!.flushes, 1);
  await d.write(B, [fill(3)]);
  await d.flush();
  assert.equal(dir.files.get("e0")!.flushes, 2);
  assert.equal(
    dir.files.get("e2")!.flushes,
    1,
    "an extent not written since is not flushed",
  );
  await d.write(2 * E, [fill(9)]); // not flushed
  dir.crash();
  const again = await OpfsDisk.open(dir, { name: "kwdisk:test", ...quiet });
  assert.deepEqual(
    await rd(again, 0, 2 * B),
    Uint8Array.from([...fill(1), ...fill(3)]),
  );
  assert.deepEqual(
    await rd(again, 2 * E, B),
    fill(2),
    "the write after the last flush is gone",
  );
});
