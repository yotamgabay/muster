import { checkGithubForm, checkLlm, checkLlmModel, checkUpdate } from "@/app/settings/check";

/**
 * Checks GitHub, LiteLLM, a model name typed for LiteLLM or the newest Muster build from Muster's own page. A check can
 * wait minutes on a server that does not answer, and a server action waits its turn behind the others in the tab, so
 * every save would wait too. A route handler gets no origin check from Next, so the Origin is checked here. Nothing is
 * saved here, except a model name that works.
 */
export async function POST(req: Request) {
  const host = req.headers.get("host") ?? "";
  if (req.headers.get("origin") !== `http://${host}`)
    return Response.json({ message: "Not allowed." }, { status: 403 });
  const form = await req.formData().catch(() => null);
  const what = form?.get("what");
  if (!form || (what !== "github" && what !== "llm" && what !== "llm-model" && what !== "update"))
    return Response.json({ ok: false, message: "Unknown check." }, { status: 400 });
  if (what === "update") return Response.json(await checkUpdate(form.get("force") === "on"));
  if (what === "llm-model") return Response.json(await checkLlmModel(form));
  return Response.json(what === "github" ? await checkGithubForm(form) : await checkLlm());
}
