import type { Metadata } from "next";
import { getMode, listDirectory, listMembers } from "@/lib/db";
import { storedByMember } from "./stored";
import { TeamList } from "./team-list";

export const metadata: Metadata = { title: "Manage team" };

export default function ManageTeamPage() {
  const mode = getMode();
  return (
    <TeamList key={mode} members={listMembers()} directory={listDirectory()} mode={mode} stored={storedByMember()} />
  );
}
