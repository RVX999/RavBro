import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { assertNoSymlinkEscape, workspaceRoot } from "@/lib/workspace";

export type WorkspaceCommand = {
  executable:
    | "composer" | "php" | "npm" | "pnpm" | "yarn" | "bun" | "go"
    | "python" | "py" | "uv" | "poetry" | "pipenv" | "bundle"
    | "cargo" | "dotnet" | "mvn" | "gradle" | "mkdir";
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
const VITE_TEMPLATES = new Set(["vanilla", "vanilla-ts", "react", "react-ts"]);
const PROJECT_DIRECTORY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const WORKSPACE_DIRECTORY_SEGMENT_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9 _.-]{0,62}[A-Za-z0-9_-])?$/;
const COMPOSER_PACKAGE_PATTERN = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/;
const NPM_PACKAGE_PATTERN = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i;
const SIMPLE_PACKAGE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const GO_MODULE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*(?:@[A-Za-z0-9][A-Za-z0-9._-]*)?$/;

function isWorkspaceRelativeDirectory(value: string) {
  return (
    value === "." ||
    (value.length <= 240 &&
      value
        .split("/")
        .every((segment) => WORKSPACE_DIRECTORY_SEGMENT_PATTERN.test(segment)))
  );
}

function isClassName(value: string) {
  return /^[A-Za-z_][A-Za-z0-9_]*(?:\\[A-Za-z_][A-Za-z0-9_]*)*$/.test(value);
}

function containsOnlyPackages(values: string[], pattern: RegExp, maximum = 3) {
  return values.length > 0 && values.length <= maximum && values.every((value) => pattern.test(value));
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

function validateArtisanDatabaseCommand(args: string[]) {
  if (args[0] !== "artisan") return false;
  return (
    (args.length === 2 &&
      ["migrate", "db:seed", "migrate:status"].includes(args[1])) ||
    (args.length === 3 && args[1] === "migrate" && args[2] === "--seed")
  );
}

export function validateWorkspaceCommand(value: unknown): WorkspaceCommand {
  if (!value || typeof value !== "object") throw new Error("Invalid terminal command.");
  const candidate = value as Record<string, unknown>;
  const cwd = candidate.cwd === undefined ? "." : candidate.cwd;
  if (
    ![
      "composer", "php", "npm", "pnpm", "yarn", "bun", "go", "python", "py",
      "uv", "poetry", "pipenv", "bundle", "cargo", "dotnet", "mvn", "gradle", "mkdir",
    ].includes(
      candidate.executable as string,
    ) ||
    typeof cwd !== "string" ||
    !isWorkspaceRelativeDirectory(cwd) ||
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
  const isComposerRequire =
    candidate.executable === "composer" &&
    args[0] === "require" &&
    containsOnlyPackages(args.slice(1).filter((argument) => argument !== "--dev"), COMPOSER_PACKAGE_PATTERN) &&
    args.slice(1).filter((argument) => argument === "--dev").length <= 1 &&
    args.slice(1).every((argument) => argument === "--dev" || COMPOSER_PACKAGE_PATTERN.test(argument));
  const isApprovedArtisan =
    candidate.executable === "php" &&
    (validateArtisanCommand(args) || validateArtisanDatabaseCommand(args));
  const isNpmInit =
    candidate.executable === "npm" &&
    cwd !== "." &&
    args.length === 2 &&
    args[0] === "init" &&
    args[1] === "-y";
  const isViteScaffold =
    candidate.executable === "npm" &&
    args.length === 6 &&
    args[0] === "create" &&
    args[1] === "vite@latest" &&
    PROJECT_DIRECTORY_PATTERN.test(args[2]) &&
    args[3] === "--" &&
    args[4] === "--template" &&
    VITE_TEMPLATES.has(args[5]);
  const isNpmInstall =
    ["npm", "pnpm", "yarn", "bun"].includes(candidate.executable as string) &&
    args.length === 1 &&
    args[0] === "install";
  const isNpmCi = candidate.executable === "npm" && args.length === 1 && args[0] === "ci";
  const isComposerInstall =
    candidate.executable === "composer" && args.length === 1 && args[0] === "install";
  const packageFlags = ["--save-dev", "-D"];
  const isNpmPackageAdd =
    ["npm", "pnpm", "yarn", "bun"].includes(candidate.executable as string) &&
    ["install", "i", "add"].includes(args[0]) &&
    args.some((argument, index) => index > 0 && !packageFlags.includes(argument)) &&
    args.slice(1).filter((argument) => !packageFlags.includes(argument)).every((argument) => NPM_PACKAGE_PATTERN.test(argument)) &&
    args.slice(1).filter((argument) => !packageFlags.includes(argument)).length <= 3 &&
    args.slice(1).filter((argument) => packageFlags.includes(argument)).length <= 1;
  const isPythonRequirementsInstall =
    ["python", "py"].includes(candidate.executable as string) &&
    args.length === 5 &&
    args[0] === "-m" &&
    args[1] === "pip" &&
    args[2] === "install" &&
    args[3] === "-r" &&
    ["requirements.txt", "requirements-dev.txt"].includes(args[4]);
  const isPythonPackageInstall =
    ["python", "py"].includes(candidate.executable as string) &&
    args.length === 4 &&
    args[0] === "-m" &&
    args[1] === "pip" &&
    args[2] === "install" &&
    SIMPLE_PACKAGE_PATTERN.test(args[3]);
  const isUvSync = candidate.executable === "uv" && args.length === 1 && args[0] === "sync";
  const isUvAdd = candidate.executable === "uv" && args.length === 2 && args[0] === "add" && SIMPLE_PACKAGE_PATTERN.test(args[1]);
  const isPoetryInstall = candidate.executable === "poetry" && args.length === 1 && args[0] === "install";
  const isPoetryAdd = candidate.executable === "poetry" && args.length === 2 && args[0] === "add" && SIMPLE_PACKAGE_PATTERN.test(args[1]);
  const isPipenvInstall = candidate.executable === "pipenv" && args.length >= 1 && args.length <= 4 && args[0] === "install" && args.slice(1).every((argument) => SIMPLE_PACKAGE_PATTERN.test(argument));
  const isGoDependencyInstall =
    candidate.executable === "go" &&
    args.length === 2 &&
    args[0] === "mod" &&
    ["download", "tidy"].includes(args[1]);
  const isGoGet = candidate.executable === "go" && args.length === 2 && args[0] === "get" && GO_MODULE_PATTERN.test(args[1]);
  const isBundleInstall = candidate.executable === "bundle" && args.length === 1 && args[0] === "install";
  const isBundleAdd = candidate.executable === "bundle" && args.length === 2 && args[0] === "add" && SIMPLE_PACKAGE_PATTERN.test(args[1]);
  const isCargoFetch = candidate.executable === "cargo" && args.length === 1 && args[0] === "fetch";
  const isCargoAdd = candidate.executable === "cargo" && args.length === 2 && args[0] === "add" && SIMPLE_PACKAGE_PATTERN.test(args[1]);
  const isDotnetRestore = candidate.executable === "dotnet" && args.length === 1 && args[0] === "restore";
  const isDotnetAddPackage = candidate.executable === "dotnet" && args.length === 3 && args[0] === "add" && args[1] === "package" && SIMPLE_PACKAGE_PATTERN.test(args[2]);
  const isMavenDependencyResolve =
    candidate.executable === "mvn" && args.length === 1 && args[0] === "dependency:resolve";
  const isGradleDependencyReport =
    candidate.executable === "gradle" && args.length === 1 && args[0] === "dependencies";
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
    args.length === 1 &&
    PROJECT_DIRECTORY_PATTERN.test(args[0]);

  if (
    !isCreateProject &&
    !isInstallBreeze &&
    !isApprovedArtisan &&
    !isComposerRequire &&
    !isNpmInit &&
    !isViteScaffold &&
    !isNpmInstall &&
    !isNpmCi &&
    !isNpmPackageAdd &&
    !isComposerInstall &&
    !isPythonRequirementsInstall &&
    !isPythonPackageInstall &&
    !isUvSync &&
    !isUvAdd &&
    !isPoetryInstall &&
    !isPoetryAdd &&
    !isPipenvInstall &&
    !isGoDependencyInstall &&
    !isGoGet &&
    !isBundleInstall &&
    !isBundleAdd &&
    !isCargoFetch &&
    !isCargoAdd &&
    !isDotnetRestore &&
    !isDotnetAddPackage &&
    !isMavenDependencyResolve &&
    !isGradleDependencyReport &&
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
  const requireAnyEntry = async (names: string[], message: string) => {
    for (const name of names) {
      try {
        await requireEntry(name);
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    throw new Error(message);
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
    await requireMissingEntry(workingDirectory, command.args[2], "A folder with this project name already exists in the current directory.");
    return workingDirectory;
  }
  if (command.executable === "mkdir") {
    await requireMissingEntry(workingDirectory, command.args[0], "A folder with this project name already exists in the current directory.");
    return workingDirectory;
  }

  if (
    command.executable === "composer" &&
    ["install", "require"].includes(command.args[0])
  ) {
    await requireEntry("composer.json");
    return workingDirectory;
  }
  if (command.executable === "php" && command.args[1] === "breeze:install") {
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
  if (
    command.executable === "npm" &&
    ["install", "i", "add"].includes(command.args[0])
  ) {
    await requireEntry("package.json");
    return workingDirectory;
  }
  if (command.executable === "npm" && command.args[0] === "ci") {
    await requireEntry("package.json");
    await requireAnyEntry(
      ["package-lock.json", "npm-shrinkwrap.json"],
      "npm ci requires package-lock.json or npm-shrinkwrap.json.",
    );
    return workingDirectory;
  }
  if (
    ["pnpm", "yarn", "bun"].includes(command.executable) &&
    ["install", "add"].includes(command.args[0])
  ) {
    await requireEntry("package.json");
    return workingDirectory;
  }
  if ((command.executable === "python" || command.executable === "py") && command.args[1] === "pip") {
    if (command.args[3] === "-r") await requireEntry(command.args[4]);
    return workingDirectory;
  }
  if (command.executable === "uv" || command.executable === "poetry") {
    await requireEntry("pyproject.toml");
    return workingDirectory;
  }
  if (command.executable === "pipenv") {
    await requireEntry("Pipfile");
    return workingDirectory;
  }
  if (command.executable === "go" && command.args[0] === "mod" && command.args[1] !== "init") {
    await requireEntry("go.mod");
    return workingDirectory;
  }
  if (command.executable === "bundle") {
    await requireEntry("Gemfile");
    return workingDirectory;
  }
  if (command.executable === "cargo") {
    await requireEntry("Cargo.toml");
    return workingDirectory;
  }
  if (command.executable === "dotnet") {
    const projectFiles = (await fs.readdir(workingDirectory)).filter(
      (name) => name.endsWith(".sln") || name.endsWith(".csproj"),
    );
    await requireAnyEntry(
      projectFiles,
      "dotnet restore requires a .sln or .csproj file in the selected directory.",
    );
    return workingDirectory;
  }
  if (command.executable === "mvn") {
    await requireEntry("pom.xml");
    return workingDirectory;
  }
  if (command.executable === "gradle") {
    await requireAnyEntry(
      ["build.gradle", "build.gradle.kts"],
      "gradle dependencies requires build.gradle or build.gradle.kts.",
    );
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

export async function runWorkspaceCommand(
  command: WorkspaceCommand,
  options: { signal?: AbortSignal; onOutput?: (output: string) => void } = {},
) {
  const root = workspaceRoot();
  const rootStat = await fs.stat(root);
  if (!rootStat.isDirectory()) throw new Error("Workspace path is not a directory.");
  const workingDirectory = await ensureCommandPreconditions(command, root);
  if (options.signal?.aborted) {
    return { exitCode: 1, output: "", cancelled: true };
  }

  if (command.executable === "mkdir") {
    const output = `Created folder ${command.args[0]} in ${command.cwd === "." ? "the workspace root" : command.cwd}.`;
    await fs.mkdir(path.join(workingDirectory, command.args[0]));
    options.onOutput?.(output);
    return {
      exitCode: 0,
      output,
      cancelled: false,
    };
  }

  return new Promise<{ exitCode: number; output: string; cancelled: boolean }>(
    (resolve, reject) => {
      let output = "";
      let cancelled = false;
      let completed = false;
      let killTimeout: ReturnType<typeof setTimeout> | undefined;

      const finish = (result: { exitCode: number; output: string; cancelled: boolean }) => {
        if (completed) return;
        completed = true;
        if (killTimeout) clearTimeout(killTimeout);
        options.signal?.removeEventListener("abort", cancel);
        resolve(result);
      };
      const appendOutput = (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        output += text;
        if (output.length > MAX_OUTPUT_LENGTH) {
          output = output.slice(-MAX_OUTPUT_LENGTH);
        }
        options.onOutput?.(text);
      };

      let child;
      try {
        child = spawn(command.executable, command.args, {
          cwd: workingDirectory,
          env: { ...process.env, COMPOSER_NO_INTERACTION: "1" },
          shell: process.platform === "win32",
          detached: process.platform !== "win32",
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

      const cancel = () => {
        if (completed) return;
        cancelled = true;
        if (process.platform === "win32" && child.pid) {
          const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
            stdio: "ignore",
            windowsHide: true,
          });
          killer.once("error", () => child.kill());
        } else if (child.pid) {
          try {
            process.kill(-child.pid, "SIGTERM");
            killTimeout = setTimeout(() => {
              try {
                process.kill(-child.pid!, "SIGKILL");
              } catch {
                child.kill("SIGKILL");
              }
            }, 2_000);
          } catch {
            child.kill("SIGTERM");
          }
        } else {
          child.kill("SIGTERM");
        }
      };

      child.stdout.on("data", appendOutput);
      child.stderr.on("data", appendOutput);
      child.once("error", (error) => {
        if (completed) return;
        completed = true;
        if (killTimeout) clearTimeout(killTimeout);
        options.signal?.removeEventListener("abort", cancel);
        reject(
          new Error(
            `Could not start ${command.executable}: ${error.message}. Check that it is installed and available on PATH.`,
          ),
        );
      });
      child.once("close", (code) => {
        finish({ exitCode: code ?? 1, output, cancelled });
      });
      options.signal?.addEventListener("abort", cancel, { once: true });
      if (options.signal?.aborted) cancel();
    },
  );
}
