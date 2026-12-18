# RavBro v1.0 — Local AI Code Editor

RavBro is a local-first code editor starter kit built with Next.js, Tailwind CSS, Monaco Editor, Node.js filesystem APIs and Google Gemini.

## Requirements
- Node.js 20.9 or newer
- npm
- A Google Gemini API key from https://aistudio.google.com/app/apikey

## Setup (Windows PowerShell)
1. Extract this folder.
2. Open PowerShell in the `RavBro` directory.
3. Run `npm install`.
4. Run `npm run dev`. Prisma applies database migrations automatically and creates `ravbro.sqlite` if it does not exist.
5. Open `http://127.0.0.1:3000`.
6. Open **Settings** in the left toolbar and enter your Gemini API key.
7. Put the project files you want to edit inside the `ravbro_workspace` folder.

## Setup (Linux/macOS)
```bash
npm install
npm run dev
```

## Included in v1.0
- Monaco code editor with syntax highlighting.
- Workspace file tree (bounded to the project-local `ravbro_workspace` folder).
- Read, create, rename and delete files.
- Gemini model selection from the models available to the configured API key.
- Test selected Gemini model access before using it for chat.
- Gemini chat with workspace context.
- AI edit proposals for multiple files.
- Review proposed changes before applying.
- Review and run allowlisted Laravel, JavaScript/Vite, Go, and Python setup commands one at a time.
- Automatic pre-change backups in `.ravbro-backups/`.
- Safe path validation to prevent `..` traversal and symlink escapes.

## Important safety notes
- RavBro binds Next.js to `127.0.0.1` only. Do not expose this app to your LAN or the public internet as-is.
- The API key is saved in the project-local SQLite database and is never returned to browser JavaScript. Keep `ravbro.sqlite` private.
- Model availability can depend on the API key's project, plan, and quota. Use **Test** beside the model selector to verify it with a small generation request; this test may incur a small API usage charge.
- Gemini output is treated as untrusted. Terminal access is limited to approved Laravel, JavaScript/Vite, Go, and Python scaffolding commands; each command is shown and requires explicit confirmation. Arbitrary shell commands are not supported.
- New project scaffolds are created in a named subfolder of `ravbro_workspace`. Existing workspace contents are preserved, and an existing project folder is never overwritten. Composer and npm may download packages and run their install scripts.
- AI edits are previewed and require an explicit Apply action.
- File deletion and rename are manual actions with confirmation.
- Backups are created before AI edits and overwrites.
- This is a starter kit, not a hardened multi-user production service. Add authentication, CSRF/origin protections, rate limits and audit logging before any remote deployment.

## Local database
- RavBro uses Prisma ORM with SQLite. The database file is `ravbro.sqlite` in the project root and is excluded from Git.
- `npm run dev`, `npm run build`, and `npm start` apply pending Prisma migrations automatically.
- Gemini API key settings and chat history are stored in this database.

## How AI edits work
1. RavBro reads a bounded list of text files from the selected workspace.
2. The context and instruction are sent to Gemini.
3. Gemini returns JSON containing proposed file paths and complete replacement contents.
4. The proposal is displayed in the review panel.
5. You click **Apply changes** to write the files. Existing files are backed up first.

Large/binary files are skipped. The initial context limit is deliberately conservative; extend it carefully.

## Troubleshooting
- `Gemini API key is not configured`: open **Settings** and save a Gemini API key.
- Workspace files do not appear: place them inside the project’s `ravbro_workspace` folder.
- `Path is outside workspace`: check the path and ensure it does not escape the configured workspace.
- If npm reports package compatibility issues, use Node.js 20.9+ and run `npm install` again.
