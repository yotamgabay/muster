import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * DNS rebinding: another site's name can be pointed at this computer, and its pages then count as same-origin.
 * Only the names this computer answers to get through, whatever the page or request.
 */
export function proxy(request: NextRequest) {
  const host = request.headers.get("host") ?? "";
  let hostname = "";
  try {
    hostname = new URL(`http://${host}`).hostname;
  } catch {
    // Not a host name; refused below.
  }
  if (hostname === "localhost" || hostname === "127.0.0.1") return;
  return new NextResponse("Open Muster at localhost:4747.", { status: 403 });
}
