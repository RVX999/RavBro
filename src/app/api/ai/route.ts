import { NextResponse } from "next/server";
import { geminiClient, GEMINI_MODEL, normalizeModelName } from "@/lib/gemini";
import {
  listTree,
  readTextFile,
  UnsupportedWorkspaceFileError,
  type WorkspaceNode,
} from "@/lib/workspace";
import { validateWorkspaceCommand } from "@/lib/terminal";

export const runtime = "nodejs";
export const maxDuration = 60;

function projectDirectoryFromPrompt(prompt: string, fallback: string) {
  const named = prompt.match(
    /\b(?:bernama|named|called)\s+([A-Za-z0-9][A-Za-z0-9._ -]{0,80})/i,
  );
  const rawName = named?.[1]
    .replace(/\s+(?:dengan|with|for|yang|using|fitur|features)\b[\s\S]*$/i, "")
    .trim();
  const directory = rawName
    ?.replace(/[^A-Za-z0-9._ -]/g, "")
    .replace(/[ ._-]+/g, (separator) => (separator.includes(".") ? "." : "-"))
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 64);
  return directory && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(directory)
    ? directory
    : fallback;
}

async function collectFiles(nodes: WorkspaceNode[], out: { path: string; content: string }[], maxFiles = 18) {
  for (const node of nodes) {
    if (out.length >= maxFiles) return;
    if (node.type === "directory") await collectFiles(node.children || [], out, maxFiles);
    else {
      const ext = node.name.split(".").pop()?.toLowerCase();
      if (!["php","js","jsx","ts","tsx","json","css","scss","html","md","yml","yaml","xml","sql"].includes(ext || "") && !node.name.endsWith(".env.example")) continue;
      try {
        const content = await readTextFile(node.path);
        if (content.length < 18000) out.push({ path: node.path, content });
      } catch (error) {
        if (!(error instanceof UnsupportedWorkspaceFileError)) throw error;
      }
    }
  }
}

export async function POST(req: Request) {
  try {
    const { prompt, activePath, activeContent, mode = "chat", model = GEMINI_MODEL } = await req.json();
    if (typeof prompt !== "string" || !prompt.trim()) throw new Error("Prompt is required.");
    const selectedModel = normalizeModelName(model);
    const tree = await listTree();
    const files: { path: string; content: string }[] = [];
    await collectFiles(tree, files);
    if (activePath && typeof activeContent === "string" && !files.some(f => f.path === activePath)) {
      files.unshift({ path: activePath, content: activeContent.slice(0, 18000) });
    }
    const system = `You are RavBro, a careful senior software engineer. The user works in a local code editor.
Return ONLY valid JSON, no markdown fences, with this exact shape:
{"message":"short explanation","edits":[{"path":"relative/path","content":"complete replacement file content"}],"commands":[{"executable":"composer, php, npm, go, python, py, or mkdir","args":["argument"],"cwd":"workspace-relative project folder or .","purpose":"why this generator is needed"}]}
For chat-only questions, return edits: [] and commands: [].
For edit requests, include only files that genuinely need changes. Each content must be the COMPLETE resulting file, not a diff.
Never propose paths beginning with /, containing .., or outside the workspace.
Do not invent project details. Preserve existing conventions. Do not delete files.
When the user asks to scaffold or generate files, you may propose up to 6 commands, but only use these exact safe generator forms:
- mkdir PROJECT_DIR (create one new folder directly inside the workspace)
- composer create-project laravel/laravel PROJECT_DIR
- composer require laravel/breeze --dev (set cwd to PROJECT_DIR)
- php artisan breeze:install react (set cwd to PROJECT_DIR)
- php artisan make:model|make:controller|make:migration|make:request|make:middleware|make:factory|make:seeder|make:policy|make:command|make:job|make:event|make:listener|make:notification|make:resource|make:rule|make:cast|make:enum|make:exception|make:channel|make:mail|make:test NAME [supported generator flags]
- npm init -y (set cwd to a folder created with mkdir)
- npm create vite@latest PROJECT_DIR -- --template vanilla|vanilla-ts|react|react-ts
- npm install (set cwd to a folder containing package.json)
- go mod init MODULE_PATH (set cwd to a folder created with mkdir)
- python -m venv .venv or py -m venv .venv (set cwd to a folder created with mkdir)
Represent commands as executable plus an args array, never a shell command string. For example:
{"executable":"composer","args":["create-project","laravel/laravel","RavLetter"],"cwd":".","purpose":"Create the Laravel project in a new workspace folder"}
Project folders must be a single safe folder name (letters, numbers, dot, underscore, or hyphen), not "." or "..". Use the project name from the user's request as a slug. Set cwd to that folder for follow-up commands. New project folders may be created inside a non-empty workspace, but never overwrite an existing folder.
Supported flags for artisan generators are --api, --all, --factory, --migration, --pivot, --policy, --resource, --seed, -a, -c, -f, -m, -r, -s.
Never propose any other executable, shell syntax, arbitrary scripts, migrations, database operations, destructive commands, or commands that start a long-running server. The UI requires explicit user approval unless the user has enabled its Allow all mode, which automatically runs proposed commands in order.
An empty workspace is not a reason to refuse a scaffold request. When scaffolding, create a named project subfolder inside the workspace. For Laravel with Inertia and React, propose the Laravel project, Breeze install, and React scaffolding steps. For JavaScript, Go, and Python, use the matching approved starter commands above and also propose relevant source files when requested.
When proposing a starter command, do not also propose file edits for files that command creates, such as package.json, go.mod, or Vite scaffold files.
If context is insufficient, explain that in message and return no edits and no commands.
Mode: ${mode}.`;
    const context = files.map(f => `--- FILE: ${f.path} ---\n${f.content}`).join("\n\n");
    const ai = geminiClient();
    const response = await ai.models.generateContent({
      model: selectedModel,
      contents: `${system}\n\nWORKSPACE FILES (bounded sample):\n${context}\n\nACTIVE FILE: ${activePath || "none"}\nUSER REQUEST:\n${prompt}`,
      config: { responseMimeType: "application/json", temperature: 0.2 }
    });
    const raw = response.text || "";
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.message !== "string" || !Array.isArray(parsed.edits)) throw new Error("Gemini returned an unexpected response.");
    if (parsed.commands !== undefined && !Array.isArray(parsed.commands)) {
      throw new Error("Gemini returned an invalid command proposal.");
    }
    const edits = parsed.edits.slice(0, 12).map((edit: any) => {
      if (typeof edit.path !== "string" || typeof edit.content !== "string") throw new Error("Invalid edit proposal.");
      const p = edit.path.replace(/\\/g, "/");
      if (!p || p.startsWith("/") || p.split("/").includes("..") || p.split("/").includes(".")) throw new Error("AI proposed an unsafe path.");
      if (edit.content.length > 350000) throw new Error("AI proposal exceeds file size limit.");
      return { path: p, content: edit.content };
    });
    let commands = (parsed.commands || []).slice(0, 6).map(validateWorkspaceCommand);
    let message = parsed.message;
    const requestsScaffolding =
      /\b(create|init|initialize|scaffold|setup|build|start|generate|project|application|app|proyek|buat|inisialisasi|bangun|mulai|aplikasi)\b/i.test(prompt);
    const requestsLaravelInertia =
      /\blaravel\b/i.test(prompt) && /\binertia\b/i.test(prompt);
    const requestsJavaScript =
      /\b(javascript|js|node(?:\.js)?|vite|react)\b/i.test(prompt);
    const requestsGo =
      /\bgolang\b|\bgo(?:lang)?\s+(?:project|app|module|bernama|named)\b|\b(?:project|app|aplikasi)(?:\s+baru)?\s+go\b|\b(?:pakai|using|dengan) go\b/i.test(prompt);
    const requestsPython = /\bpython\b/i.test(prompt);
    if (requestsScaffolding && commands.length === 0) {
      if (requestsLaravelInertia) {
        const projectName = projectDirectoryFromPrompt(prompt, "laravel-app");
        commands = [
          {
            executable: "composer",
            args: ["create-project", "laravel/laravel", projectName],
            cwd: ".",
            purpose: "Create a Laravel project in a new workspace folder.",
          },
          {
            executable: "composer",
            args: ["require", "laravel/breeze", "--dev"],
            cwd: projectName,
            purpose: "Install Laravel Breeze, which provides the Inertia React scaffold.",
          },
          {
            executable: "php",
            args: ["artisan", "breeze:install", "react"],
            cwd: projectName,
            purpose: "Generate the Inertia React application scaffold.",
          },
        ];
        message =
          `Saya siapkan project Laravel Inertia React di folder "${projectName}" dalam workspace. Tinjau lalu jalankan setiap perintah satu per satu.`;
      } else if (requestsJavaScript && edits.length === 0) {
        const projectName = projectDirectoryFromPrompt(prompt, "javascript-app");
        const template = /\breact\b/i.test(prompt)
          ? /\btypescript|ts\b/i.test(prompt)
            ? "react-ts"
            : "react"
          : /\bvite\b/i.test(prompt)
            ? /\btypescript|ts\b/i.test(prompt)
              ? "vanilla-ts"
              : "vanilla"
            : "";
        commands = template
          ? [
              {
                executable: "npm",
                args: ["create", "vite@latest", projectName, "--", "--template", template],
                cwd: ".",
                purpose: `Scaffold a JavaScript project in a new folder using the Vite ${template} template.`,
              },
              {
                executable: "npm",
                args: ["install"],
                cwd: projectName,
                purpose: "Install dependencies declared by the generated package.json.",
              },
            ]
          : [
              {
                executable: "mkdir",
                args: [projectName],
                cwd: ".",
                purpose: "Create a new folder for the JavaScript project.",
              },
              {
                executable: "npm",
                args: ["init", "-y"],
                cwd: projectName,
                purpose: "Initialize a JavaScript package in the new project folder.",
              },
            ];
        message =
          `Saya siapkan project JavaScript di folder "${projectName}" dalam workspace. Tinjau lalu jalankan setiap perintah satu per satu.`;
      } else if (requestsGo && edits.length === 0) {
        const projectName = projectDirectoryFromPrompt(prompt, "go-app");
        const moduleName = projectName.toLowerCase().replace(/_/g, "-");
        commands = [
          {
            executable: "mkdir",
            args: [projectName],
            cwd: ".",
            purpose: "Create a new folder for the Go project.",
          },
          {
            executable: "go",
            args: ["mod", "init", `example.com/${moduleName}`],
            cwd: projectName,
            purpose: "Initialize the Go module; change the module path if you have a repository URL.",
          },
        ];
        message =
          `Saya siapkan project Go di folder "${projectName}". Sesuaikan module path bila project memiliki URL repository.`;
      } else if (requestsPython && edits.length === 0) {
        const projectName = projectDirectoryFromPrompt(prompt, "python-app");
        commands = [
          {
            executable: "mkdir",
            args: [projectName],
            cwd: ".",
            purpose: "Create a new folder for the Python project.",
          },
          {
            executable: process.platform === "win32" ? "py" : "python",
            args: ["-m", "venv", ".venv"],
            cwd: projectName,
            purpose: "Create an isolated Python virtual environment in the project folder.",
          },
        ];
        message =
          `Saya siapkan project Python di folder "${projectName}". Tinjau lalu jalankan setiap perintah satu per satu.`;
      }
    }
    return NextResponse.json({ message, edits, commands });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "AI request failed" }, { status: 400 });
  }
}
