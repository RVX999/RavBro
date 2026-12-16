import { GoogleGenAI } from "@google/genai";

const API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export type GeminiModel = {
  name: string;
  displayName: string;
  description?: string;
};

function supportsGenerateContent(
  model: unknown,
): model is {
  name: string;
  displayName?: unknown;
  description?: unknown;
  supportedGenerationMethods: unknown[];
} {
  if (typeof model !== "object" || model === null) return false;
  if (!("name" in model) || !("supportedGenerationMethods" in model)) return false;
  return (
    typeof model.name === "string" &&
    Array.isArray(model.supportedGenerationMethods) &&
    model.supportedGenerationMethods.includes("generateContent")
  );
}

function apiKey() {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("Gemini API key is missing. Set GEMINI_API_KEY in .env.local.");
  return key;
}

export function normalizeModelName(value: unknown) {
  if (typeof value !== "string") throw new Error("A model must be selected.");
  const name = value.trim().replace(/^models\//, "");
  if (!/^[a-zA-Z0-9._-]+$/.test(name)) throw new Error("Invalid Gemini model name.");
  return name;
}

async function googleError(response: Response) {
  let message = `Google Gemini API returned ${response.status}.`;
  try {
    const body = await response.json();
    if (typeof body?.error?.message === "string") message = body.error.message;
  } catch {
    // Keep the HTTP status message when the provider response is not JSON.
  }
  return message;
}

export async function listGeminiModels(): Promise<GeminiModel[]> {
  const key = apiKey();
  const listedModels: unknown[] = [];
  const seenTokens = new Set<string>();
  let pageToken: string | undefined;
  let pageCount = 0;

  do {
    const url = new URL(`${API_BASE_URL}/models`);
    url.searchParams.set("key", key);
    url.searchParams.set("pageSize", "100");
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error(await googleError(response));
    const body = await response.json();
    if (!Array.isArray(body.models)) throw new Error("Google returned an invalid model list.");
    listedModels.push(...body.models);

    pageToken = typeof body.nextPageToken === "string" ? body.nextPageToken : undefined;
    if (pageToken && seenTokens.has(pageToken)) {
      throw new Error("Google returned a repeated model-list page token.");
    }
    if (pageToken) seenTokens.add(pageToken);
    pageCount += 1;
    if (pageToken && pageCount >= 100) {
      throw new Error("Google model list exceeded the pagination limit.");
    }
  } while (pageToken);

  return listedModels
    .filter(supportsGenerateContent)
    .map((model: { name: string; displayName?: unknown; description?: unknown }) => ({
      name: normalizeModelName(model.name),
      displayName:
        typeof model.displayName === "string" ? model.displayName : model.name,
      ...(typeof model.description === "string" ? { description: model.description } : {}),
    }));
}

export async function testGeminiModel(value: unknown) {
  const model = normalizeModelName(value);
  const response = await fetch(
    `${API_BASE_URL}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey())}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: "Reply with OK." }] }],
        generationConfig: { maxOutputTokens: 4, temperature: 0 },
      }),
      cache: "no-store",
    },
  );
  if (!response.ok) throw new Error(await googleError(response));
  return model;
}

export function geminiClient() {
  return new GoogleGenAI({ apiKey: apiKey() });
}

export const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
