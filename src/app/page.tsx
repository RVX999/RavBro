"use client";

import Editor from "@monaco-editor/react";
import { useCallback, useEffect, useRef, useState } from "react";
import CreateFileModal from "./CreateFileModal";
import ChangeDirectoryModal from "./ChangeDirectoryModal";
import {
  AlertCircle,
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  File,
  FilePlus2,
  Files,
  Folder,
  FolderOpen,
  GitBranch,
  Loader2,
  MessageSquare,
  Play,
  RefreshCw,
  Save,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Terminal,
  WandSparkles,
  X,
} from "lucide-react";

type NodeItem = {
  name: string;
  path: string;
  type: "file" | "directory";
  children?: NodeItem[];
};
type OpenFileTab = { path: string; content: string; savedContent: string };
type Edit = { path: string; content: string };
type CommandProposal = {
  executable:
    | "composer" | "php" | "npm" | "pnpm" | "yarn" | "bun" | "go"
    | "python" | "py" | "uv" | "poetry" | "pipenv" | "bundle"
    | "cargo" | "dotnet" | "mvn" | "gradle" | "mkdir";
  args: string[];
  cwd: string;
  purpose: string;
};
type ChatMessage = { role: "user" | "assistant"; text: string };
type GeminiModel = { name: string; displayName: string; description?: string };

const CHAT_HISTORY_KEY = "ravbro.chatHistory";
const MAX_CHAT_TURNS = 15;
const MAX_CHAT_MESSAGE_LENGTH = 12_000;
const INITIAL_CHAT_MESSAGE: ChatMessage = {
  role: "assistant",
  text: "Hi! I'm RavBro, your local AI coding partner. Open a file and tell me what you want to build, fix, or understand.",
};

function trimConversationHistory(messages: ChatMessage[]) {
  const turns: ChatMessage[][] = [];
  for (const message of messages) {
    const trimmedMessage = {
      ...message,
      text: message.text.slice(0, MAX_CHAT_MESSAGE_LENGTH),
    };
    if (message.role === "user") turns.push([trimmedMessage]);
    else if (turns.length) turns[turns.length - 1].push(trimmedMessage);
  }
  return turns.slice(-MAX_CHAT_TURNS).flat();
}

function trimChatMessages(messages: ChatMessage[]) {
  const greeting = messages[0]?.text === INITIAL_CHAT_MESSAGE.text ? [messages[0]] : [];
  return [...greeting, ...trimConversationHistory(messages.slice(greeting.length))];
}

function validChatMessages(value: unknown): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((message): ChatMessage[] =>
    message &&
    typeof message === "object" &&
    ((message as ChatMessage).role === "user" || (message as ChatMessage).role === "assistant") &&
    typeof (message as ChatMessage).text === "string"
      ? [{
          role: (message as ChatMessage).role,
          text: (message as ChatMessage).text,
        }]
      : [],
  );
}

function languageFor(path: string) {
  const ext = path.split(".").pop()?.toLowerCase();
  const languages: Record<string, string> = {
    php: "php",
    js: "javascript",
    jsx: "javascript",
    ts: "typescript",
    tsx: "typescript",
    json: "json",
    css: "css",
    scss: "scss",
    html: "html",
    md: "markdown",
    sql: "sql",
    yml: "yaml",
    yaml: "yaml",
    xml: "xml",
    sh: "shell",
  };
  return languages[ext || ""] || "plaintext";
}

function Tree({
  nodes,
  active,
  onOpen,
}: {
  nodes: NodeItem[];
  active: string;
  onOpen: (node: NodeItem) => void;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  return (
    <div>
      {nodes.map((node) => (
        <div key={node.path}>
          <button
            className={`flex h-[27px] w-full items-center gap-[7px] whitespace-nowrap px-2 text-left text-[11px] ${
              active === node.path
                ? "bg-[#1c3557] text-[#dceaff]"
                : "text-[#a8b5c8] hover:bg-[#1c293b]"
            }`}
            onClick={() =>
              node.type === "directory"
                ? setExpanded((value) => ({
                    ...value,
                    [node.path]: !value[node.path],
                  }))
                : onOpen(node)
            }
          >
            {node.type === "directory" ? (
              expanded[node.path] ? (
                <ChevronDown className="h-[14px] w-[14px] shrink-0 text-[#8295b0]" />
              ) : (
                <ChevronRight className="h-[14px] w-[14px] shrink-0 text-[#8295b0]" />
              )
            ) : (
              <span className="w-[14px] shrink-0" />
            )}
            {node.type === "directory" ? (
              expanded[node.path] ? (
                <FolderOpen className="h-[14px] w-[14px] shrink-0 text-[#8295b0]" />
              ) : (
                <Folder className="h-[14px] w-[14px] shrink-0 text-[#8295b0]" />
              )
            ) : (
              <File className="h-[14px] w-[14px] shrink-0 text-[#8295b0]" />
            )}
            <span className="overflow-hidden text-ellipsis">{node.name}</span>
          </button>
          {node.type === "directory" && expanded[node.path] && (
            <div className="pl-[13px]">
              <Tree nodes={node.children || []} active={active} onOpen={onOpen} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export default function Home() {
  const [tree, setTree] = useState<NodeItem[]>([]);
  const [root, setRoot] = useState("");
  const [currentDirectory, setCurrentDirectory] = useState(".");
  const currentDirectoryRef = useRef(".");
  const [directoryModalOpen, setDirectoryModalOpen] = useState(false);
  const [directoryBusy, setDirectoryBusy] = useState(false);
  const [directoryError, setDirectoryError] = useState("");
  const [fileTabs, setFileTabs] = useState<OpenFileTab[]>([]);
  const [activePath, setActivePath] = useState("");
  const [chat, setChat] = useState<ChatMessage[]>([INITIAL_CHAT_MESSAGE]);
  const [chatHistoryLoaded, setChatHistoryLoaded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [apiKeyConfigured, setApiKeyConfigured] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("Connecting to local workspace…");
  const [error, setError] = useState("");
  const [edits, setEdits] = useState<Edit[]>([]);
  const [createFileOpen, setCreateFileOpen] = useState(false);
  const [createFileBusy, setCreateFileBusy] = useState(false);
  const [createFileError, setCreateFileError] = useState("");
  const [commands, setCommands] = useState<CommandProposal[]>([]);
  const [commandRunning, setCommandRunning] = useState<number | null>(null);
  const [allowAllCommands, setAllowAllCommands] = useState(false);
  const commandAbortController = useRef<AbortController | null>(null);
  const autoRunAttempted = useRef(new Set<number>());
  const [commandResults, setCommandResults] = useState<
    Record<number, { ok: boolean; output: string }>
  >({});
  const [proposalMessage, setProposalMessage] = useState("");
  const [tab, setTab] = useState<"assistant" | "changes">("assistant");
  const [models, setModels] = useState<GeminiModel[]>([]);
  const [selectedModel, setSelectedModel] = useState("");
  const [modelsLoading, setModelsLoading] = useState(true);
  const [modelTesting, setModelTesting] = useState(false);
  const [modelNotice, setModelNotice] = useState("");
  const [modelTestPassed, setModelTestPassed] = useState<boolean | null>(null);
  const activeTab = fileTabs.find((fileTab) => fileTab.path === activePath);
  const content = activeTab?.content ?? "";
  const savedContent = activeTab?.savedContent ?? "";
  const dirty = content !== savedContent;
  const setContent = (nextContent: string) => {
    setFileTabs((tabs) => tabs.map((fileTab) =>
      fileTab.path === activePath ? { ...fileTab, content: nextContent } : fileTab,
    ));
  };
  const setSavedContent = (nextSavedContent: string) => {
    setFileTabs((tabs) => tabs.map((fileTab) =>
      fileTab.path === activePath ? { ...fileTab, savedContent: nextSavedContent } : fileTab,
    ));
  };
  const resolveEditPath = (editPath: string) =>
    currentDirectory === "." ||
    editPath === currentDirectory ||
    editPath.startsWith(`${currentDirectory}/`)
      ? editPath
      : `${currentDirectory}/${editPath}`;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/history");
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);

        let history = validChatMessages(data.messages);
        if (!history.length) {
          try {
            const legacyHistory = window.localStorage.getItem(CHAT_HISTORY_KEY);
            if (legacyHistory) history = validChatMessages(JSON.parse(legacyHistory));
          } catch {
            window.localStorage.removeItem(CHAT_HISTORY_KEY);
          }
        }
        if (!cancelled) setChat([INITIAL_CHAT_MESSAGE, ...trimConversationHistory(history)]);
      } catch (caught) {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : "Could not load chat history.");
        }
      } finally {
        if (!cancelled) setChatHistoryLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!chatHistoryLoaded) return;
    const timeout = window.setTimeout(() => {
      void fetch("/api/history", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: trimConversationHistory(chat) }),
      })
        .then(async (response) => {
          const data = await response.json();
          if (!response.ok) throw new Error(data.error);
          window.localStorage.removeItem(CHAT_HISTORY_KEY);
        })
        .catch((caught) => {
          setError(caught instanceof Error ? caught.message : "Could not save chat history.");
        });
    }, 500);
    return () => window.clearTimeout(timeout);
  }, [chat, chatHistoryLoaded]);

  const refresh = useCallback(async (directory = currentDirectoryRef.current) => {
    try {
      const response = await fetch(`/api/workspace?directory=${encodeURIComponent(directory)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      currentDirectoryRef.current = data.directory;
      setCurrentDirectory(data.directory);
      window.sessionStorage.setItem("ravbro.currentDirectory", data.directory);
      setTree(data.tree);
      setRoot(data.root);
      setStatus("Local workspace connected");
      setError("");
      return null;
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Connection failed";
      setStatus("Workspace unavailable");
      setError(message);
      return message;
    }
  }, []);

  useEffect(() => {
    const savedDirectory = window.sessionStorage.getItem("ravbro.currentDirectory") || ".";
    void refresh(savedDirectory).then((message) => {
      if (message && savedDirectory !== ".") {
        window.sessionStorage.removeItem("ravbro.currentDirectory");
        void refresh(".");
      }
    });
  }, [refresh]);

  const loadModels = useCallback(async () => {
    setModelsLoading(true);
    setModelNotice("");
    try {
      const response = await fetch("/api/models");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const loadedModels: GeminiModel[] = data.models;
      setModels(loadedModels);
      const storedModel = window.localStorage.getItem("ravbro.geminiModel");
      const preferredModel =
        loadedModels.find((model) => model.name === storedModel)?.name ||
        loadedModels.find((model) => model.name === data.defaultModel)?.name ||
        loadedModels[0]?.name ||
        "";
      setSelectedModel(preferredModel);
      if (!loadedModels.length) {
        setModelNotice("No models supporting generateContent were returned.");
        setModelTestPassed(false);
      }
    } catch (caught) {
      setModelNotice(
        caught instanceof Error ? caught.message : "Could not load Gemini models.",
      );
      setModelTestPassed(false);
    } finally {
      setModelsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  useEffect(() => {
    void fetch("/api/settings")
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        setApiKeyConfigured(data.apiKeyConfigured === true);
      })
      .catch((caught) => {
        setSettingsError(caught instanceof Error ? caught.message : "Could not load settings.");
      });
  }, []);

  useEffect(() => {
    if (selectedModel) window.localStorage.setItem("ravbro.geminiModel", selectedModel);
  }, [selectedModel]);

  useEffect(() => {
    setAllowAllCommands(window.sessionStorage.getItem("ravbro.allowAllCommands") === "true");
  }, []);

  const testSelectedModel = async () => {
    if (!selectedModel || modelTesting) return;
    setModelTesting(true);
    setModelNotice(`Testing ${selectedModel} with your API key…`);
    setModelTestPassed(null);
    try {
      const response = await fetch("/api/models/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: selectedModel }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setModelNotice(`${selectedModel} is available for this API key.`);
      setModelTestPassed(true);
    } catch (caught) {
      setModelNotice(
        caught instanceof Error ? caught.message : "Gemini model test failed.",
      );
      setModelTestPassed(false);
    } finally {
      setModelTesting(false);
    }
  };

  const saveApiKey = async () => {
    if (!apiKeyInput.trim() || settingsSaving) return;
    setSettingsSaving(true);
    setSettingsError("");
    setSettingsNotice("");
    try {
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: apiKeyInput }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setApiKeyConfigured(true);
      setApiKeyInput("");
      setSettingsNotice("Gemini API key saved in the local SQLite database.");
      await loadModels();
    } catch (caught) {
      setSettingsError(caught instanceof Error ? caught.message : "Could not save the API key.");
    } finally {
      setSettingsSaving(false);
    }
  };

  const removeApiKey = async () => {
    if (!apiKeyConfigured || settingsSaving) return;
    setSettingsSaving(true);
    setSettingsError("");
    setSettingsNotice("");
    try {
      const response = await fetch("/api/settings", { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setApiKeyConfigured(false);
      setApiKeyInput("");
      setModels([]);
      setSelectedModel("");
      setSettingsNotice("Gemini API key removed.");
    } catch (caught) {
      setSettingsError(caught instanceof Error ? caught.message : "Could not remove the API key.");
    } finally {
      setSettingsSaving(false);
    }
  };

  const removeFileTab = (path: string) => {
    const closedIndex = fileTabs.findIndex((fileTab) => fileTab.path === path);
    const remainingTabs = fileTabs.filter((fileTab) => fileTab.path !== path);
    setFileTabs(remainingTabs);
    if (activePath === path) {
      setActivePath(remainingTabs[closedIndex]?.path ?? remainingTabs[closedIndex - 1]?.path ?? "");
    }
  };

  const closeFileTab = (path: string) => {
    const fileTab = fileTabs.find((tabItem) => tabItem.path === path);
    if (
      fileTab &&
      fileTab.content !== fileTab.savedContent &&
      !window.confirm(`Discard unsaved changes in ${path}?`)
    ) return;
    removeFileTab(path);
  };

  const openFile = async (node: NodeItem) => {
    if (node.path === activePath) return;
    const existingTab = fileTabs.find((fileTab) => fileTab.path === node.path);
    if (existingTab) {
      setActivePath(node.path);
      return;
    }
    try {
      const response = await fetch(`/api/file?path=${encodeURIComponent(node.path)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setFileTabs((tabs) => tabs.some((fileTab) => fileTab.path === node.path)
        ? tabs
        : [...tabs, { path: node.path, content: data.content, savedContent: data.content }],
      );
      setActivePath(node.path);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not open file");
    }
  };

  const save = async () => {
    if (!activePath) return;
    try {
      const response = await fetch("/api/file", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: activePath, content }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setSavedContent(content);
      setStatus("Saved");
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Save failed");
    }
  };

  const createFile = async (path: string) => {
    setCreateFileBusy(true);
    setCreateFileError("");
    const workspacePath = currentDirectory === "." ? path : `${currentDirectory}/${path}`;
    try {
      const response = await fetch("/api/file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: workspacePath, content: "" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      await refresh();
      setCreateFileOpen(false);
      await openFile({
        name: workspacePath.split("/").pop() || workspacePath,
        path: workspacePath,
        type: "file",
      });
    } catch (caught) {
      setCreateFileError(caught instanceof Error ? caught.message : "Create failed");
    } finally {
      setCreateFileBusy(false);
    }
  };

  const openCreateFileModal = () => {
    setCreateFileError("");
    setCreateFileOpen(true);
  };

  const changeDirectory = async (directory: string) => {
    if (directoryBusy) return;
    setDirectoryBusy(true);
    setDirectoryError("");
    const message = await refresh(directory);
    if (message) setDirectoryError(message);
    else setDirectoryModalOpen(false);
    setDirectoryBusy(false);
  };

  const deleteFile = async () => {
    if (
      !activePath ||
      !window.confirm(`Delete ${activePath}? A backup will be created first.`)
    )
      return;
    try {
      const response = await fetch("/api/file", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: activePath }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      removeFileTab(activePath);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Delete failed");
    }
  };

  const sendPrompt = async () => {
    if (!prompt.trim() || loading || commandRunning !== null) return;
    if (!selectedModel) {
      setError("Select an available Gemini model before sending a prompt.");
      return;
    }
    const userText = prompt.trim();
    setPrompt("");
    setChat((messages) => trimChatMessages([...messages, { role: "user", text: userText }]));
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: userText,
          activePath,
          activeContent: content,
          workspaceDirectory: currentDirectory,
          conversationHistory: trimConversationHistory(chat),
          mode: "agent",
          model: selectedModel,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      let assistantMessage = data.message;
      if (data.edits?.length) {
        const saveResponse = await fetch("/api/apply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ edits: data.edits, workspaceDirectory: currentDirectory }),
        });
        const saveData = await saveResponse.json();
        if (!saveResponse.ok) throw new Error(saveData.error || "Could not save AI changes.");
        const savedEdits = new Map(
          (data.edits as Edit[]).map((edit) => [resolveEditPath(edit.path), edit.content]),
        );
        setFileTabs((tabs) => tabs.map((fileTab) => {
          const savedEdit = savedEdits.get(fileTab.path);
          return savedEdit === undefined
            ? fileTab
            : { ...fileTab, content: savedEdit, savedContent: savedEdit };
        }));
        setEdits([]);
        await refresh();
        assistantMessage += `\n\n${saveData.applied} file(s) saved automatically to ${saveData.appliedPaths.join(", ")}. Existing files were backed up.`;
      }
      setChat((messages) => trimChatMessages([
        ...messages,
        { role: "assistant", text: assistantMessage },
      ]));
      if (data.edits?.length) {
        setProposalMessage(data.message);
      }
      if (data.commands?.length) {
        autoRunAttempted.current.clear();
        setCommands(data.commands);
        setCommandResults({});
        setProposalMessage(data.message);
        setTab("changes");
      }
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "AI request failed";
      setError(message);
      setChat((messages) => trimChatMessages([
        ...messages,
        { role: "assistant", text: `I couldn't complete that request: ${message}` },
      ]));
    } finally {
      setLoading(false);
    }
  };

  const runCommand = async (command: CommandProposal, index: number) => {
    if (commandRunning !== null || loading) return;
    const commandText = [command.executable, ...command.args].join(" ");
    const commandDirectory = [
      currentDirectory === "." ? "" : currentDirectory,
      command.cwd === "." ? "" : command.cwd,
    ].filter(Boolean).join("/") || "workspace root";
    if (
      !allowAllCommands &&
      !window.confirm(
        `Run this approved terminal command?\n\nFolder: ${commandDirectory}\nCommand: ${commandText}\n\n${command.purpose}`,
      )
    )
      return;

    const abortController = new AbortController();
  autoRunAttempted.current.add(index);
    commandAbortController.current = abortController;
    setCommandRunning(index);
    setCommandResults((results) => {
      const next = { ...results };
      next[index] = { ok: false, output: "" };
      return next;
    });
    try {
      const response = await fetch("/api/terminal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command, workspaceDirectory: currentDirectory }),
        signal: abortController.signal,
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "Terminal command failed.");
      }
      const reader = response.body?.getReader();
      if (!reader) throw new Error("Terminal progress stream is unavailable.");
      const decoder = new TextDecoder();
      let buffered = "";
      let output = "";
      let commandSucceeded = false;
      while (true) {
        const { value, done } = await reader.read();
        buffered += decoder.decode(value, { stream: !done });
        const lines = buffered.split("\n");
        buffered = lines.pop() || "";
        for (const line of lines) {
          if (!line) continue;
          const event = JSON.parse(line);
          if (event.type === "progress" || event.type === "output") {
            output = (output + event.output).slice(-60_000);
            setCommandResults((results) => ({
              ...results,
              [index]: { ok: false, output },
            }));
          } else if (event.type === "error") {
            throw new Error(event.error || "Terminal command failed.");
          } else if (event.type === "done") {
            if (event.cancelled) {
              output += "\nCommand cancelled by user.";
            } else if (event.exitCode !== 0) {
              throw new Error(`Command exited with code ${event.exitCode}.`);
            } else {
              commandSucceeded = true;
              if (!output.trim()) output = "Command completed without output.";
            }
            setCommandResults((results) => ({
              ...results,
              [index]: { ok: commandSucceeded, output },
            }));
          }
        }
        if (done) break;
      }
      if (commandSucceeded) await refresh();
    } catch (caught) {
      const cancelled = caught instanceof DOMException && caught.name === "AbortError";
      setCommandResults((results) => ({
        ...results,
        [index]: {
          ok: false,
          output: cancelled
            ? `${results[index]?.output || `$ ${commandText}\n`}\nCommand cancelled by user.`
            : `${results[index]?.output || ""}${caught instanceof Error ? `\n${caught.message}` : "\nTerminal command failed."}`,
        },
      }));
    } finally {
      commandAbortController.current = null;
      setCommandRunning(null);
    }
  };

  const toggleAllowAllCommands = () => {
    const enabled = !allowAllCommands;
    window.sessionStorage.setItem("ravbro.allowAllCommands", String(enabled));
    setAllowAllCommands(enabled);
  };

  const cancelCommand = () => commandAbortController.current?.abort();

  useEffect(() => {
    if (!allowAllCommands || loading || commandRunning !== null) return;
    const nextIndex = commands.findIndex((_, index) => {
      const earlierCommandsSucceeded = commands
        .slice(0, index)
        .every((_, previousIndex) => commandResults[previousIndex]?.ok);
      return (
        earlierCommandsSucceeded &&
        !commandResults[index]?.ok &&
        !autoRunAttempted.current.has(index)
      );
    });
    if (nextIndex < 0) return;
    autoRunAttempted.current.add(nextIndex);
    void runCommand(commands[nextIndex], nextIndex);
  }, [allowAllCommands, commandRunning, commandResults, commands, loading]);

  const apply = async () => {
    if (
      !edits.length ||
      !window.confirm(
        `Apply ${edits.length} proposed file change(s)? Existing files will be backed up.`,
      )
    )
      return;
    setLoading(true);
    try {
      const response = await fetch("/api/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ edits, workspaceDirectory: currentDirectory }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setEdits([]);
      await refresh();
      const appliedEdits = new Map(edits.map((edit) => [resolveEditPath(edit.path), edit.content]));
      setFileTabs((tabs) => tabs.map((fileTab) => {
        const savedEdit = appliedEdits.get(fileTab.path);
        return savedEdit === undefined
          ? fileTab
          : { ...fileTab, content: savedEdit, savedContent: savedEdit };
      }));
      setChat((messages) => trimChatMessages([
        ...messages,
        {
          role: "assistant",
          text: `Applied ${data.applied} file change(s). Backups are stored in .ravbro-backups.`,
        },
      ]));
      setTab("assistant");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Apply failed");
    } finally {
      setLoading(false);
    }
  };

  const discard = () => {
    autoRunAttempted.current.clear();
    setEdits([]);
    setCommands([]);
    setCommandResults({});
    setProposalMessage("");
    setTab("assistant");
  };
  const workspaceName = root
    ? root.split(/[\\/]/).filter(Boolean).slice(-1)[0]
    : "WORKSPACE";
  const parentDirectory = currentDirectory.includes("/")
    ? currentDirectory.slice(0, currentDirectory.lastIndexOf("/")) || "."
    : ".";
  const pendingCommandCount = commands.filter(
    (_, index) => !commandResults[index]?.ok,
  ).length;
  const pendingActionCount = edits.length + pendingCommandCount;
  const commandSequenceComplete = commands.every(
    (_, index) => commandResults[index]?.ok,
  );

  return (
    <main className="flex h-screen flex-col overflow-hidden bg-[#0d1119] text-[#dce4f0]">
      <header className="flex h-12 shrink-0 items-center gap-[22px] border-b border-[#253044] bg-[#101722] px-[15px] max-[560px]:px-[9px]">
        <div className="flex w-[220px] shrink-0 items-center gap-[9px] max-[1050px]:w-[185px] max-[760px]:w-auto max-[760px]:flex-1">
          <div className="grid h-[29px] w-[29px] place-items-center rounded-lg bg-gradient-to-br from-[#3778ff] to-[#6859dc] text-[18px] font-extrabold text-white shadow-[0_4px_14px_#315ac044]">
            R
          </div>
          <div>
            <b className="block text-[14px] tracking-[.3px]">RavBro</b>
            <small className="text-[8px] tracking-[1.5px] text-[#7f91aa]">
              AI CODE EDITOR
            </small>
          </div>
        </div>
        <div className="flex flex-1 items-center gap-2 text-[11px] text-[#c5cfdd] max-[760px]:hidden">
          <span className="h-[7px] w-[7px] rounded-full bg-[#42c98b] shadow-[0_0_8px_#42c98b66]" />
          <span className="truncate">
            {root
              ? root.split(/[\\/]/).filter(Boolean).slice(-2).join("/")
              : "No workspace"}
          </span>
          <span className="text-[#718097]">· Local workspace</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-[7px] text-[10px] text-[#91a0b4] max-[760px]:hidden">
            <span className="h-[7px] w-[7px] rounded-full bg-[#42c98b] shadow-[0_0_8px_#42c98b66]" />
            {status}
          </span>
          <button
            className="rounded p-[5px] text-[#8998ad] hover:bg-[#263247] hover:text-white"
            title="Refresh workspace"
            onClick={() => void refresh()}
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[47px] shrink-0 flex-col items-center gap-[9px] border-r border-[#253044] bg-[#0d141f] py-[9px] max-[760px]:w-[38px]">
          <button
            className="border-l-2 border-[#4f8cff] px-[9px] py-[9px] text-[#7eacff]"
            title="Explorer"
          >
            <Files size={19} />
          </button>
          <button
            className="border-l-2 border-transparent px-[9px] py-[9px] text-[#687991]"
            title="Search"
            onClick={() =>
              setError("Search panel is planned for a future version.")
            }
          >
            <MessageSquare size={19} />
          </button>
          <button
            className="border-l-2 border-transparent px-[9px] py-[9px] text-[#687991]"
            title="Source control"
            onClick={() =>
              setError("Git integration is planned for a future version.")
            }
          >
            <GitBranch size={19} />
          </button>
          <div className="flex-1" />
          <button
            className="border-l-2 border-transparent px-[9px] py-[9px] text-[#687991]"
            title="Settings"
            onClick={() => {
              setSettingsError("");
              setSettingsNotice("");
              setSettingsOpen(true);
            }}
          >
            <Settings2 size={19} />
          </button>
        </aside>

        <aside className="flex w-[225px] shrink-0 flex-col border-r border-[#253044] bg-[#111925] max-[1050px]:w-[185px] max-[760px]:hidden">
          <div className="flex h-[39px] items-center justify-between px-3 text-[10px] font-bold tracking-[1px] text-[#9eacc0]">
            <span>EXPLORER</span>
            <div className="flex gap-[3px]">
              <button
                aria-label="Change current directory"
                className="rounded p-[5px] text-[#8998ad] hover:bg-[#263247] hover:text-white"
                title="Change current directory"
                onClick={() => {
                  setDirectoryError("");
                  setDirectoryModalOpen(true);
                }}
              >
                <FolderOpen size={14} />
              </button>
              <button
                aria-label="Go to parent directory"
                className="rounded p-[5px] text-[#8998ad] hover:bg-[#263247] hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
                disabled={currentDirectory === "." || directoryBusy}
                title="Go to parent directory"
                onClick={() => void changeDirectory(parentDirectory)}
              >
                <ArrowUp size={14} />
              </button>
              <button
                className="rounded p-[5px] text-[#8998ad] hover:bg-[#263247] hover:text-white"
                title="New file"
                onClick={openCreateFileModal}
              >
                <FilePlus2 size={15} />
              </button>
              <button
                className="rounded p-[5px] text-[#8998ad] hover:bg-[#263247] hover:text-white"
                title="Refresh"
                onClick={() => void refresh()}
              >
                <RefreshCw size={14} />
              </button>
            </div>
          </div>
          <div className="flex items-center gap-[6px] border-y border-[#202b3c] px-3 py-[9px] text-[10px] font-bold text-[#aab7c9]">
            <ChevronDown size={13} />
            <span className="truncate">
              {currentDirectory === "." ? workspaceName : `${workspaceName}/${currentDirectory}`}
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-auto py-[5px]">
            {tree.length ? (
              <Tree nodes={tree} active={activePath} onOpen={openFile} />
            ) : (
              <div className="px-[15px] py-[25px] text-center text-[11px] text-[#7c8da5]">
                <Folder className="mx-auto text-[#526987]" size={24} />
                <p className="my-[10px] mb-[5px]">
                  Workspace is empty or not configured.
                </p>
                <small className="leading-relaxed text-[#65758b]">
                  Add project files to the ravbro_workspace folder.
                </small>
              </div>
            )}
          </div>
          <div className="mt-auto flex items-center gap-[7px] border-t border-[#253044] p-[10px] text-[10px] text-[#71849c]">
            <ShieldCheck className="text-[#54bd91]" size={14} />
            Files stay on this computer
          </div>
        </aside>

        <section className="relative flex min-h-0 min-w-0 flex-1">
          <div className="absolute inset-x-0 top-0 z-10 flex h-9 items-center justify-between border-b border-[#253044] bg-[#111925]">
            <div aria-label="Open files" className="flex min-w-0 flex-1 items-stretch overflow-x-auto" role="tablist">
              {fileTabs.length ? fileTabs.map((fileTab) => {
                const selected = fileTab.path === activePath;
                const tabDirty = fileTab.content !== fileTab.savedContent;
                return (
                  <div
                    className={`group flex h-9 shrink-0 items-center border-r border-[#253044] ${selected ? "bg-[#172233]" : "bg-[#101722] hover:bg-[#151f2d]"}`}
                    key={fileTab.path}
                  >
                    <button
                      aria-selected={selected}
                      className={`flex h-full max-w-[190px] items-center gap-2 px-3 text-[10px] ${selected ? "text-[#d1dbea]" : "text-[#8291a7]"}`}
                      onClick={() => setActivePath(fileTab.path)}
                      role="tab"
                      title={fileTab.path}
                      type="button"
                    >
                      <File className="shrink-0 text-[#80aaff]" size={13} />
                      <span className="truncate">{fileTab.path.split("/").pop()}</span>
                      {tabDirty && <i aria-label="Unsaved changes" className="h-[6px] w-[6px] shrink-0 rounded-full bg-[#e4b75a]" />}
                    </button>
                    <button
                      aria-label={`Close ${fileTab.path}`}
                      className="mr-1 rounded p-[3px] text-[#718096] hover:bg-[#303d50] hover:text-white"
                      onClick={() => closeFileTab(fileTab.path)}
                      title={`Close ${fileTab.path}`}
                      type="button"
                    >
                      <X size={12} />
                    </button>
                  </div>
                );
              }) : (
                <div className="flex h-9 items-center gap-2 px-[13px] text-[11px] text-[#91a0b4]">
                  <Code2 size={14} /> Welcome
                </div>
              )}
            </div>
            <div className="flex items-center gap-[7px] pr-[9px]">
              <button
                className="flex items-center gap-[5px] rounded px-[5px] py-[5px] text-[10px] text-[#8998ad] hover:bg-[#263247] hover:text-white disabled:opacity-40"
                onClick={save}
                disabled={!activePath || !dirty}
              >
                <Save size={14} /> Save
              </button>
              <button
                className="rounded p-[5px] text-[#8998ad] hover:bg-[#263247] hover:text-white disabled:opacity-40"
                onClick={deleteFile}
                disabled={!activePath}
                title="Delete current file"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>

          {activePath ? (
            <div aria-label={activePath} className="min-h-0 flex-1 pt-9" role="tabpanel">
              <Editor
                height="100%"
                theme="vs-dark"
                language={languageFor(activePath)}
                value={content}
                onChange={(value) => setContent(value || "")}
                options={{
                  fontSize: 13,
                  minimap: { enabled: false },
                  automaticLayout: true,
                  wordWrap: "on",
                  scrollBeyondLastLine: false,
                  padding: { top: 16 },
                  fontFamily: "'Cascadia Code', Consolas, monospace",
                }}
              />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center bg-[radial-gradient(ellipse_at_50%_43%,#1b2a43_0%,#111925_55%,#0f1722_100%)] p-5 text-center">
              <div className="grid h-[65px] w-[65px] place-items-center rounded-[18px] border border-[#34527c] bg-[#1b3152] text-[#79aaff] shadow-[0_12px_35px_#0004]">
                <Code2 size={34} />
              </div>
              <h1 className="mb-[7px] mt-[19px] text-[25px] font-semibold tracking-[-.8px]">
                Welcome to <span className="text-[#75a6ff]">RavBro</span>
              </h1>
              <p className="m-0 text-[12px] text-[#8292a9]">
                Your local workspace, powered by Gemini AI.
              </p>
              <div className="mt-[35px] grid w-full max-w-[460px] grid-cols-2 gap-3 max-[560px]:grid-cols-1">
                <div className="flex flex-col items-center gap-2 rounded-[9px] border border-[#2b3b54] bg-[#172335] p-[17px]">
                  <FilePlus2 className="text-[#77a7ff]" size={20} />
                  <b className="text-[12px]">Create a file</b>
                  <small className="text-[10px] text-[#8493a8]">
                    Start with a new source file
                  </small>
                  <button
                    className="mt-1 rounded border border-[#3b5c89] bg-[#263e60] px-3 py-[6px] text-[10px]"
                    onClick={openCreateFileModal}
                  >
                    New File
                  </button>
                </div>
                <div className="flex flex-col items-center gap-2 rounded-[9px] border border-[#2b3b54] bg-[#172335] p-[17px]">
                  <Sparkles className="text-[#77a7ff]" size={20} />
                  <b className="text-[12px]">Ask RavBro AI</b>
                  <small className="text-[10px] text-[#8493a8]">
                    Describe a feature or bug
                  </small>
                  <button
                    className="mt-1 rounded border border-[#3b5c89] bg-[#263e60] px-3 py-[6px] text-[10px]"
                    onClick={() =>
                      document.getElementById("ai-prompt")?.focus()
                    }
                  >
                    Open AI Assistant
                  </button>
                </div>
              </div>
              <div className="mt-[22px] text-[10px] text-[#6e7f97]">
                Tip: choose a file from Explorer, then ask RavBro to explain,
                refactor, or fix it.
              </div>
            </div>
          )}
        </section>

        <aside className="flex w-[325px] shrink-0 flex-col border-l border-[#253044] bg-[#111925] max-[1050px]:w-[285px] max-[760px]:w-[275px] max-[560px]:hidden">
          <div className="flex h-[51px] items-center justify-between border-b border-[#253044] px-[13px]">
            <div className="flex items-center gap-[9px]">
              <div className="grid h-[29px] w-[29px] place-items-center rounded-lg bg-[#28345a] text-[#a7a0ff]">
                <Bot size={17} />
              </div>
              <div>
                <b className="block text-[12px]">RavBro AI</b>
                <small className="text-[8px] tracking-[1px] text-[#8b9bb2]">
                  GEMINI AGENT
                </small>
              </div>
            </div>
            <span className="rounded-[5px] bg-[#292747] px-[7px] py-1 text-[9px] text-[#a7a0ff]">
              AI
            </span>
          </div>
          <div className="border-b border-[#253044] px-[11px] py-2">
            <label
              className="mb-[5px] block text-[8px] font-semibold tracking-[1px] text-[#8291a7]"
              htmlFor="gemini-model"
            >
              GEMINI MODEL
            </label>
            <div className="flex gap-[6px]">
              <select
                id="gemini-model"
                className="min-w-0 flex-1 rounded border border-[#34435b] bg-[#151f2e] px-2 py-[6px] text-[10px] text-[#dce4f0] outline-none focus:border-[#6f91ff] disabled:opacity-50"
                value={selectedModel}
                disabled={modelsLoading || modelTesting || models.length === 0}
                onChange={(event) => {
                  setSelectedModel(event.target.value);
                  setModelNotice("");
                  setModelTestPassed(null);
                }}
              >
                {models.length === 0 && (
                  <option value="">
                    {modelsLoading ? "Loading available models…" : "No models found"}
                  </option>
                )}
                {models.map((model) => (
                  <option key={model.name} value={model.name}>
                    {model.displayName} · {model.name}
                  </option>
                ))}
              </select>
              <button
                className="flex shrink-0 items-center gap-[5px] rounded border border-[#3b5277] bg-[#202f48] px-2 text-[9px] text-[#cbd9f0] hover:bg-[#293d5d] disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() => void testSelectedModel()}
                disabled={!selectedModel || modelsLoading || modelTesting}
                title="Test model access using the configured API key"
              >
                {modelTesting ? (
                  <Loader2 className="ravbro-spin" size={12} />
                ) : (
                  <Check size={12} />
                )}
                Test
              </button>
              <button
                className="rounded border border-[#34435b] px-[6px] text-[#8998ad] hover:bg-[#263247] hover:text-white disabled:opacity-50"
                onClick={() => void loadModels()}
                disabled={modelsLoading || modelTesting}
                title="Refresh model list"
              >
                <RefreshCw
                  className={modelsLoading ? "ravbro-spin" : ""}
                  size={12}
                />
              </button>
            </div>
            <p
              className={`mb-0 mt-[5px] break-words text-[9px] leading-relaxed ${
                modelTestPassed === true
                  ? "text-[#70d6a5]"
                  : modelTestPassed === false
                    ? "text-[#ffb8bd]"
                    : "text-[#71849c]"
              }`}
              role="status"
            >
              {modelNotice ||
                (modelsLoading
                  ? "Loading models from the Gemini API…"
                  : "Test a model to verify access with this API key.")}
            </p>
          </div>
          <div className="flex h-[37px] gap-3 border-b border-[#253044] px-[10px]">
            <button
              className={`flex items-center gap-[6px] border-b-2 px-[5px] text-[10px] ${
                tab === "assistant"
                  ? "border-[#6f91ff] text-[#dbe6f6]"
                  : "border-transparent text-[#8291a7]"
              }`}
              onClick={() => setTab("assistant")}
            >
              <MessageSquare size={13} /> Assistant
            </button>
            <button
              className={`flex items-center gap-[6px] border-b-2 px-[5px] text-[10px] ${
                tab === "changes"
                  ? "border-[#6f91ff] text-[#dbe6f6]"
                  : "border-transparent text-[#8291a7]"
              }`}
              onClick={() => setTab("changes")}
            >
              Changes
              {pendingActionCount > 0 && (
                <span className="rounded-[9px] bg-[#34466b] px-[5px] py-[2px] text-[#c9d9ff]">
                  {pendingActionCount}
                </span>
              )}
            </button>
          </div>

          {tab === "assistant" ? (
            <>
              <div className="flex-1 overflow-auto p-[14px]">
                {chat.map((message, index) => (
                  <div className="mb-[18px] flex gap-2" key={index}>
                    <div
                      className={`grid h-[23px] w-[23px] shrink-0 place-items-center rounded-[7px] text-[10px] ${
                        message.role === "assistant"
                          ? "bg-[#29395a] text-[#a9b2ff]"
                          : "bg-[#28443f] text-[#a4e5c6]"
                      }`}
                    >
                      {message.role === "assistant" ? (
                        <Sparkles size={13} />
                      ) : (
                        "Y"
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <small className="text-[8px] font-bold tracking-[1px] text-[#8191a8]">
                        {message.role === "assistant" ? "RavBro" : "YOU"}
                      </small>
                      <p className="mb-0 mt-[5px] whitespace-pre-wrap break-words text-[11px] leading-[1.65] text-[#c0ccdc]">
                        {message.text}
                      </p>
                    </div>
                  </div>
                ))}
                {loading && (
                  <div className="flex items-center gap-[7px] p-2 text-[10px] text-[#91a3bd]">
                    <Loader2 className="ravbro-spin" size={15} />
                    RavBro is thinking…
                  </div>
                )}
              </div>
              <div className="m-[10px] rounded-[9px] border border-[#34435b] bg-[#151f2e] p-[9px]">
                <div className="flex items-center justify-between text-[9px] text-[#8192aa]">
                  <span className="flex items-center gap-[5px] text-[#b2a9ff]">
                    <WandSparkles size={13} /> Agent mode
                  </span>
                  <span className="max-w-[145px] truncate">
                    {activePath ? activePath.split("/").pop() : "Workspace context"}
                  </span>
                </div>
                <textarea
                  id="ai-prompt"
                  className="my-[11px] block max-h-[170px] min-h-[78px] w-full resize-y bg-transparent p-0 text-[11px] leading-relaxed text-[#e1e8f3] outline-none placeholder:text-[#65758c]"
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void sendPrompt();
                    }
                  }}
                  placeholder="Ask RavBro to build, edit, or fix code…"
                  rows={4}
                />
                <div className="flex items-center justify-between">
                  <small className="text-[8px] text-[#6e8098]">
                    Enter to send · Shift+Enter for newline
                  </small>
                  <button
                    className="grid h-[27px] w-[27px] place-items-center rounded-md bg-[#477cf0] text-white disabled:bg-[#34425b]"
                    disabled={
                      !prompt.trim() ||
                      loading ||
                      commandRunning !== null ||
                      !selectedModel
                    }
                    onClick={() => void sendPrompt()}
                  >
                    {loading ? (
                      <Loader2 className="ravbro-spin" size={15} />
                    ) : (
                      <Send size={15} />
                    )}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 overflow-auto p-[13px]">
              <div className="flex items-center justify-between text-[11px]">
                <b>Proposed workspace actions</b>
                <span className="text-right text-[9px] text-[#8a9bb1]">
                  {edits.length} file(s) · {pendingCommandCount} pending command(s)
                </span>
              </div>
              {proposalMessage && (
                <p className="rounded-md bg-[#1a2638] p-[9px] text-[10px] leading-relaxed text-[#9dacc1]">
                  {proposalMessage}
                </p>
              )}
              {edits.map((edit) => (
                <div
                  className="border-b border-[#253146] py-[11px]"
                  key={edit.path}
                >
                  <div className="flex items-center gap-[7px] break-all text-[10px]">
                    <File className="shrink-0 text-[#78a7ff]" size={14} />
                    <b>{edit.path}</b>
                  </div>
                  <small className="my-[6px] block text-[9px] text-[#8292a8]">
                    {edit.content.split("\n").length} lines · full-file replacement
                  </small>
                  <button
                    className="rounded border border-[#3a5274] bg-[#253b5a] px-2 py-[5px] text-[9px]"
                    onClick={() => {
                      const editPath = resolveEditPath(edit.path);
                      setFileTabs((tabs) => {
                        const existing = tabs.some((fileTab) => fileTab.path === editPath);
                        return existing
                          ? tabs.map((fileTab) => fileTab.path === editPath
                            ? { ...fileTab, content: edit.content, savedContent: "" }
                            : fileTab)
                          : [...tabs, { path: editPath, content: edit.content, savedContent: "" }];
                      });
                      setActivePath(editPath);
                      setTab("assistant");
                    }}
                  >
                    Preview in editor
                  </button>
                </div>
              ))}
              {commands.length > 0 && (
                <section className="mt-4">
                  <div className="mb-2 flex items-center gap-[6px] text-[10px] font-semibold text-[#cbd9f0]">
                    <Terminal size={14} className="text-[#8daaff]" />
                    Terminal commands
                    <button
                      aria-pressed={allowAllCommands}
                      className={`ml-auto flex items-center gap-[5px] rounded border px-2 py-[5px] text-[9px] ${
                        allowAllCommands
                          ? "border-[#a8663b] bg-[#392619] text-[#ffd0a6]"
                          : "border-[#3b5277] bg-[#202f48] text-[#cbd9f0] hover:bg-[#293d5d]"
                      }`}
                      onClick={toggleAllowAllCommands}
                      title="Automatically run queued and future approved commands in this browser tab"
                    >
                      <ShieldCheck size={12} />
                      {allowAllCommands ? "Allow all: on" : "Allow all"}
                    </button>
                  </div>
                  <p className="mb-2 rounded-md border border-[#5b4828] bg-[#302819] p-2 text-[9px] leading-relaxed text-[#e2c98e]">
                    Commands remain limited to the approved list and run in the
                    configured workspace. Migrations and seeders can change the
                    configured database. Allow all runs queued and future commands
                    without confirmation in this browser tab. npm install may run
                    dependency installers may run lifecycle or build scripts, which can
                    execute project code. Allow all skips each confirmation. Generated
                    files are not backed up.
                  </p>
                  {commands.map((command, index) => {
                    const result = commandResults[index];
                    const earlierCommandsSucceeded = commands
                      .slice(0, index)
                      .every((_, previousIndex) => commandResults[previousIndex]?.ok);
                    const canRun =
                      earlierCommandsSucceeded &&
                      !result?.ok &&
                      commandRunning === null &&
                      !loading;
                    const commandText = [
                      command.executable,
                      ...command.args,
                    ].join(" ");

                    return (
                      <div
                        className="mb-2 rounded-md border border-[#2b3b54] bg-[#151f2e] p-2"
                        key={`${commandText}-${index}`}
                      >
                        <p className="mb-2 text-[9px] leading-relaxed text-[#9dacc1]">
                          {command.purpose}
                        </p>
                        <div className="mb-1 flex items-center gap-1 text-[9px] text-[#8292a8]">
                          <span>Folder:</span>
                          <code className="font-mono text-[#cbd9f0]">
                            {[
                              currentDirectory === "." ? "" : currentDirectory,
                              command.cwd === "." ? "" : command.cwd,
                            ].filter(Boolean).join("/") || "workspace root"}
                          </code>
                        </div>
                        <code className="block overflow-x-auto whitespace-pre rounded bg-[#0d141f] p-2 font-mono text-[10px] text-[#b8d2ff]">
                          {commandText}
                        </code>
                        <button
                          className="mt-2 flex items-center gap-[5px] rounded border border-[#3b5277] bg-[#202f48] px-2 py-[5px] text-[9px] text-[#cbd9f0] hover:bg-[#293d5d] disabled:cursor-not-allowed disabled:opacity-40"
                          disabled={!canRun}
                          onClick={() => void runCommand(command, index)}
                        >
                          {commandRunning === index ? (
                            <Loader2 className="ravbro-spin" size={12} />
                          ) : result?.ok ? (
                            <Check size={12} />
                          ) : (
                            <Play size={12} />
                          )}
                          {commandRunning === index
                            ? "Running…"
                            : result?.ok
                              ? "Completed"
                              : result
                                ? "Retry command"
                                : "Review & run"}
                        </button>
                          {commandRunning === index && (
                            <button
                              className="mt-2 ml-2 inline-flex items-center gap-[5px] rounded border border-[#74434a] bg-[#382126] px-2 py-[5px] text-[9px] text-[#ffc3c8] hover:bg-[#4a2930]"
                              onClick={cancelCommand}
                            >
                              <X size={12} /> Cancel
                            </button>
                          )}
                        {result && (
                          <pre
                            className={`mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border p-2 font-mono text-[9px] leading-relaxed ${
                              result.ok
                                ? "border-[#285840] bg-[#14251d] text-[#a6dfbf]"
                                : "border-[#66373d] bg-[#2a191c] text-[#ffb8bd]"
                            }`}
                          >
                            {result.output}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </section>
              )}
              {edits.length > 0 || commands.length > 0 ? (
                <div className="mt-[15px] flex gap-2">
                  <button
                    className="flex-1 rounded border border-[#3b485c] px-[5px] py-2 text-[10px] text-[#aab7c9]"
                    onClick={discard}
                    disabled={commandRunning !== null}
                  >
                    Dismiss proposals
                  </button>
                  {edits.length > 0 && (
                    <button
                      className="flex flex-1 items-center justify-center gap-[5px] rounded border border-[#399b75] bg-[#287b5b] px-[5px] py-2 text-[10px] text-white disabled:opacity-40"
                      onClick={() => void apply()}
                      disabled={
                        loading ||
                        commandRunning !== null ||
                        !commandSequenceComplete
                      }
                      title={
                        commandSequenceComplete
                          ? "Apply the proposed file changes"
                          : "Run the proposed setup commands first"
                      }
                    >
                      <Check size={14} /> Apply file changes
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col items-center gap-[9px] px-[15px] py-[55px] text-center text-[#8292a9]">
                  <Check className="text-[#54bd91]" size={22} />
                  <b className="text-[11px] text-[#c4cfdd]">No proposed actions</b>
                  <small className="text-[10px] leading-relaxed">
                    Ask RavBro to scaffold files or generate code.
                  </small>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="mx-[10px] mb-2 flex items-start gap-[7px] rounded-md border border-[#7d3b43] bg-[#48262b] p-2 text-[9px] leading-relaxed text-[#ffb8bd]">
              <AlertCircle className="shrink-0" size={14} />
              <span className="flex-1 break-words">{error}</span>
              <button onClick={() => setError("")}>
                <X size={13} />
              </button>
            </div>
          )}
          <div className="flex h-[30px] items-center justify-between border-t border-[#253044] px-3 text-[9px] text-[#77889f]">
            <span className="flex items-center gap-[6px]">
              <span className="h-[6px] w-[6px] rounded-full bg-[#42c98b] shadow-[0_0_8px_#42c98b66]" />
              Local agent ready
            </span>
            <span>Gemini API</span>
          </div>
        </aside>
      </div>

      <footer className="flex h-[23px] shrink-0 items-center justify-between bg-[#2859a5] px-[10px] text-[9px] text-[#e6efff]">
        <div className="flex items-center gap-[10px]">
          <GitBranch size={12} /> local <span>·</span>
          <span className="max-w-[35vw] truncate">
            {activePath || "No file selected"}
          </span>
        </div>
        <div className="flex items-center gap-[10px]">
          <span>{dirty ? "● Unsaved changes" : "✓ Saved"}</span>
          <span>UTF-8</span>
          <span>RavBro v1.0</span>
        </div>
      </footer>
      {settingsOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4">
          <section
            aria-labelledby="settings-title"
            aria-modal="true"
            className="w-full max-w-[430px] rounded-xl border border-[#34435b] bg-[#111925] p-5 shadow-2xl"
            role="dialog"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="m-0 text-[14px] font-semibold text-[#dce4f0]" id="settings-title">
                RavBro Settings
              </h2>
              <button
                aria-label="Close settings"
                className="rounded p-1 text-[#8998ad] hover:bg-[#263247] hover:text-white"
                onClick={() => setSettingsOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <label
              className="mb-2 block text-[9px] font-semibold tracking-[1px] text-[#91a0b4]"
              htmlFor="gemini-api-key"
            >
              GEMINI API KEY
            </label>
            <input
              autoComplete="new-password"
              className="mb-2 w-full rounded border border-[#34435b] bg-[#151f2e] px-3 py-2 text-[11px] text-[#e1e8f3] outline-none focus:border-[#6f91ff]"
              id="gemini-api-key"
              onChange={(event) => setApiKeyInput(event.target.value)}
              placeholder={apiKeyConfigured ? "Enter a new key to replace the saved key" : "Paste your Gemini API key"}
              type="password"
              value={apiKeyInput}
            />
            <p className="mb-3 text-[9px] text-[#8192aa]">
              {apiKeyConfigured
                ? "A key is saved locally. The saved value is never returned to the browser."
                : "No key is saved. Add one to load Gemini models and use the assistant."}
            </p>
            {settingsError && (
              <p className="mb-3 rounded border border-[#7d3b43] bg-[#48262b] p-2 text-[10px] text-[#ffb8bd]" role="alert">
                {settingsError}
              </p>
            )}
            {settingsNotice && (
              <p className="mb-3 rounded border border-[#285840] bg-[#14251d] p-2 text-[10px] text-[#a6dfbf]" role="status">
                {settingsNotice}
              </p>
            )}
            <div className="flex justify-end gap-2">
              {apiKeyConfigured && (
                <button
                  className="mr-auto rounded border border-[#74434a] px-3 py-2 text-[10px] text-[#ffc3c8] disabled:opacity-50"
                  disabled={settingsSaving}
                  onClick={() => void removeApiKey()}
                >
                  Remove key
                </button>
              )}
              <button
                className="rounded border border-[#3b485c] px-3 py-2 text-[10px] text-[#aab7c9]"
                onClick={() => setSettingsOpen(false)}
              >
                Close
              </button>
              <button
                className="rounded border border-[#477cf0] bg-[#477cf0] px-3 py-2 text-[10px] text-white disabled:opacity-50"
                disabled={!apiKeyInput.trim() || settingsSaving}
                onClick={() => void saveApiKey()}
              >
                {settingsSaving ? "Saving…" : "Save API key"}
              </button>
            </div>
          </section>
        </div>
      )}
      <CreateFileModal
        busy={createFileBusy}
        error={createFileError}
        onClose={() => setCreateFileOpen(false)}
        onSubmit={(path) => void createFile(path)}
        open={createFileOpen}
      />
      <ChangeDirectoryModal
        busy={directoryBusy}
        currentDirectory={currentDirectory}
        error={directoryError}
        onClose={() => setDirectoryModalOpen(false)}
        onSubmit={(directory) => void changeDirectory(directory)}
        open={directoryModalOpen}
      />
    </main>
  );
}
