import { readFileSync } from "node:fs";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GithubForm, JiraForm } from "@/app/settings/connections";
import { EstimateFieldForm } from "@/app/settings/estimate-field";
import { LlmForm } from "@/app/settings/llm-form";
import { Field, Info } from "@/components/ui";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
vi.mock("@/app/settings/actions", () => ({
  removeToken: vi.fn(),
  saveGithubConnection: vi.fn(),
  saveJiraConnection: vi.fn(),
  saveLlm: vi.fn(),
}));

/** A popover note: its text, plus at most one nested span (the saved model line). */
const POPOVER =
  /<span[^>]*popover="auto"[^>]*>(?:(?!<\/?span[\s>])[\s\S])*(?:<span[^>]*>(?:(?!<\/?span[\s>])[\s\S])*<\/span>(?:(?!<\/?span[\s>])[\s\S])*)?<\/span>/g;
/** The markup the lead sees without the help notes, which open only on request. */
const outside = (html: string) => html.replace(POPOVER, "");
/** React puts comment markers between adjacent text pieces; drop them to read the words. */
const words = (html: string) => html.replace(/<!-- -->/g, "");

const JIRA = { site: "", email: "", projects: [], boardId: null, saved: false, last: null };
const GITHUB = { host: "github.com", auth: "cli" as const, repos: [], saved: false, last: null };

describe("Field with an info mark", () => {
  it("puts the mark beside the label and no paragraph after the control", () => {
    const html = renderToStaticMarkup(
      createElement(
        Field,
        {
          label: "Thing",
          htmlFor: "thing",
          info: createElement(Info, { label: "About thing" } as ComponentProps<typeof Info>, "Some help"),
        } as ComponentProps<typeof Field>,
        createElement("input", { id: "thing" }),
      ),
    );
    expect(html).toMatch(/<div class="mb-1 flex items-center gap-2"><label[^>]*>Thing<\/label><button/);
    expect(html).toMatch(/<\/span><\/div><input[^>]*id="thing"/);
    expect(html).not.toContain("<p");
    expect(words(html)).toContain("Some help");
  });

  it("keeps the plain label when there is no mark", () => {
    const html = renderToStaticMarkup(
      createElement(
        Field,
        { label: "Thing", htmlFor: "thing" } as ComponentProps<typeof Field>,
        createElement("input", { id: "thing" }),
      ),
    );
    expect(html).toMatch(/^<div class="min-w-0"><label[^>]*>Thing<\/label><input/);
    expect(html).not.toContain("<p");
  });
});

describe("Jira and GitHub connection help", () => {
  it("keeps the token link and the Board ID help in popovers", () => {
    const html = renderToStaticMarkup(createElement(JiraForm, JIRA));
    expect(html).toContain('href="https://id.atlassian.com/manage-profile/security/api-tokens"');
    expect(outside(html)).not.toContain("Create a token");
    expect(outside(html)).not.toContain("for that account.");
    expect(outside(html)).not.toContain("The number after /boards/");
    expect(html).toContain('aria-label="Token help"');
    expect(html).toContain('aria-label="Where to find the Board ID"');
    expect(words(html)).toContain("The number after /boards/ in the board");
  });

  it("shows the gh command outside the popover and its setup help inside one", () => {
    const html = renderToStaticMarkup(createElement(GithubForm, GITHUB));
    expect(words(outside(html))).toContain("gh auth login --hostname github.com");
    expect(outside(html)).not.toContain("No token is stored");
    expect(outside(html)).not.toContain("cli.github.com");
    expect(html).toContain('href="https://cli.github.com"');
    expect(html).toContain('aria-label="GitHub CLI setup"');
  });

  it("names the host in the token help and keeps it in a popover", () => {
    const html = renderToStaticMarkup(createElement(GithubForm, { ...GITHUB, auth: "token" }));
    expect(outside(html)).not.toContain("A token from github.com");
    expect(words(html)).toContain("A token from github.com that can read pull requests on these repositories.");
  });

  it("says Saved, leave empty to keep, with no help sentence, when a token is saved", () => {
    const jira = renderToStaticMarkup(createElement(JiraForm, { ...JIRA, saved: true }));
    expect(jira).toContain('placeholder="Saved, leave empty to keep"');
    expect(jira).not.toContain("Leave empty to keep it.");
    const github = renderToStaticMarkup(createElement(GithubForm, { ...GITHUB, auth: "token", saved: true }));
    expect(github).toContain('placeholder="Saved, leave empty to keep"');
    expect(github).not.toContain("Leave empty to keep it.");
  });
});

describe("Host and Repositories placeholders", () => {
  it("shows the host and repository examples as placeholders", () => {
    const html = renderToStaticMarkup(createElement(GithubForm, GITHUB));
    expect(html).toContain('placeholder="github.yourcompany.com"');
    expect(html).toContain('aria-label="About the host"');
    expect(html).toMatch(/placeholder="your-org\/your-repo(\n|&#10;)your-org\/another-repo"/);
    expect(outside(html)).not.toContain("github.com, or your company");
    expect(outside(html)).not.toContain("One per line");
    expect(words(html)).toContain("One per line, as owner/repo, or paste its address.");
  });
});

describe("Estimate and LiteLLM help", () => {
  it("keeps the estimate note in a popover", () => {
    const html = renderToStaticMarkup(
      createElement(EstimateFieldForm, { options: ["Story"], value: "", connected: false, action: vi.fn() }),
    );
    expect(outside(html)).not.toContain("Plain numbers count as days");
    expect(words(html)).toContain("Plain numbers count as days");
  });

  it("keeps the LiteLLM help and the model hint in popovers, and the privacy line in the markup", () => {
    const html = renderToStaticMarkup(
      createElement(LlmForm, { url: "https://litellm.example.com", saved: true, model: "my-model" }),
    );
    expect(outside(html)).not.toContain("Writes meeting summaries");
    expect(outside(html)).not.toContain("If the check finds no model");
    expect(outside(html)).not.toContain("Saved: my-model.");
    expect(html).toContain("Recordings are not sent.");
    expect(html).toContain("Saved: my-model.");
    expect(html).toContain('aria-label="What LiteLLM receives"');
    expect(html).toContain('aria-label="About the model name"');
    expect(html).toContain('placeholder="Saved, leave empty to keep"');
    expect(html).not.toContain("Leave empty to keep it.");
  });

  it("still shows the privacy mark on Address when no address is saved", () => {
    const html = renderToStaticMarkup(createElement(LlmForm, { url: "", saved: false, model: "" }));
    expect(html).toContain('aria-label="What LiteLLM receives"');
    expect(outside(html)).not.toContain("Writes meeting summaries");
  });
});

describe("Settings page source", () => {
  it("moves each deleted paragraph's sentence into an Info mark", () => {
    const page = read("../src/app/settings/page.tsx");
    expect(page).not.toContain("hint=");
    expect(page).not.toContain("Writes meeting summaries");
    expect(page).not.toContain("Jira status names");
    expect(page).toMatch(/<Info label="About holidays">\s*Days nobody works\./);
    expect(page).toMatch(/<Info label="About Hebrew holidays">\s*Days off count as holidays\./);
    expect(page).toMatch(/<Info label="After changing">\s*Sync again after widening it\./);
    expect(read("../src/app/settings/stages.tsx")).toMatch(/<Info label="About stages">\s*Jira status names/);
    expect(read("../src/app/settings/llm-form.tsx")).toMatch(/<Info\s+label="What LiteLLM receives">/);
  });

  it("puts the remembered voices note behind an Info mark, not under the title", () => {
    const page = read("../src/app/settings/page.tsx");
    expect(page).toMatch(/<Info label="About remembered voices">\s*Kept on this computer only and never sent\./);
    expect(page).toMatch(
      /remembers\s+the person when you name it as a team member or a guest\.\s*Delete all also deletes/,
    );
    expect(page).not.toMatch(/note="Kept on this computer/);
  });

  it("shows a short line when prints exist but no team member is named", () => {
    const page = read("../src/app/settings/page.tsx");
    expect(page).toContain('"No team member voices yet"');
    expect(page).toContain('"No voices are remembered yet."');
    expect(page).not.toContain("Voice prints from your meetings are kept");
    expect(page).not.toContain("No team member's voice is remembered yet");
    expect(page).toMatch(
      /voices with no\s+name,\s+which\s+otherwise\s+stay\s+until\s+their\s+meeting\s+is\s+deleted\.\s*<\/Info>/,
    );
  });

  it("shows the sample team's connections as one button, with no card and no note", () => {
    const page = read("../src/app/settings/page.tsx");
    expect(page).not.toContain("Switch to your own data to connect them");
    expect(page).not.toContain('<Panel title="Jira, GitHub, LiteLLM and Google Calendar">');
    expect(page).toMatch(/action=\{switchMode\.bind\(null, "live"\)\}[^>]*>\s*Switch to my own data\s*</);
  });
});

describe("Estimate field with no fields listed", () => {
  it("shows a Sync Jira button, not a sentence, when Jira is connected", () => {
    const html = renderToStaticMarkup(
      createElement(EstimateFieldForm, { options: [], value: "", connected: true, action: vi.fn() }),
    );
    expect(html).toMatch(/<button[^>]*>Sync Jira<\/button>/);
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<p");
  });

  it("shows the field greyed out, with Save disabled, when Jira is not connected", () => {
    const html = renderToStaticMarkup(
      createElement(EstimateFieldForm, { options: [], value: "", connected: false, action: vi.fn() }),
    );
    expect(html).toMatch(/<input[^>]*id="estimate-field"[^>]*disabled=""[^>]*>/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Save<\/button>/);
    expect(html).not.toContain("Sync Jira");
    expect(html).not.toContain("<p");
  });

  it("keeps the field and Save enabled when fields are listed", () => {
    for (const connected of [true, false]) {
      const html = renderToStaticMarkup(
        createElement(EstimateFieldForm, { options: ["Story"], value: "", connected, action: vi.fn() }),
      );
      expect(html).not.toMatch(/<input[^>]*disabled=""/);
      expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Save<\/button>/);
      expect(html).not.toContain("Sync Jira");
    }
  });

  it("does not show the old sentence in the settings page", () => {
    expect(read("../src/app/settings/page.tsx")).not.toContain("Sync Jira to list its fields");
  });
});
