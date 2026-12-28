import { NextResponse } from "next/server";
import { finishSignIn } from "@/lib/google";

/**
 * Google comes back here after the lead signs in. Only the outcome is kept, and the browser goes back to Settings with
 * that one word. Nothing from the reply is shown or logged.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const state = url.searchParams.get("state") ?? "";
  // A refusal on Google's page comes back as error=access_denied and no code.
  const code = url.searchParams.get("error") ? null : (url.searchParams.get("code") ?? "");
  const { status, host } = await finishSignIn(state, code);
  const to = host ? `http://${host}/settings?google=${status}#google` : `/settings?google=${status}#google`;
  return NextResponse.redirect(new URL(to, request.url));
}
