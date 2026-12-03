import { DEFAULT_GEMINI_MODEL, handleAiCommentRequest } from "../lib/ai-comment-core.mjs";

export async function GET() {
  return Response.json(
    { error: "Yalnızca POST istekleri kabul edilir." },
    { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } }
  );
}

export async function POST(req) {
  return handleAiCommentRequest(req, {
    apiKey: process.env.GEMINI_API_KEY || "",
    preferredModel: process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
    enforceOrigin: true,
    enforceRateLimit: true,
  });
}
