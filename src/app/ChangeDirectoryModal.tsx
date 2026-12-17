"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { FolderOpen, Loader2, X } from "lucide-react";

export default function ChangeDirectoryModal({
  open,
  busy,
  currentDirectory,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean;
  busy: boolean;
  currentDirectory: string;
  error: string;
  onClose: () => void;
  onSubmit: (directory: string) => void;
}) {
  const [directory, setDirectory] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setDirectory(currentDirectory === "." ? "" : currentDirectory);
    const previousFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      window.cancelAnimationFrame(frame);
      previousFocus?.focus();
    };
  }, [currentDirectory, open]);

  if (!open) return null;

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && !busy) {
      onClose();
      return;
    }
    if (event.key !== "Tab") return;

    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled])',
    );
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!busy) onSubmit(directory.trim() || ".");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#05080e]/75 p-4 backdrop-blur-sm"
      onKeyDown={handleKeyDown}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={dialogRef}
        aria-describedby="change-directory-description"
        aria-labelledby="change-directory-title"
        aria-modal="true"
        className="w-full max-w-[430px] rounded-lg border border-[#34445d] bg-[#111925] shadow-[0_24px_80px_#0009]"
        role="dialog"
      >
        <div className="flex items-start gap-3 border-b border-[#253044] px-5 py-4">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-[#36527b] bg-[#1d3150] text-[#8bb7ff]">
            <FolderOpen size={17} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="m-0 text-[14px] font-semibold text-[#e5edf8]" id="change-directory-title">
              Change current directory
            </h2>
            <p className="mb-0 mt-1 text-[10px] leading-relaxed text-[#8e9db2]" id="change-directory-description">
              Choose a folder relative to RAVBRO_WORKSPACE.
            </p>
          </div>
          <button
            aria-label="Close dialog"
            className="rounded p-1 text-[#8392a7] hover:bg-[#263247] hover:text-white disabled:opacity-40"
            disabled={busy}
            onClick={onClose}
            type="button"
          >
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="px-5 py-4">
            <label className="mb-1.5 block text-[10px] font-medium text-[#cbd6e5]" htmlFor="workspace-directory">
              Directory path
            </label>
            <input
              ref={inputRef}
              autoComplete="off"
              className="h-9 w-full rounded border border-[#3a4b64] bg-[#0b111a] px-3 text-[11px] text-[#e3ebf7] outline-none placeholder:text-[#65758c] focus:border-[#6b9ff5] focus:ring-2 focus:ring-[#477cf0]/20 disabled:opacity-60"
              disabled={busy}
              id="workspace-directory"
              maxLength={240}
              onChange={(event) => setDirectory(event.target.value)}
              placeholder="projects/RavLetter"
              value={directory}
            />
            {error ? (
              <p className="mb-0 mt-2 text-[10px] leading-relaxed text-[#ffabb3]" role="alert">
                {error}
              </p>
            ) : (
              <p className="mb-0 mt-2 text-[9px] text-[#718199]">
                Leave empty to return to the workspace root.
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2 border-t border-[#253044] px-5 py-3">
            <button
              className="rounded border border-[#39485d] px-3 py-[7px] text-[10px] text-[#aebbd0] hover:bg-[#202b3b] disabled:opacity-40"
              disabled={busy}
              onClick={onClose}
              type="button"
            >
              Cancel
            </button>
            <button
              className="inline-flex items-center gap-1.5 rounded border border-[#4c79bf] bg-[#2b5795] px-3 py-[7px] text-[10px] font-medium text-white hover:bg-[#3569ad] disabled:cursor-not-allowed disabled:opacity-40"
              disabled={busy}
              type="submit"
            >
              {busy && <Loader2 className="ravbro-spin" size={12} />}
              {busy ? "Opening…" : "Open directory"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}