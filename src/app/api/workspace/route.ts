import { NextResponse } from "next/server";
import { listTree, validateWorkspaceDirectory, workspaceRoot } from "@/lib/workspace";

export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    const requestedDirectory = new URL(request.url).searchParams.get("directory") ?? ".";
    const directory = await validateWorkspaceDirectory(requestedDirectory);
    const tree = await listTree(directory === "." ? "" : directory);
    return NextResponse.json({ root: workspaceRoot(), directory, tree });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Workspace error" }, { status: 400 });
  }
}
