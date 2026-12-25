/** Runs once when the server starts: picks up factory runs that were interrupted. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { resumeAfterRestart } = await import("./lib/factory/runner");
  resumeAfterRestart();
}
