import { NextResponse } from "next/server";
import { listTree, workspaceRoot } from "@/lib/workspace";

export const runtime = "nodejs";
export async function GET() {
  try {
    const tree = await listTree();
    return NextResponse.json({ root: workspaceRoot(), tree });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Workspace error" }, { status: 400 });
  }
}
