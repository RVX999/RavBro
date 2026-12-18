import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET() {
  try {
    const apiKey = await prisma.appSetting.findUnique({
      where: { key: "geminiApiKey" },
      select: { key: true },
    });
    return NextResponse.json({
      app: "RavBro",
      version: "1.0.0",
      geminiConfigured: Boolean(apiKey),
      workspaceConfigured: true,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Health check failed." },
      { status: 500 },
    );
  }
}
