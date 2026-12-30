import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { StringsProvider } from "@/components/strings";
import { Summarise } from "@/app/meetings/[id]/summarise";
import type { Offer } from "@/lib/meetings/models";
import type { JobView } from "@/lib/meetings/store";
import { he } from "@/strings/he";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/app/meetings/actions", () => ({ stopSummary: async () => ({ ok: true, message: "" }) }));

const MODEL = { id: "litellm:team/chat", name: "team/chat" };
const base = { meetingId: 1, preferred: "", again: false, unnamed: false, from: "live" as const };
const job = (over: Partial<JobView> = {}): JobView => ({ state: "running", done: 1, total: 3, message: "", ...over });

/** The states the step can be in: a running job, no models, models that are unchecked and again, waiting, and looking. */
const states: Record<string, Record<string, unknown>> = {
  running: { job: job() },
  none: { job: null, offer: { models: [], problem: "" } satisfies Offer },
  models: { job: null, again: true, unchecked: true, offer: { models: [MODEL], problem: "" } satisfies Offer },
  waiting: { job: null, offer: { models: [], problem: "", waiting: true } satisfies Offer },
  looking: { job: null, offer: null },
};

/** Rendered as the page renders it: Hebrew words from the page, inside the Hebrew provider. */
const hebrew = (props: Record<string, unknown>) =>
  renderToStaticMarkup(
    createElement(
      StringsProvider,
      { lang: "he" },
      createElement(Summarise, { ...base, ...props, t: he.summarise } as never),
    ),
  );
const english = (props: Record<string, unknown>) =>
  renderToStaticMarkup(createElement(Summarise, { ...base, ...props } as never));

const ENGLISH = [
  "Open settings",
  "Check again",
  "Write the summary",
  "Stop",
  "Looking for models",
  'aria-label="Model"',
  "Reading the meeting",
  "Write it again",
  "No model found",
  "Connect your LiteLLM",
];

describe("Get the summary step in Hebrew", () => {
  it("shows Hebrew in every state and no English one", () => {
    const html = Object.fromEntries(Object.entries(states).map(([name, props]) => [name, hebrew(props)]));
    expect(html.running).toContain(he.summarise.reading(2, 3));
    expect(html.running).toContain(he.summarise.stop);
    expect(html.running).toContain(he.summarise.closePage);
    expect(html.none).toContain(he.summarise.connect);
    expect(html.none).toContain(he.summarise.openSettings);
    expect(html.none).toContain(he.summarise.checkAgain);
    expect(html.models).toContain(he.summarise.writeAgain);
    expect(html.models).toContain(he.summarise.unchecked);
    expect(html.models).toContain(he.summarise.replaces);
    expect(html.models).toContain(`aria-label="${he.summarise.model}"`);
    expect(html.waiting).toContain(he.summarise.waiting);
    expect(html.looking).toContain(he.summarise.looking);
    for (const markup of Object.values(html)) {
      for (const text of ENGLISH) expect(markup).not.toContain(text);
    }
  });

  it("keeps the English words when no words are passed", () => {
    expect(english(states.running)).toContain("Reading the meeting, step 2 of 3…");
    expect(english(states.none)).toContain("Connect your LiteLLM server first.");
    expect(english(states.none)).toContain("Open settings");
    expect(english(states.models)).toContain('aria-label="Model"');
    expect(english(states.models)).toContain("Write it again");
    expect(english(states.waiting)).toContain("No model found on this computer.");
  });
});

describe("the step on the meeting page", () => {
  const page = readFileSync(new URL("../src/app/meetings/[id]/page.tsx", import.meta.url), "utf8");

  it("takes its title from the summarise words, and sets its language from the page", () => {
    expect(page).toContain("title={running ? S.writing : S.title}");
    expect(page).toMatch(/<Step\s+n=\{2\}\s+title=\{running \? S\.writing : S\.title\}[\s\S]*?lang=\{ui\}\s*>/);
  });
});
