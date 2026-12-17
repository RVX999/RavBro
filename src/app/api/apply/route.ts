import { NextResponse } from "next/server";
import { validateWorkspaceDirectory, writeTextFile } from "@/lib/workspace";
export const runtime = "nodejs";
export async function POST(req: Request) {
  try {
    const { edits, workspaceDirectory = "." } = await req.json();
    if (!Array.isArray(edits) || edits.length > 24) throw new Error("Invalid edit list.");
    const selectedDirectory = await validateWorkspaceDirectory(workspaceDirectory);
    const appliedPaths: string[] = [];
    for (const edit of edits) {
      if (!edit || typeof edit.path !== "string" || typeof edit.content !== "string") throw new Error("Invalid edit.");
      const requestedPath: string = edit.path.replace(/\\/g, "/");
      if (
        !requestedPath ||
        requestedPath.length > 500 ||
        requestedPath.startsWith("/") ||
        /^[A-Za-z]:/.test(requestedPath) ||
        requestedPath.split("/").some((part) => !part || part === "." || part === "..")
      ) {
        throw new Error("Invalid edit path.");
      }
      const pathComparison = process.platform === "win32"
        ? requestedPath.toLowerCase()
        : requestedPath;
      const directoryComparison = process.platform === "win32"
        ? selectedDirectory.toLowerCase()
        : selectedDirectory;
      const alreadyWorkspaceRelative =
        selectedDirectory !== "." &&
        (pathComparison === directoryComparison || pathComparison.startsWith(`${directoryComparison}/`));
      const appliedPath =
        selectedDirectory === "." || alreadyWorkspaceRelative
          ? requestedPath
          : `${selectedDirectory}/${requestedPath}`;
      await writeTextFile(appliedPath, edit.content);
      appliedPaths.push(appliedPath);
    }
    return NextResponse.json({ ok: true, applied: edits.length, appliedPaths });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Apply failed" }, { status: 400 });
  }
}
