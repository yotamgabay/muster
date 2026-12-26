import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import * as edge from "@/proxy";

/** A request to localhost; the Host header is set separately, so the test proves the header is what is read. */
function request(path: string, init: { host?: string | null; method?: string; headers?: Record<string, string> } = {}) {
  const headers = new Headers(init.headers);
  if (init.host !== null) headers.set("host", init.host ?? "localhost:4747");
  return new NextRequest(`http://localhost:4747${path}`, { method: init.method ?? "GET", headers });
}

const refused = [
  "evil.example",
  "evil.example:4747",
  "localhost.evil.example",
  "127.0.0.1.evil.example",
  "localhost@evil.example",
  "192.168.1.5:4747",
  "",
];

describe("proxy", () => {
  it("has no matcher, so every request is checked", () => {
    // Asked by name: the module has no `config` to read, so the type checker refuses `edge.config`.
    expect("config" in edge).toBe(false);
  });

  it.each(refused)("refuses the Host %j with 403", (host) => {
    const res = edge.proxy(request("/", { host }));
    expect(res?.status).toBe(403);
  });

  it("refuses a request with no Host header", () => {
    expect(edge.proxy(request("/", { host: null }))?.status).toBe(403);
  });

  it("refuses a Host value that does not parse", () => {
    expect(edge.proxy(request("/", { host: "[bad" }))?.status).toBe(403);
  });

  it.each(["localhost", "localhost:4747", "127.0.0.1", "127.0.0.1:4747", "localhost:5000"])(
    "lets the Host %j through",
    (host) => {
      expect(edge.proxy(request("/", { host }))).toBeUndefined();
    },
  );

  it("refuses a page GET from another name", () => {
    expect(edge.proxy(request("/meetings", { host: "evil.example:4747" }))?.status).toBe(403);
  });

  it("refuses a sound GET from another name", () => {
    expect(edge.proxy(request("/api/sound/1", { host: "evil.example:4747" }))?.status).toBe(403);
  });

  it("refuses a sound POST whose Origin matches its Host", () => {
    const res = edge.proxy(
      request("/api/sound/1?at=0", {
        host: "evil.example:4747",
        method: "POST",
        headers: { origin: "http://evil.example:4747" },
      }),
    );
    expect(res?.status).toBe(403);
  });

  it("refuses a server action POST from another name", () => {
    const res = edge.proxy(
      request("/", {
        host: "evil.example:4747",
        method: "POST",
        headers: { "next-action": "abc", origin: "http://evil.example:4747" },
      }),
    );
    expect(res?.status).toBe(403);
  });
});
