// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ POST: vi.fn(), GET: vi.fn() }));

vi.mock("@/auth", () => ({ handlers: { GET: mocks.GET, POST: mocks.POST } }));

import { POST } from "@/app/api/auth/[...nextauth]/route";

// What Auth.js sends back from sign-out: only the partitioned cookie expires.
const PARTITIONED_EXPIRY =
  "authjs.session-token=; Max-Age=0; Path=/; HttpOnly; Secure; Partitioned; SameSite=None";

function post(path: string, cookie: string) {
  return POST(
    new NextRequest(new URL(path, "http://localhost"), {
      method: "POST",
      headers: { cookie },
    }),
  );
}

beforeEach(() => {
  mocks.POST.mockImplementation(
    async () =>
      new Response(JSON.stringify({ url: "http://localhost/" }), {
        status: 200,
        headers: { "Set-Cookie": PARTITIONED_EXPIRY },
      }),
  );
});

describe("POST /api/auth/signout", () => {
  it("also expires unpartitioned session cookies left from older sessions", async () => {
    const response = await post(
      "/api/auth/signout",
      "authjs.session-token=old; authjs.csrf-token=x",
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: "http://localhost/" });

    const cookies = response.headers.getSetCookie();
    expect(cookies).toContain(PARTITIONED_EXPIRY);
    expect(cookies).toContain(
      "authjs.session-token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
    );
    // Other cookies are left to Auth.js
    expect(cookies.some((c) => c.startsWith("authjs.csrf-token"))).toBe(false);
  });

  it("covers chunked and __Secure- prefixed session cookies", async () => {
    const response = await post(
      "/api/auth/signout",
      "__Secure-authjs.session-token.0=a; __Secure-authjs.session-token.1=b",
    );

    expect(response.headers.getSetCookie()).toEqual(
      expect.arrayContaining([
        "__Secure-authjs.session-token.0=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
        "__Secure-authjs.session-token.1=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure",
      ]),
    );
  });

  it("leaves other auth requests untouched", async () => {
    const response = await post(
      "/api/auth/callback/credentials",
      "authjs.session-token=old",
    );

    expect(response.headers.getSetCookie()).toEqual([PARTITIONED_EXPIRY]);
  });
});
