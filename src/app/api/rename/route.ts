import { NextResponse } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import { assertNoSymlinkEscape, safePath } from "@/lib/workspace";
export const runtime = "nodejs";
export async function POST(req: Request) {
  try {
    const { from, to } = await req.json();
    const a = safePath(from), b = safePath(to);
    await assertNoSymlinkEscape(a.target, a.root);
    await assertNoSymlinkEscape(b.target, b.root);
    await fs.mkdir(path.dirname(b.target), { recursive: true });
    await fs.rename(a.target, b.target);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Rename failed" }, { status: 400 });
  }
}
