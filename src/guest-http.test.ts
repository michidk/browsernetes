import { expect, test } from "bun:test";
import { fetchOver, type GuestConnect } from "unkernel/node";
import { GuestHttp } from "./guest-http.ts";

test("guest login cookies survive fragmented HTTP headers without browser cookies", async () => {
  const requests: string[] = [];
  let call = 0;
  const connect: GuestConnect = async () => {
    const response =
      call++ === 0
        ? "HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nSet-Cookie: session=guest; Path=/app; HttpOnly\r\nSet-Cookie: preference=dark; Path=/app\r\nContent-Length: 2\r\n\r\nOK"
        : "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK";
    let request = "";
    return {
      writable: new WritableStream({
        write(bytes) {
          request += new TextDecoder().decode(bytes);
        },
        close() {
          requests.push(request);
        },
      }),
      readable: new ReadableStream({
        start(controller) {
          for (let i = 0; i < response.length; i += 7)
            controller.enqueue(
              new TextEncoder().encode(response.slice(i, i + 7)),
            );
          controller.close();
        },
      }),
    };
  };
  const http = new GuestHttp({ connect, fetch: fetchOver });
  await (await http.fetch("http://localhost:3000/app/login")).text();
  await (await http.fetch("http://localhost:3000/app/api")).text();
  await (await http.fetch("http://localhost:3000/other")).text();
  await (await http.fetch("http://localhost:9090/app/api")).text();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(requests[1]).toContain("Cookie: session=guest; preference=dark\r\n");
  expect(requests[2]).not.toContain("Cookie:");
  expect(requests[3]).not.toContain("Cookie:");
});

test("logout clears guest cookies and cookie injection preserves binary request bodies", async () => {
  const requests: Buffer[] = [];
  let call = 0;
  const connect: GuestConnect = async () => {
    const cookie =
      call++ === 0
        ? "Set-Cookie: session=guest; Path=/; HttpOnly\r\n"
        : "Set-Cookie: session=; Path=/; Max-Age=0\r\n";
    const chunks: Uint8Array[] = [];
    return {
      writable: new WritableStream({
        write(bytes) {
          chunks.push(bytes);
        },
        close() {
          requests.push(Buffer.concat(chunks));
        },
      }),
      readable: new ReadableStream({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(
              `HTTP/1.1 200 OK\r\n${cookie}Content-Length: 2\r\n\r\nOK`,
            ),
          );
          controller.close();
        },
      }),
    };
  };
  const http = new GuestHttp({ connect, fetch: fetchOver });
  await (await http.fetch("http://localhost:3000/login")).text();
  const body = new Uint8Array([0, 255, 42]);
  await (
    await http.fetch("http://localhost:3000/logout", {
      method: "POST",
      headers: { cookie: "host=private" },
      body,
    })
  ).text();
  await (await http.fetch("http://localhost:3000/api")).text();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(requests[1]?.subarray(-3)).toEqual(Buffer.from(body));
  expect(requests[1]?.toString()).toContain("Cookie: session=guest\r\n");
  expect(requests[1]?.toString()).not.toContain("host=private");
  expect(requests[2]?.toString()).not.toContain("Cookie:");
});
