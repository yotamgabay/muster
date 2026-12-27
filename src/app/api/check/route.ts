import { checkGithubForm, checkLlm } from "@/app/settings/check";

/**
 * Checks GitHub or LiteLLM from Muster's own page. A check can wait minutes on a server that does not answer, and a
 * server action waits its turn behind the others in the tab, so every save would wait too. A route handler gets no
 * origin check from Next, so the Origin is checked here. Nothing is saved here.
 */
export async function POST(req: Request) {
  const host = req.headers.get("host") ?? "";
  if (req.headers.get("origin") !== `http://${host}`)
    return Response.json({ message: "Not allowed." }, { status: 403 });
  const form = await req.formData().catch(() => null);
  const what = form?.get("what");
  if (!form || (what !== "github" && what !== "llm"))
    return Response.json({ ok: false, message: "Unknown check." }, { status: 400 });
  return Response.json(what === "github" ? await checkGithubForm(form) : await checkLlm());
}
