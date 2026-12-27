import { listModels } from "@/lib/meetings/models";

export const dynamic = "force-dynamic";

/** The models a summary can be written with. The meeting page asks for them in the browser, so opening it does not wait for LiteLLM. */
export async function GET() {
  return Response.json(await listModels());
}
