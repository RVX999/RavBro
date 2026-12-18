import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

const API_KEY_SETTING = "geminiApiKey";

export async function GET() {
  try {
    const setting = await prisma.appSetting.findUnique({
      where: { key: API_KEY_SETTING },
      select: { key: true },
    });
    return NextResponse.json({ apiKeyConfigured: Boolean(setting) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not load settings." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
    if (!apiKey || apiKey.length > 4096) {
      throw new Error("Enter a valid Gemini API key.");
    }

    await prisma.appSetting.upsert({
      where: { key: API_KEY_SETTING },
      create: { key: API_KEY_SETTING, value: apiKey },
      update: { value: apiKey },
    });

    return NextResponse.json({ ok: true, apiKeyConfigured: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not save the API key." },
      { status: 400 },
    );
  }
}

export async function DELETE() {
  try {
    await prisma.appSetting.deleteMany({ where: { key: API_KEY_SETTING } });
    return NextResponse.json({ ok: true, apiKeyConfigured: false });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not remove the API key." },
      { status: 500 },
    );
  }
}
