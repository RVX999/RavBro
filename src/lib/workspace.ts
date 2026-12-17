import fs from "node:fs/promises";
import path from "node:path";

const MAX_FILE_BYTES = 350_000;
const IGNORE = new Set(["node_modules", ".git", ".next", ".ravbro-backups", "vendor", "dist", "build"]);

export type WorkspaceNode = {
  name: string;
  path: string;
  type: "file" | "directory";
  children?: WorkspaceNode[];
};

export class UnsupportedWorkspaceFileError extends Error {}

export function workspaceRoot() {
  const configured = process.env.RAVBRO_WORKSPACE?.trim();
  if (!configured) throw new Error("Workspace not configured. Set RAVBRO_WORKSPACE in .env.local.");
  return path.resolve(configured);
}

export function safePath(relativePath: string) {
  const root = workspaceRoot();
  const clean = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean || clean.split("/").some((part) => part === ".." || part === ".")) {
    throw new Error("Invalid workspace path.");
  }
  const target = path.resolve(root, clean);
  if (target !== root && !target.startsWith(root + path.sep)) throw new Error("Path is outside workspace.");
  return { root, target, relative: clean };
}

export async function validateWorkspaceDirectory(value: unknown) {
  if (typeof value !== "string") throw new Error("Invalid workspace directory.");
  const input = value.trim().replace(/\\/g, "/");
  if (input === "" || input === ".") return ".";
  if (input.startsWith("/") || /^[A-Za-z]:/.test(input)) {
    throw new Error("Directory must be relative to RAVBRO_WORKSPACE.");
  }
  const relative = input.replace(/\/+$/, "");
  if (
    !relative ||
    relative.split("/").some((segment) => !segment || segment === "." || segment === "..")
  ) {
    throw new Error("Invalid workspace directory.");
  }

  const { root, target } = safePath(relative);
  await assertNoSymlinkEscape(target, root);
  const stat = await fs.stat(target);
  if (!stat.isDirectory()) throw new Error("Selected workspace path is not a folder.");
  return relative;
}

export async function assertNoSymlinkEscape(target: string, root: string) {
  let current = target;
  while (current !== root && current.startsWith(root + path.sep)) {
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink()) throw new Error("Symbolic links are not allowed in workspace operations.");
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    current = path.dirname(current);
  }
}

export async function listTree(dir = "", depth = 0): Promise<WorkspaceNode[]> {
  if (depth > 8) return [];
  const { root, target } = dir ? safePath(dir) : { root: workspaceRoot(), target: workspaceRoot() };
  await assertNoSymlinkEscape(target, root);
  const entries = await fs.readdir(target, { withFileTypes: true });
  const result: WorkspaceNode[] = [];
  for (const entry of entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))) {
    if (IGNORE.has(entry.name) || (entry.name.startsWith(".") && entry.name !== ".env.example")) continue;
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) result.push({ name: entry.name, path: rel, type: "directory", children: await listTree(rel, depth + 1) });
    else result.push({ name: entry.name, path: rel, type: "file" });
  }
  return result;
}

export async function readTextFile(relativePath: string) {
  const { root, target } = safePath(relativePath);
  await assertNoSymlinkEscape(target, root);
  const stat = await fs.stat(target);
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) {
    throw new UnsupportedWorkspaceFileError("File is not a supported text file or exceeds 350 KB.");
  }
  const buffer = await fs.readFile(target);
  if (buffer.includes(0)) {
    throw new UnsupportedWorkspaceFileError("Binary files cannot be opened in this editor.");
  }
  return buffer.toString("utf8");
}

export async function writeTextFile(relativePath: string, content: string) {
  const { root, target, relative } = safePath(relativePath);
  await assertNoSymlinkEscape(target, root);
  if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) throw new Error("File exceeds 350 KB limit.");
  await fs.mkdir(path.dirname(target), { recursive: true });
  await backupIfExists(target, root, relative);
  await fs.writeFile(target, content, "utf8");
}

export async function backupIfExists(target: string, root: string, relative: string) {
  try {
    const stat = await fs.stat(target);
    if (!stat.isFile()) return;
    const backupRoot = path.join(root, ".ravbro-backups", new Date().toISOString().replace(/[:.]/g, "-"));
    const backupTarget = path.join(backupRoot, relative);
    await fs.mkdir(path.dirname(backupTarget), { recursive: true });
    await fs.copyFile(target, backupTarget);
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
