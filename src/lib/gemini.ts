import { GoogleGenAI } from "@google/genai";

export function geminiClient() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("Gemini API key is missing. Set GEMINI_API_KEY in .env.local.");
  return new GoogleGenAI({ apiKey: key });
}

export const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
