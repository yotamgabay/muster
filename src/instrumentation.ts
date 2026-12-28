/**
 * Runs once when the server starts. An installed Troop copies the launcher files of its own version into the install
 * folder, so the next start says Troop. It waits until the launcher has accepted this version (current.json not pending),
 * and retries every 5 s until then.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { installed, refreshLauncher } = await import("@/lib/update");
  const me = installed();
  if (!me) return;
  const attempt = () => {
    try {
      return refreshLauncher(me.root, me.build);
    } catch {
      return false;
    }
  };
  if (!attempt()) {
    const timer = setInterval(() => {
      if (attempt()) clearInterval(timer);
    }, 5000);
    timer.unref();
  }
}
