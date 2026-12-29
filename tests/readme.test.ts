import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { en } from "@/strings/en";

it("names only buttons the Jira form really shows in the Jira Cloud section", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const jira = readme.split("### Jira Cloud")[1]?.split("\n### ")[0] ?? "";
  expect(jira).toContain("choose **Save**");
  expect(jira).not.toContain("Check connection");
  expect(en.settings.save).toBe("Save");
});

it("tells the GitHub lead to choose Save after Check connection", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const section = readme.split("### GitHub and GitHub Enterprise")[1]?.split("\n### ")[0] ?? "";
  const step = section.split("\n").find((line) => line.startsWith("2. ")) ?? "";
  expect(step).toContain("**Check connection**");
  expect(step).toContain("**Save**");
  expect(step.indexOf("**Save**")).toBeGreaterThan(step.indexOf("**Check connection**"));
  expect(en.settings.save).toBe("Save");
  expect(en.settings.connection.check).toBe("Check connection");
});

it("says when development time ends without a linked pull request", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const row = readme.split("\n").find((line) => line.startsWith("| Development time |")) ?? "";
  expect(row).toContain("until the pull request is ready for review, so draft time counts here");
  expect(row).toContain("Without a linked pull request, until the first move into a review status");
});
