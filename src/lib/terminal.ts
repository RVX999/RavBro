import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { assertNoSymlinkEscape, workspaceRoot } from "@/lib/workspace";

export type WorkspaceCommand = {
  executable: "composer" | "php" | "npm" | "go" | "python" | "py" | "mkdir";
  args: string[];
  cwd: string;
  purpose: string;
};

const ARTISAN_GENERATORS = new Set([
  "make:cast",
  "make:channel",
  "make:command",
  "make:controller",
  "make:enum",
  "make:event",
  "make:exception",
  "make:factory",
  "make:job",
  "make:listener",
  "make:mail",
  "make:middleware",
  "make:migration",
  "make:model",
  "make:notification",
  "make:policy",
  "make:request",
  "make:resource",
  "make:rule",
  "make:seeder",
  "make:test",
]);
const GENERATOR_OPTIONS = new Set([
  "--api",
  "--all",
  "--factory",
  "--migration",
  "--pivot",
  "--policy",
  "--resource",
  "--seed",
  "-a",
  "-c",
  "-f",
  "-m",
  "-r",
  "-s",
]);
const MAX_OUTPUT_LENGTH = 60_000;
const COMMAND_TIMEOUT_MS = 5 * 60 * 1000;
const VITE_TEMPLATES = new Set(["vanilla", "vanilla-ts", "react", "react-ts"]);
const PROJECT_DIRECTORY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function isClassName(value: string) {
  return /^[A-Za-z_][A-Za-z0-9_]*(?:\\[A-Za-z_][A-Za-z0-9_]*)*$/.test(value);
}

function validateArtisanCommand(args: string[]) {
  if (args[0] !== "artisan") return false;
  if (args[1] === "breeze:install") return args.length === 3 && args[2] === "react";
  if (!ARTISAN_GENERATORS.has(args[1]) || args.length < 3) return false;

  const [generator, name, ...options] = args.slice(1);
  if (generator === "make:migration") {
    if (!/^[a-z][a-z0-9_]*$/.test(name) || options.length > 0) return false;
  } else if (!isClassName(name)) {
    return false;
  }

  return options.every((option) => GENERATOR_OPTIONS.has(option));
}

export function validateWorkspaceCommand(value: unknown): WorkspaceCommand {
  if (!value || typeof value !== "object") throw new Error("Invalid terminal command.");
  const candidate = value as Record<string, unknown>;
  const cwd = candidate.cwd === undefined ? "." : candidate.cwd;
  if (
    !["composer", "php", "npm", "go", "python", "py", "mkdir"].includes(
      candidate.executable as string,
    ) ||
    typeof cwd !== "string" ||
    (cwd !== "." && !PROJECT_DIRECTORY_PATTERN.test(cwd)) ||
    !Array.isArray(candidate.args) ||
    candidate.args.length > 12 ||
    !candidate.args.every(
      (argument) =>
        typeof argument === "string" &&
        argument.length > 0 &&
        argument.length <= 120 &&
        !/[&|<>^()%!"'`\r\n]/.test(argument),
    ) ||
    typeof candidate.purpose !== "string" ||
    !candidate.purpose.trim() ||
    candidate.purpose.length > 240
  ) {
    throw new Error("Invalid terminal command.");
  }

  const args = candidate.args as string[];
  const isCreateProject =
    candidate.executable === "composer" &&
    cwd === "." &&
    args.length === 3 &&
    args[0] === "create-project" &&
    args[1] === "laravel/laravel" &&
    PROJECT_DIRECTORY_PATTERN.test(args[2]);
  const isInstallBreeze =
    candidate.executable === "composer" &&
    args.length === 3 &&
    args[0] === "require" &&
    args[1] === "laravel/breeze" &&
    args[2] === "--dev";
  const isApprovedArtisan =
    candidate.executable === "php" && validateArtisanCommand(args);
  const isNpmInit =
    candidate.executable === "npm" &&
    cwd !== "." &&
    args.length === 2 &&
    args[0] === "init" &&
    args[1] === "-y";
  const isViteScaffold =
    candidate.executable === "npm" &&
    cwd === "." &&
    args.length === 6 &&
    args[0] === "create" &&
    args[1] === "vite@latest" &&
    PROJECT_DIRECTORY_PATTERN.test(args[2]) &&
    args[3] === "--" &&
    args[4] === "--template" &&
    VITE_TEMPLATES.has(args[5]);
  const isNpmInstall =
    candidate.executable === "npm" &&
    cwd !== "." &&
    args.length === 1 &&
    args[0] === "install";
  const isGoModuleInit =
    candidate.executable === "go" &&
    cwd !== "." &&
    args.length === 3 &&
    args[0] === "mod" &&
    args[1] === "init" &&
    /^[A-Za-z0-9][A-Za-z0-9.-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/.test(args[2]);
  const isPythonVirtualEnv =
    (candidate.executable === "python" || candidate.executable === "py") &&
    cwd !== "." &&
    args.length === 3 &&
    args[0] === "-m" &&
    args[1] === "venv" &&
    args[2] === ".venv";
  const isMakeDirectory =
    candidate.executable === "mkdir" &&
    cwd === "." &&
    args.length === 1 &&
    PROJECT_DIRECTORY_PATTERN.test(args[0]);

  if (
    !isCreateProject &&
    !isInstallBreeze &&
    !isApprovedArtisan &&
    !isNpmInit &&
    !isViteScaffold &&
    !isNpmInstall &&
    !isGoModuleInit &&
    !isPythonVirtualEnv &&
    !isMakeDirectory
  ) {
    throw new Error("This terminal command is not in RavBro's allowed generator list.");
  }

  return {
    executable: candidate.executable as WorkspaceCommand["executable"],
    args,
    cwd,
    purpose: candidate.purpose.trim(),
  };
}

async function ensureCommandPreconditions(command: WorkspaceCommand, root: string) {
  const workingDirectory = path.resolve(root, command.cwd);
  if (workingDirectory !== root && !workingDirectory.startsWith(root + path.sep)) {
    throw new Error("Command directory is outside the workspace.");
  }
  await assertNoSymlinkEscape(workingDirectory, root);
  const workingStat = await fs.stat(workingDirectory);
  if (!workingStat.isDirectory()) throw new Error("Command directory is not a folder.");

  const requireEntry = async (name: string) => {
    const target = path.join(workingDirectory, name);
    await assertNoSymlinkEscape(target, root);
    await fs.access(target);
  };
  const requireMissingEntry = async (
    directory: string,
    name: string,
    message: string,
  ) => {
    const target = path.join(directory, name);
    await assertNoSymlinkEscape(target, root);
    try {
      await fs.lstat(target);
      throw new Error(message);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  };
  if (
    (command.executable === "composer" && command.args[0] === "create-project") ||
    (command.executable === "npm" && command.args[0] === "create")
  ) {
    await requireMissingEntry(root, command.args[2], "A folder with this project name already exists in the workspace.");
    return workingDirectory;
  }
  if (command.executable === "mkdir") {
    await requireMissingEntry(root, command.args[0], "A folder with this project name already exists in the workspace.");
    return workingDirectory;
  }

  if (command.executable === "composer" || command.args[1] === "breeze:install") {
    await requireEntry("composer.json");
    await requireEntry("artisan");
    return workingDirectory;
  }

  if (command.executable === "php") {
    await requireEntry("artisan");
    return workingDirectory;
  }
  if (command.executable === "npm" && command.args[0] === "init") {
    await requireMissingEntry(
      workingDirectory,
      "package.json",
      "package.json already exists; npm init is not allowed to overwrite it.",
    );
    return workingDirectory;
  }
  if (command.executable === "npm" && command.args[0] === "install") {
    await requireEntry("package.json");
    return workingDirectory;
  }
  if (command.executable === "go") {
    await requireMissingEntry(
      workingDirectory,
      "go.mod",
      "go.mod already exists; go mod init is not allowed to overwrite it.",
    );
    return workingDirectory;
  }
  if (command.executable === "python" || command.executable === "py") {
    await requireMissingEntry(workingDirectory, ".venv", "A .venv folder already exists.");
  }
  return workingDirectory;
}

export async function runWorkspaceCommand(command: WorkspaceCommand) {
  const root = workspaceRoot();
  const rootStat = await fs.stat(root);
  if (!rootStat.isDirectory()) throw new Error("Workspace path is not a directory.");
  const workingDirectory = await ensureCommandPreconditions(command, root);

  if (command.executable === "mkdir") {
    await fs.mkdir(path.join(root, command.args[0]));
    return {
      exitCode: 0,
      output: `Created folder ${command.args[0]} in the workspace.`,
      timedOut: false,
    };
  }

  return new Promise<{ exitCode: number; output: string; timedOut: boolean }>(
    (resolve, reject) => {
      let output = "";
      let timedOut = false;
      let completed = false;
      let timeout: ReturnType<typeof setTimeout>;
      let killTimeout: ReturnType<typeof setTimeout> | undefined;

      const finish = (result: { exitCode: number; output: string; timedOut: boolean }) => {
        if (completed) return;
        completed = true;
        clearTimeout(timeout);
        if (killTimeout) clearTimeout(killTimeout);
        resolve(result);
      };
      const appendOutput = (chunk: Buffer) => {
        output += chunk.toString("utf8");
        if (output.length > MAX_OUTPUT_LENGTH) {
          output = output.slice(-MAX_OUTPUT_LENGTH);
        }
      };

      let child;
      try {
        child = spawn(command.executable, command.args, {
          cwd: workingDirectory,
          env: { ...process.env, COMPOSER_NO_INTERACTION: "1" },
          shell: process.platform === "win32",
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
      } catch (error) {
        reject(
          new Error(
            `Could not start ${command.executable}: ${
              error instanceof Error ? error.message : "unknown process error"
            }`,
          ),
        );
        return;
      }

      child.stdout.on("data", appendOutput);
      child.stderr.on("data", appendOutput);
      child.once("error", (error) => {
        if (completed) return;
        completed = true;
        clearTimeout(timeout);
        reject(
          new Error(
            `Could not start ${command.executable}: ${error.message}. Check that it is installed and available on PATH.`,
          ),
        );
      });
      child.once("close", (code) => {
        finish({ exitCode: code ?? 1, output, timedOut });
      });
      timeout = setTimeout(() => {
        timedOut = true;
        child.kill();
        killTimeout = setTimeout(
          () => finish({ exitCode: 1, output, timedOut: true }),
          5_000,
        );
      }, COMMAND_TIMEOUT_MS);
    },
  );
}
