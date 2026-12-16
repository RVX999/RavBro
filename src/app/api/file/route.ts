import { NextResponse } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import { assertNoSymlinkEscape, readTextFile, safePath, writeTextFile } from "@/lib/workspace";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const p = new URL(req.url).searchParams.get("path") || "";
    return NextResponse.json({ path: p, content: await readTextFile(p) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Read failed" }, { status: 400 });
  }
}

export async function POST(req: Request) {
  try {
    const { path: p, content = "" } = await req.json();
    if (typeof p !== "string" || typeof content !== "string") throw new Error("Invalid request.");
    const { root, target } = safePath(p);
    await assertNoSymlinkEscape(target, root);
    try { await fs.access(target); throw new Error("File already exists."); } catch (e: any) { if (e.message === "File already exists.") throw e; if (e.code !== "ENOENT") throw e; }
    await writeTextFile(p, content);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Create failed" }, { status: 400 });
  }
}

export async function PUT(req: Request) {
  try {
    const { path: p, content } = await req.json();
    if (typeof p !== "string" || typeof content !== "string") throw new Error("Invalid request.");
    await writeTextFile(p, content);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Save failed" }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  try {
    const { path: p } = await req.json();
    const { root, target, relative } = safePath(p);
    await assertNoSymlinkEscape(target, root);
    const stat = await fs.lstat(target);
    if (!stat.isFile()) throw new Error("Only files can be deleted from this panel.");
    const backupDir = path.join(root, ".ravbro-backups", `delete-${Date.now()}`);
    await fs.mkdir(path.dirname(path.join(backupDir, relative)), { recursive: true });
    await fs.copyFile(target, path.join(backupDir, relative));
    await fs.unlink(target);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Delete failed" }, { status: 400 });
  }
}
