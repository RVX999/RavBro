import { NextResponse } from "next/server";
import { writeTextFile } from "@/lib/workspace";
export const runtime = "nodejs";
export async function POST(req: Request) {
  try {
    const { edits } = await req.json();
    if (!Array.isArray(edits) || edits.length > 24) throw new Error("Invalid edit list.");
    for (const edit of edits) {
      if (!edit || typeof edit.path !== "string" || typeof edit.content !== "string") throw new Error("Invalid edit.");
      await writeTextFile(edit.path, edit.content);
    }
    return NextResponse.json({ ok: true, applied: edits.length });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Apply failed" }, { status: 400 });
  }
}
