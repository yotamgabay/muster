import { failedBuild, installed } from "@/lib/update";

export const dynamic = "force-dynamic";

/** Which build answers here, and which one the launcher gave up on. The launcher and the update page read it. */
export function GET() {
  const me = installed();
  return Response.json({ build: me?.build ?? null, failed: me ? failedBuild(me.root) : null });
}
