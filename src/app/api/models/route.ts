import { NextResponse } from "next/server";
import { GEMINI_MODEL, listGeminiModels, normalizeModelName } from "@/lib/gemini";

export const runtime = "nodejs";

export async function GET() {
  try {
    const models = await listGeminiModels();
    const configuredModel = normalizeModelName(GEMINI_MODEL);
    const defaultModel = models.some((model) => model.name === configuredModel)
      ? configuredModel
      : models[0]?.name || "";
    return NextResponse.json({ models, defaultModel });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not load Gemini models." },
      { status: 400 },
    );
  }
}
