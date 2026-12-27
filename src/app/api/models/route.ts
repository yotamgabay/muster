import { listModels, llmAccess } from "@/lib/meetings/models";

export const dynamic = "force-dynamic";

/** The models a summary can be written with. The meeting page asks for them in the browser, so opening it does not wait for LiteLLM. `?local` asks for the ones in Ollama only, and says whether LiteLLM will be asked too. */
export async function GET(req: Request) {
  const local = new URL(req.url).searchParams.has("local");
  if (!local) return Response.json(await listModels());
  return Response.json({ ...(await listModels("ollama:")), more: !!llmAccess() });
}
