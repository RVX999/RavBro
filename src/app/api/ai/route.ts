import { NextResponse } from "next/server";
import { jsonrepair } from "jsonrepair";
import { geminiClient, GEMINI_MODEL, normalizeModelName } from "@/lib/gemini";
import {
  listTree,
  readTextFile,
  UnsupportedWorkspaceFileError,
  validateWorkspaceDirectory,
  type WorkspaceNode,
} from "@/lib/workspace";
import { validateWorkspaceCommand, type WorkspaceCommand } from "@/lib/terminal";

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

const CONTEXT_EXTENSIONS = new Set([
  "php", "js", "jsx", "ts", "tsx", "mjs", "cjs", "vue", "svelte", "mdx",
  "py", "pyi", "go", "rs", "java", "kt", "rb", "cs", "ex", "exs", "dart",
  "gradle", "kts", "csproj", "fsproj", "json", "toml", "ini", "yaml", "yml",
  "xml", "sql", "prisma", "css", "scss", "html", "md", "sh", "txt",
]);
const CONTEXT_FILENAMES = new Set([
  "requirements.txt", "pipfile", "pipfile.lock", "go.mod", "go.sum", "cargo.toml",
  "cargo.lock", "gemfile", "gemfile.lock", "pom.xml", "dockerfile", "makefile",
  "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts",
]);

function flattenFiles(nodes: WorkspaceNode[], files: WorkspaceNode[] = []) {
  for (const node of nodes) {
    if (node.type === "directory") flattenFiles(node.children || [], files);
    else files.push(node);
  }
  return files;
}

function contextPriority(filePath: string) {
  const file = filePath.toLowerCase();
  if (/(^|\/)(composer\.json|package\.json|pyproject\.toml|requirements\.txt|pipfile|go\.mod|cargo\.toml|gemfile|pom\.xml|build\.gradle(\.kts)?|[^/]+\.csproj)$/.test(file)) return 0;
  if (/(^|\/)(next\.config\.[^/]+|vite\.config\.[^/]+|tsconfig\.json|jsconfig\.json|prisma\.schema|drizzle\.config\.[^/]+|manage\.py|settings\.py|middleware\.(js|ts))$/.test(file)) return 1;
  if (/(^|\/)routes\/(web|api|auth)\.php$/.test(file) || /(^|\/)(urls|asgi|wsgi)\.py$/.test(file) || /(^|\/)config\/routes\.rb$/.test(file)) return 2;
  if (/(^|\/)(database\/migrations|db\/migrate|migrations|alembic)\//.test(file) || /(^|\/)prisma\/schema\.prisma$/.test(file)) return 3;
  if (/(^|\/)database\/seeders\//.test(file)) return 4;
  if (/(^|\/)(app\/(models|http\/controllers|http\/middleware|http\/requests)|models|controllers|middleware|routers|schemas)\//.test(file) || /(^|\/)(models|views|serializers|schemas|routes|router|controllers|handlers|services|main|app)\.(py|go|js|jsx|ts|tsx)$/.test(file)) return 5;
  if (/(^|\/)(src\/(app|pages|routes|server|api|components)|app\/(api|routes)|pages|cmd|internal|pkg)\//.test(file) || /(^|\/)(app|src\/app)\/(page|layout|route|loading|error|not-found)\.(js|jsx|ts|tsx)$/.test(file)) return 6;
  if (/(^|\/)(resources\/(views|js|css)|templates|views|tests|test)\//.test(file)) return 7;
  if (/(^|\/)(config|settings)\//.test(file)) return 8;
  return 10;
}

function flattenWorkspacePaths(nodes: WorkspaceNode[], paths: string[] = []) {
  for (const node of nodes) {
    if (paths.length >= 2_000) break;
    paths.push(node.type === "directory" ? `${node.path}/` : node.path);
    if (node.type === "directory") flattenWorkspacePaths(node.children || [], paths);
  }
  return paths;
}

function summarizeWorkspace(nodes: WorkspaceNode[]) {
  return flattenWorkspacePaths(nodes)
    .sort((left, right) =>
      contextPriority(left) - contextPriority(right) || left.localeCompare(right),
    )
    .slice(0, 300);
}

function extractJsonObject(raw: string) {
  const text = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  const start = text.indexOf("{");
  if (start < 0) throw new Error("Gemini response does not contain a JSON object.");

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else if (character === "{") depth += 1;
    else if (character === "}" && --depth === 0) return text.slice(start, index + 1);
  }
  throw new Error("Gemini response contains an incomplete JSON object.");
}

function escapeInvalidJsonStringCharacters(json: string) {
  let output = "";
  let inString = false;

  for (let index = 0; index < json.length; index += 1) {
    const character = json[index];
    if (!inString) {
      output += character;
      if (character === '"') inString = true;
      continue;
    }

    if (character === '"') {
      output += character;
      inString = false;
      continue;
    }

    if (character === "\\") {
      const next = json[index + 1];
      if (next && '"\\/bfnrt'.includes(next)) {
        output += character + next;
        index += 1;
      } else if (next === "u" && /^[0-9a-fA-F]{4}$/.test(json.slice(index + 2, index + 6))) {
        output += json.slice(index, index + 6);
        index += 5;
      } else {
        output += "\\\\";
      }
      continue;
    }

    const code = character.charCodeAt(0);
    if (code < 0x20) {
      output += code === 0x0a
        ? "\\n"
        : code === 0x0d
          ? "\\r"
          : code === 0x09
            ? "\\t"
            : `\\u${code.toString(16).padStart(4, "0")}`;
    } else {
      output += character;
    }
  }

  return output;
}

function parseModelResponse(raw: string) {
  const text = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  const candidates = [text];
  try {
    const extracted = extractJsonObject(text);
    if (extracted !== text) candidates.push(extracted);
  } catch {
    // Let jsonrepair handle incomplete or malformed JSON boundaries.
  }

  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch (error) {
      lastError = error;
    }
    try {
      return JSON.parse(escapeInvalidJsonStringCharacters(candidate));
    } catch (error) {
      lastError = error;
    }
    try {
      return JSON.parse(jsonrepair(escapeInvalidJsonStringCharacters(candidate)));
    } catch (error) {
      lastError = error;
    }
    try {
      return JSON.parse(jsonrepair(candidate));
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(
    `Gemini returned invalid JSON: ${lastError instanceof Error ? lastError.message : "Unable to repair response."}`,
  );
}

function normalizeConversationHistory(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((message) => {
      if (
        !message ||
        typeof message !== "object" ||
        !["user", "assistant"].includes((message as Record<string, unknown>).role as string) ||
        typeof (message as Record<string, unknown>).text !== "string"
      ) return [];
      const entry = message as { role: "user" | "assistant"; text: string };
      return [{ role: entry.role, text: entry.text.slice(-12_000) }];
    })
    .slice(-30);
}

async function collectFiles(
  nodes: WorkspaceNode[],
  out: { path: string; content: string }[],
  maxFiles = 36,
  maxCharacters = 240_000,
) {
  const candidates = flattenFiles(nodes)
    .filter((node) => {
      const extension = node.name.split(".").pop()?.toLowerCase();
      return (
        CONTEXT_EXTENSIONS.has(extension || "") ||
        CONTEXT_FILENAMES.has(node.name.toLowerCase()) ||
        node.name.endsWith(".env.example")
      );
    })
    .sort((left, right) =>
      contextPriority(left.path) - contextPriority(right.path) || left.path.localeCompare(right.path),
    );
  let characters = 0;
  for (const node of candidates) {
    if (out.length >= maxFiles || characters >= maxCharacters) break;
    try {
      const content = await readTextFile(node.path);
      if (content.length >= 18_000 || characters + content.length > maxCharacters) continue;
      out.push({ path: node.path, content });
      characters += content.length;
    } catch (error) {
      if (!(error instanceof UnsupportedWorkspaceFileError)) throw error;
    }
  }
}

export async function POST(req: Request) {
  try {
    const {
      prompt,
      activePath,
      activeContent,
      workspaceDirectory = ".",
      conversationHistory = [],
      mode = "chat",
      model = GEMINI_MODEL,
    } = await req.json();
    if (typeof prompt !== "string" || !prompt.trim()) throw new Error("Prompt is required.");
    const selectedDirectory = await validateWorkspaceDirectory(workspaceDirectory);
    const recentConversation = normalizeConversationHistory(conversationHistory);
    const selectedModel = normalizeModelName(model);
    const tree = await listTree(selectedDirectory === "." ? "" : selectedDirectory);
    const files: { path: string; content: string }[] = [];
    await collectFiles(tree, files);
    const workspaceStructure = summarizeWorkspace(tree).join("\n") || "(empty directory)";
    if (activePath && typeof activeContent === "string" && !files.some(f => f.path === activePath)) {
      files.unshift({ path: activePath, content: activeContent.slice(0, 18000) });
    }
    const system = `You are RavBro, a careful senior software engineer. The user works in a local code editor.
  Respond in the user's language; use Indonesian when the request is in Indonesian. Keep code identifiers and framework conventions unchanged.
Return ONLY valid JSON, no markdown fences, with this exact shape:
{"message":"short explanation","edits":[{"path":"relative/path","content":"complete replacement file content"}],"commands":[{"executable":"composer, php, npm, pnpm, yarn, bun, go, python, py, uv, poetry, pipenv, bundle, cargo, dotnet, mvn, gradle, or mkdir","args":["argument"],"cwd":"directory path relative to the selected project directory or .","purpose":"why this generator is needed"}]}
When source code inside a JSON string contains a literal backslash, encode it as \\; encode line breaks as \n and never emit raw control characters inside JSON strings. The decoded file content must preserve the original source code exactly.
For chat-only questions, return edits: [] and commands: [].
For edit requests, include every required new or updated file, up to 24 edits. Each content must be the COMPLETE resulting file, not a diff.
Never propose paths beginning with /, containing .., or outside the workspace.
Do not invent project details. Preserve existing conventions. Do not delete files.
For Laravel requests, inspect the workspace structure and the Laravel-specific files provided in context. Follow the installed Laravel version and existing Inertia React conventions. Honor user-specified paths such as app/Http/Controllers/, app/Models/, app/Http/Middleware/, database/migrations/, and database/seeders/. A missing model, controller, migration, seeder, route, or page is not insufficient context: create the necessary files in the project's expected directories and connect them to the existing application. If a users migration or related table already exists, extend/reuse it instead of creating duplicates. For requested migrations and seeders, include their registration/wiring where the project requires it. Do not omit requested requirements just because related feature files do not exist yet.
For every other project, identify its stack and version from its manifests and workspace structure before editing. For Node.js, inspect package.json, lockfiles, scripts, tsconfig/jsconfig, and the existing app structure; preserve Next.js App Router versus Pages Router, or the existing Express/Vite/Nest conventions. For Python, inspect pyproject.toml, requirements.txt, manage.py, and existing Django/FastAPI/Flask package structure. For Go, inspect go.mod and follow the existing cmd/, internal/, pkg/, router, and test conventions. Apply the same approach to other detected stacks: use their existing manifest, entrypoints, routing, data/schema, tests, and UI conventions rather than imposing Laravel paths. A missing required file is a reason to create and wire it into the detected framework, not to stop.
For any requested change, map all required files against the workspace tree. Return edit paths relative to the selected project directory by default (for example app/Http/Controllers/LetterController.php). If reusing an existing file path shown in workspace context that already includes the selected-directory prefix, returning that exact workspace-relative path is also valid. Create missing source, config, schema/migration, test, or UI files as complete edits and connect them to existing entrypoints. Do not assume a file exists just because a framework normally has one, and do not omit a required file because it was not in the sampled contents.
For letter-management requests, implement the full requested flow: persist letter type and year-aware sequential numbers safely, render the requested number formats consistently, and replace the exact {no_surat} token in uploaded document templates. Reuse an existing document-processing dependency if present; if none exists, explain the supported format and add the smallest appropriate dependency/configuration rather than claiming the task is impossible. Preserve uploaded originals when producing a numbered output.
When the user asks to scaffold, generate files, or run required setup, you may propose up to 6 commands, but only use these exact allowlisted command forms:
- mkdir PROJECT_DIR (create one new folder directly inside the workspace)
- composer create-project laravel/laravel PROJECT_DIR
- composer require laravel/breeze --dev (set cwd to PROJECT_DIR)
- php artisan breeze:install react (set cwd to PROJECT_DIR)
- php artisan make:model|make:controller|make:migration|make:request|make:middleware|make:factory|make:seeder|make:policy|make:command|make:job|make:event|make:listener|make:notification|make:resource|make:rule|make:cast|make:enum|make:exception|make:channel|make:mail|make:test NAME [supported generator flags]
- php artisan migrate, php artisan migrate --seed, php artisan db:seed, php artisan migrate:status
- composer install (requires composer.json)
- composer require vendor/package [--dev] (up to 3 package names; requires composer.json)
- npm install or npm ci, pnpm install, yarn install, bun install (requires package.json)
- npm install package or npm i package; pnpm add package; yarn add package; bun add package (up to 3 package names, optional --save-dev or -D; requires package.json)
- python -m pip install -r requirements.txt|requirements-dev.txt or py -m pip install -r requirements.txt|requirements-dev.txt
- python -m pip install package or py -m pip install package
- uv sync or poetry install (requires pyproject.toml); pipenv install (requires Pipfile)
- uv add package, poetry add package, pipenv install package
- go mod download or go mod tidy (requires go.mod)
- go get module/path[@version] (requires go.mod)
- bundle install (Gemfile), cargo fetch (Cargo.toml), dotnet restore (.sln/.csproj), mvn dependency:resolve (pom.xml), gradle dependencies (build.gradle/build.gradle.kts)
- bundle add gem, cargo add crate, dotnet add package package
- npm init -y (set cwd to a folder created with mkdir)
- npm create vite@latest PROJECT_DIR -- --template vanilla|vanilla-ts|react|react-ts
- npm install (set cwd to a folder containing package.json)
- go mod init MODULE_PATH (set cwd to a folder created with mkdir)
- python -m venv .venv or py -m venv .venv (set cwd to a folder created with mkdir)
Represent commands as executable plus an args array, never a shell command string. For example:
{"executable":"composer","args":["create-project","laravel/laravel","RavLetter"],"cwd":".","purpose":"Create the Laravel project in a new workspace folder"}
Project folders must be a single safe folder name (letters, numbers, dot, underscore, or hyphen), not "." or "..". Use the project name from the user's request as a slug. The selected web-interface directory is the base working directory; use cwd "." for that directory and relative subpaths such as "RavLetter" for child directories. Never repeat the selected directory in cwd, use an absolute path, "..", or shell cd syntax. New project folders may be created inside a non-empty workspace, but never overwrite an existing folder.
The current directory selected in the web interface is "${selectedDirectory}". Treat it as the base for every terminal command; cwd paths are relative to this selected directory. The server will resolve and verify the final path inside ravbro_workspace.
Supported flags for artisan generators are --api, --all, --factory, --migration, --pivot, --policy, --resource, --seed, -a, -c, -f, -m, -r, -s.
Never propose any other executable, shell syntax, arbitrary scripts, database command, destructive migration command such as migrate:fresh or migrate:rollback, or command that starts a long-running server. The listed Artisan migration, seeding, and status commands are allowed and still require explicit user approval unless the user has enabled Allow all, which runs them automatically. Migration and seeder source files requested by the user must be created as ordinary file edits.
Before returning commands, check that every command exactly matches an allowlisted form. If a needed setup command is not allowlisted, do not propose it; return the available source-file edits and explain the limitation in message.
An empty workspace is not a reason to refuse a scaffold request. When scaffolding, create a named project subfolder inside the workspace. For Laravel with Inertia and React, propose the Laravel project, Breeze install, and React scaffolding steps. For JavaScript, Go, and Python, use the matching approved starter commands above and also propose relevant source files when requested.
When proposing a starter command, do not also propose file edits for files that command creates, such as package.json, go.mod, or Vite scaffold files.
Only return no edits when the request is genuinely ambiguous or unrelated to the available project. Do not refuse because a requested class, migration, seeder, or view is absent; use the workspace structure and create what is missing.
when you want to create new project such as new laravel, react, go, or python project, dont propose the mkdir command, just use language-specific commands such as npm create vite@latest or go mod init.
Mode: ${mode}.`;
  const context = files.map(f => `--- FILE: ${f.path} ---\n${f.content}`).join("\n\n");
    const ai = await geminiClient();
    const response = await ai.models.generateContent({
      model: selectedModel,
      contents: `${system}\n\nRECENT CONVERSATION (context only; the current request takes precedence):\n${recentConversation.map((message) => `${message.role === "user" ? "USER" : "RAVBRO"}: ${message.text}`).join("\n\n") || "(no previous messages)"}\n\nWORKSPACE STRUCTURE (selected directory: ${selectedDirectory}):\n${workspaceStructure}\n\nRELEVANT WORKSPACE FILES (prioritized sample):\n${context}\n\nACTIVE FILE: ${activePath || "none"}\nUSER REQUEST:\n${prompt}`,
      config: { responseMimeType: "application/json", temperature: 0.2 }
    });
    const raw = response.text || "";
    const parsed = parseModelResponse(raw);
    if (!parsed || typeof parsed.message !== "string" || !Array.isArray(parsed.edits)) throw new Error("Gemini returned an unexpected response.");
    if (parsed.commands !== undefined && !Array.isArray(parsed.commands)) {
      throw new Error("Gemini returned an invalid command proposal.");
    }
    const edits = parsed.edits.slice(0, 24).map((edit: any) => {
      if (typeof edit.path !== "string" || typeof edit.content !== "string") throw new Error("Invalid edit proposal.");
      const p = edit.path.replace(/\\/g, "/");
      if (!p || p.startsWith("/") || p.split("/").includes("..") || p.split("/").includes(".")) throw new Error("AI proposed an unsafe path.");
      if (edit.content.length > 350000) throw new Error("AI proposal exceeds file size limit.");
      return { path: p, content: edit.content };
    });
    let commands: WorkspaceCommand[] = [];
    const rejectedCommands: string[] = [];
    for (const candidate of (parsed.commands || []).slice(0, 6)) {
      try {
        commands.push(validateWorkspaceCommand(candidate));
      } catch (error) {
        const proposal = candidate && typeof candidate === "object"
          ? candidate as Record<string, unknown>
          : {};
        const executable = typeof proposal.executable === "string" ? proposal.executable : "unknown";
        const args = Array.isArray(proposal.args)
          ? proposal.args.filter((argument): argument is string => typeof argument === "string")
          : [];
        const commandText = [executable, ...args].join(" ").slice(0, 180);
        const reason = error instanceof Error ? error.message : "Command validation failed.";
        rejectedCommands.push(`${commandText}: ${reason}`);
      }
    }
    let message = parsed.message;
    if (rejectedCommands.length) {
      const indonesianPrompt = /\b(buat|tolong|perintah|surat|aplikasi|bisa|untuk|dengan|yang|tambahkan|ubah|perbaiki)\b/i.test(prompt);
      const details = rejectedCommands.join("; ");
      message += indonesianPrompt
        ? `\n\nPerintah terminal dilewati karena tidak termasuk daftar aman: ${details}. Perubahan file dan perintah lain yang valid tetap tersedia.`
        : `\n\nUnsupported terminal command(s) were skipped: ${details}. Valid file edits and allowed commands are preserved.`;
    }
    const requestsScaffolding =
      /\b(create|init|initialize|scaffold|setup|build|start|generate|project|application|app|proyek|buat|inisialisasi|bangun|mulai|aplikasi)\b/i.test(prompt);
    const requestsLaravelInertia =
      /\blaravel\b/i.test(prompt) && /\binertia\b/i.test(prompt);
    const requestsJavaScript =
      /\b(javascript|js|node(?:\.js)?|vite|react)\b/i.test(prompt);
    const requestsGo =
      /\bgolang\b|\bgo(?:lang)?\s+(?:project|app|module|bernama|named)\b|\b(?:project|app|aplikasi)(?:\s+baru)?\s+go\b|\b(?:pakai|using|dengan) go\b/i.test(prompt);
    const requestsPython = /\bpython\b/i.test(prompt);
    if (requestsScaffolding && commands.length === 0 && rejectedCommands.length === 0) {
      if (requestsLaravelInertia) {
        const projectName = projectDirectoryFromPrompt(prompt, "laravel-app");
        const projectDirectory = projectName;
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
            cwd: projectDirectory,
            purpose: "Install Laravel Breeze, which provides the Inertia React scaffold.",
          },
          {
            executable: "php",
            args: ["artisan", "breeze:install", "react"],
            cwd: projectDirectory,
            purpose: "Generate the Inertia React application scaffold.",
          },
        ];
        message =
          `Saya siapkan project Laravel Inertia React di folder "${projectName}" dalam workspace. Tinjau lalu jalankan setiap perintah satu per satu.`;
      } else if (requestsJavaScript && edits.length === 0) {
        const projectName = projectDirectoryFromPrompt(prompt, "javascript-app");
        const projectDirectory = projectName;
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
                cwd: projectDirectory,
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
                cwd: projectDirectory,
                purpose: "Initialize a JavaScript package in the new project folder.",
              },
            ];
        message =
          `Saya siapkan project JavaScript di folder "${projectName}" dalam workspace. Tinjau lalu jalankan setiap perintah satu per satu.`;
      } else if (requestsGo && edits.length === 0) {
        const projectName = projectDirectoryFromPrompt(prompt, "go-app");
        const projectDirectory = projectName;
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
            cwd: projectDirectory,
            purpose: "Initialize the Go module; change the module path if you have a repository URL.",
          },
        ];
        message =
          `Saya siapkan project Go di folder "${projectName}". Sesuaikan module path bila project memiliki URL repository.`;
      } else if (requestsPython && edits.length === 0) {
        const projectName = projectDirectoryFromPrompt(prompt, "python-app");
        const projectDirectory = projectName;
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
            cwd: projectDirectory,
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
