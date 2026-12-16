import { NextResponse } from "next/server";
import { testGeminiModel } from "@/lib/gemini";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const model = await testGeminiModel(body?.model);
    return NextResponse.json({ ok: true, model });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Gemini model test failed." },
      { status: 400 },
    );
  }
}
