import type { Metadata } from "next";
import { listDirectory, listMembers } from "@/lib/db";
import { TeamList } from "./team-list";

export const metadata: Metadata = { title: "Team" };

export default function TeamPage() {
  return <TeamList members={listMembers()} directory={listDirectory()} />;
}
