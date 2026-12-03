import type { Config, Context } from "@netlify/functions";
import { DEFAULT_GEMINI_MODEL, handleAiCommentRequest } from "../../lib/ai-comment-core.mjs";

export default async (req: Request, _context: Context) => {
  return handleAiCommentRequest(req, {
    apiKey: Netlify.env.get("GEMINI_API_KEY") || "",
    gatewayBaseUrl: Netlify.env.get("GOOGLE_GEMINI_BASE_URL") || "",
    preferredModel: Netlify.env.get("GEMINI_MODEL") || DEFAULT_GEMINI_MODEL,
    enforceOrigin: true,
    enforceRateLimit: true,
  });
};

export const config: Config = {
  path: "/api/ai-comment",
  method: "POST",
  rateLimit: {
    windowLimit: 30,
    windowSize: 60,
    aggregateBy: ["ip", "domain"],
  },
};
