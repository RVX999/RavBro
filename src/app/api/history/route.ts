import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

const MAX_MESSAGES = 30;
const MAX_MESSAGE_LENGTH = 12_000;

export async function GET() {
  try {
    const messages = await prisma.chatMessage.findMany({
      orderBy: { id: "desc" },
      take: MAX_MESSAGES,
      select: { role: true, text: true },
    });
    return NextResponse.json({ messages: messages.reverse() });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not load chat history." },
      { status: 500 },
    );
  }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json();
    if (!Array.isArray(body?.messages)) {
      throw new Error("Chat history must be a list of messages.");
    }
    if (body.messages.length > MAX_MESSAGES) {
      throw new Error("Chat history exceeds the message limit.");
    }

    const messages = body.messages.map((message: unknown) => {
      if (
        !message ||
        typeof message !== "object" ||
        !("role" in message) ||
        !("text" in message) ||
        (message.role !== "user" && message.role !== "assistant") ||
        typeof message.text !== "string" ||
        message.text.length > MAX_MESSAGE_LENGTH
      ) {
        throw new Error("Chat history contains an invalid message.");
      }
      return { role: message.role, text: message.text };
    });

    await prisma.$transaction([
      prisma.chatMessage.deleteMany(),
      ...(messages.length ? [prisma.chatMessage.createMany({ data: messages })] : []),
    ]);

    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not save chat history." },
      { status: 400 },
    );
  }
}
