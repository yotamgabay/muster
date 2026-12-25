import type { Metadata } from "next";
import { listDirectory, listMembers } from "@/lib/db";
import { TeamList } from "./team-list";

export const metadata: Metadata = { title: "Manage team" };

export default function ManageTeamPage() {
  return <TeamList members={listMembers()} directory={listDirectory()} />;
}
