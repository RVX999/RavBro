import { NextResponse } from "next/server";
export async function GET() {
  return NextResponse.json({
    app: "RavBro",
    version: "1.0.0",
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    workspaceConfigured: Boolean(process.env.RAVBRO_WORKSPACE)
  });
}
