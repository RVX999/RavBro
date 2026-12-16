import { NextResponse } from "next/server";
import { geminiClient, GEMINI_MODEL } from "@/lib/gemini";
import { listTree, readTextFile } from "@/lib/workspace";

export const runtime = "nodejs";
export const maxDuration = 60;

async function collectFiles(nodes: any[], out: { path: string; content: string }[], maxFiles = 18) {
  for (const node of nodes) {
    if (out.length >= maxFiles) return;
    if (node.type === "directory") await collectFiles(node.children || [], out, maxFiles);
    else {
      const ext = node.name.split(".").pop()?.toLowerCase();
      if (!["php","js","jsx","ts","tsx","json","css","scss","html","md","blade.php","yml","yaml","xml","sql","env.example"].includes(ext || "")) continue;
      try {
        const content = await readTextFile(node.path);
        if (content.length < 18000) out.push({ path: node.path, content });
      } catch {}
    }
  }
}

export async function POST(req: Request) {
  try {
    const { prompt, activePath, activeContent, mode = "chat" } = await req.json();
    if (typeof prompt !== "string" || !prompt.trim()) throw new Error("Prompt is required.");
    const tree = await listTree();
    const files: { path: string; content: string }[] = [];
    await collectFiles(tree, files);
    if (activePath && typeof activeContent === "string" && !files.some(f => f.path === activePath)) {
      files.unshift({ path: activePath, content: activeContent.slice(0, 18000) });
    }
    const system = `You are RavBro, a careful senior software engineer. The user works in a local code editor.
Return ONLY valid JSON, no markdown fences, with this exact shape:
{"message":"short explanation","edits":[{"path":"relative/path","content":"complete replacement file content"}]}
For chat-only questions, return edits: [].
For edit requests, include only files that genuinely need changes. Each content must be the COMPLETE resulting file, not a diff.
Never propose paths beginning with /, containing .., or outside the workspace.
Do not invent project details. Preserve existing conventions. Do not delete files. Do not execute commands.
If context is insufficient, explain that in message and return no edits.
Mode: ${mode}.`;
    const context = files.map(f => `--- FILE: ${f.path} ---\n${f.content}`).join("\n\n");
    const ai = geminiClient();
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `${system}\n\nWORKSPACE FILES (bounded sample):\n${context}\n\nACTIVE FILE: ${activePath || "none"}\nUSER REQUEST:\n${prompt}`,
      config: { responseMimeType: "application/json", temperature: 0.2 }
    });
    const raw = response.text || "";
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.message !== "string" || !Array.isArray(parsed.edits)) throw new Error("Gemini returned an unexpected response.");
    const edits = parsed.edits.slice(0, 12).map((edit: any) => {
      if (typeof edit.path !== "string" || typeof edit.content !== "string") throw new Error("Invalid edit proposal.");
      const p = edit.path.replace(/\\/g, "/");
      if (!p || p.startsWith("/") || p.split("/").includes("..") || p.split("/").includes(".")) throw new Error("AI proposed an unsafe path.");
      if (edit.content.length > 350000) throw new Error("AI proposal exceeds file size limit.");
      return { path: p, content: edit.content };
    });
    return NextResponse.json({ message: parsed.message, edits });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "AI request failed" }, { status: 400 });
  }
}
