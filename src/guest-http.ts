import type { GuestConnect, fetchOver } from "unkernel/web";
import { CookieJar } from "tough-cookie";

export class GuestHttp {
  private readonly jars = new Map<string, CookieJar>();
  constructor(
    private readonly transport: {
      connect: GuestConnect;
      fetch: typeof fetchOver;
    },
  ) {}

  fetch(url: string, init?: RequestInit) {
    const origin = new URL(url).origin;
    let jar = this.jars.get(origin);
    if (!jar) {
      jar = new CookieJar();
      this.jars.set(origin, jar);
    }
    const cookies = jar;
    const headers = new Headers(init?.headers);
    headers.delete("cookie");
    const requestCookie = cookies.getCookieStringSync(url);
    return this.transport.fetch(
      async (port, options) => {
        const socket = await this.transport.connect(port, options);
        let head = "",
          seen = 0,
          complete = false;
        const incoming = new TransformStream<Uint8Array, Uint8Array>({
          transform(bytes, controller) {
            // Capture cookies before the browser's Response constructor removes them.
            if (!complete) {
              const part = bytes.subarray(0, Math.max(0, 65536 - seen));
              seen += part.length;
              head += new TextDecoder().decode(part);
              let end: number;
              while ((end = head.indexOf("\r\n\r\n")) !== -1) {
                const block = head.slice(0, end);
                head = head.slice(end + 4);
                if (/^HTTP\/1\.[01] 1\d\d\b/.test(block)) continue;
                for (const line of block.split("\r\n").slice(1))
                  if (/^set-cookie:/i.test(line))
                    cookies.setCookieSync(line.slice(11).trim(), url, {
                      ignoreError: true,
                    });
                complete = true;
                break;
              }
              if (complete || seen === 65536) {
                complete = true;
                head = "";
              }
            }
            controller.enqueue(bytes);
          },
        });
        let first = true;
        const outgoing = new TransformStream<Uint8Array, Uint8Array>({
          transform(bytes, controller) {
              const cookie = first ? requestCookie : "";
            first = false;
            if (cookie) {
              // fetchOver writes the complete request header in its first chunk.
              // Write Cookie on the guest socket; browser Request headers forbid it.
              const start = bytes.indexOf(10) + 1;
              const extra = new TextEncoder().encode(`Cookie: ${cookie}\r\n`);
              const result = new Uint8Array(bytes.length + extra.length);
              result.set(bytes.subarray(0, start));
              result.set(extra, start);
              result.set(bytes.subarray(start), start + extra.length);
              controller.enqueue(result);
            } else controller.enqueue(bytes);
          },
        });
        void outgoing.readable.pipeTo(socket.writable).catch(() => {});
        return {
          readable: socket.readable.pipeThrough(incoming),
          writable: outgoing.writable,
        };
      },
      url,
      { ...init, headers },
    );
  }
}
