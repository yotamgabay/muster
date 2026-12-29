import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LlmForm } from "@/app/settings/llm-form";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));

vi.mock("@/app/settings/actions", () => ({ saveLlm: vi.fn() }));

describe("LlmForm model name field", () => {
  const render = (props: { url: string; saved: boolean; model: string }) =>
    renderToStaticMarkup(createElement(LlmForm, props));

  it("shows the Model name field once an address is saved, with no check run first", () => {
    const html = render({ url: "https://litellm.example.com", saved: true, model: "" });
    expect(html).toContain("Model name");
    expect(html).toMatch(/<input[^>]*id="llm-model"/);
  });

  it("fills the field with the saved name and says so", () => {
    const html = render({ url: "https://litellm.example.com", saved: false, model: "my-model" });
    expect(html).toMatch(/<input[^>]*id="llm-model"[^>]*value="my-model"/);
    expect(html).toContain("Saved: my-model.");
    expect(html).not.toContain("Used by default");
  });

  it("leaves the field empty with no hint when no name is saved", () => {
    const html = render({ url: "https://litellm.example.com", saved: false, model: "" });
    expect(html).toMatch(/<input[^>]*id="llm-model"[^>]*value=""/);
    expect(html).not.toMatch(/Saved: \S/);
  });

  it("hides the Model name field when no address is saved", () => {
    const html = render({ url: "", saved: false, model: "" });
    expect(html).not.toContain("llm-model");
  });

  it("passes the saved model name from the Settings page to the form", () => {
    const src = read("../src/app/settings/page.tsx");
    expect(src).toContain("model={s.llmModel}");
  });
});
