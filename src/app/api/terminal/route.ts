import { NextResponse } from "next/server";
import { runWorkspaceCommand, validateWorkspaceCommand } from "@/lib/terminal";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if (origin && new URL(origin).origin !== new URL(request.url).origin) {
      return NextResponse.json({ error: "Cross-origin terminal requests are not allowed." }, { status: 403 });
    }

    const body = await request.json();
    const command = validateWorkspaceCommand(body?.command);
    const result = await runWorkspaceCommand(command);
    if (result.timedOut) {
      return NextResponse.json(
        { error: "Command exceeded the 5-minute time limit.", ...result },
        { status: 408 },
      );
    }
    if (result.exitCode !== 0) {
      return NextResponse.json(
        { error: `Command exited with code ${result.exitCode}.`, ...result },
        { status: 422 },
      );
    }
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Terminal command failed." },
      { status: 400 },
    );
  }
}
