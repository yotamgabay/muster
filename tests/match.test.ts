import { expect, it } from "vitest";
import { suggestLinks } from "@/app/team/match";
import type { DirectoryUser, Member } from "@/lib/types";

const member = (name: string, over: Partial<Member> = {}): Member => ({
  id: 1,
  name,
  role: "",
  groupName: "",
  focus: 100,
  jiraAccountId: null,
  githubLogin: null,
  active: true,
  ...over,
});
const github = (id: string): DirectoryUser => ({ source: "github", id, name: id });
const suggested = (m: Member, directory: DirectoryUser[], others: Member[] = []) =>
  suggestLinks(m, [m, ...others], directory).map((s) => s.id);

it("recognises logins built from a name, and near misses in long names", () => {
  expect(suggested(member("Dana Okafor"), [github("danaok")])).toEqual(["danaok"]);
  expect(suggested(member("Maya Lindqvist"), [github("mlindq")])).toEqual(["mlindq"]);
  for (const typo of ["mayalindqvis", "mayalindqvistt", "mayalindkvist"])
    expect(suggested(member("Maya Lindqvist"), [github(typo)]), typo).toEqual([typo]);
  expect(suggested(member("Maya Lindqvist"), [github("mayalindkvis")])).toEqual([]);
});

it("offers nothing when two accounts fit, or the account is taken in any case", () => {
  expect(suggested(member("Dana Okafor"), [github("danaok"), github("dokafor")])).toEqual([]);
  const other = member("Someone", { id: 2, githubLogin: "DanaOk" });
  expect(suggested(member("Dana Okafor"), [github("danaok")], [other])).toEqual([]);
});
