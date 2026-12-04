import type { NextRequest } from "next/server";
import { handlers } from "@/auth";

// Session cookie names, with the __Secure- prefix used over https and the
// .0, .1, … suffixes of a chunked token.
const SESSION_COOKIE = /^(__Secure-)?authjs\.session-token(\.\d+)?$/;

// Sessions started before the cookies became Partitioned (see auth.config.ts)
// still sit in the browser as unpartitioned cookies of the same name. The
// browser keeps the two apart, and Auth.js only expires the partitioned one,
// so the old cookie kept the user signed in after sign-out.
function expireUnpartitionedSessionCookies(
  request: NextRequest,
  response: Response,
) {
  const headers = new Headers(response.headers);
  for (const { name } of request.cookies.getAll()) {
    if (!SESSION_COOKIE.test(name)) continue;
    const secure = name.startsWith("__Secure-") ? "; Secure" : "";
    headers.append(
      "Set-Cookie",
      `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`,
    );
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const { GET } = handlers;

export async function POST(request: NextRequest) {
  const response = await handlers.POST(request);
  if (!request.nextUrl.pathname.endsWith("/signout")) return response;
  return expireUnpartitionedSessionCookies(request, response);
}
