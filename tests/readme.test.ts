import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("names only buttons the Jira form really shows in the Jira Cloud section", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const jira = readme.split("### Jira Cloud")[1]?.split("\n### ")[0] ?? "";
  expect(jira).toContain("choose **Save**");
  expect(jira).not.toContain("Check connection");
  const form = readFileSync(new URL("../src/app/settings/connections.tsx", import.meta.url), "utf8");
  expect(form).toContain('"Save"');
});
