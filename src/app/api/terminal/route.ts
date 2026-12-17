import { NextResponse } from "next/server";
import { runWorkspaceCommand, validateWorkspaceCommand } from "@/lib/terminal";
import { validateWorkspaceDirectory } from "@/lib/workspace";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if (origin && new URL(origin).origin !== new URL(request.url).origin) {
      return NextResponse.json({ error: "Cross-origin terminal requests are not allowed." }, { status: 403 });
    }

    const body = await request.json();
    const workspaceDirectory = await validateWorkspaceDirectory(body?.workspaceDirectory ?? ".");
    const proposedCommand = validateWorkspaceCommand(body?.command);
    const commandDirectory =
      workspaceDirectory === "."
        ? proposedCommand.cwd
        : proposedCommand.cwd === "."
          ? workspaceDirectory
          : `${workspaceDirectory}/${proposedCommand.cwd}`;
    const command = validateWorkspaceCommand({ ...proposedCommand, cwd: commandDirectory });
    const abortController = new AbortController();
    const abortOnDisconnect = () => abortController.abort();
    request.signal.addEventListener("abort", abortOnDisconnect, { once: true });
    const encoder = new TextEncoder();
    let streamClosed = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (event: Record<string, unknown>) => {
          if (streamClosed) return;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          } catch {
            streamClosed = true;
            abortController.abort();
            request.signal.removeEventListener("abort", abortOnDisconnect);
          }
        };
        const close = () => {
          request.signal.removeEventListener("abort", abortOnDisconnect);
          if (streamClosed) return;
          streamClosed = true;
          controller.close();
        };

        send({
          type: "progress",
          output: `[${command.cwd}] $ ${command.executable} ${command.args.join(" ")}\n`,
        });
        void runWorkspaceCommand(command, {
          signal: abortController.signal,
          onOutput: (output) => send({ type: "output", output }),
        })
          .then((result) => {
            send({ type: "done", ...result });
          })
          .catch((error: unknown) => {
            send({
              type: "error",
              error: error instanceof Error ? error.message : "Terminal command failed.",
            });
          })
          .finally(close);
      },
      cancel() {
        streamClosed = true;
        request.signal.removeEventListener("abort", abortOnDisconnect);
        abortController.abort();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Terminal command failed." },
      { status: 400 },
    );
  }
}
