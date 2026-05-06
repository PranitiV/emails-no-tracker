import type { Classification, EmailReply } from "./storage.js";
import { requireEnv } from "./env.js";

const GEMINI_MODEL = "gemini-2.5-flash-lite";
const GEMINI_API = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const SYSTEM_PROMPT = `You are an expert at classifying professional email replies.
Classify each reply as: Negative, Ambiguous, Positive, or Neutral.
- Negative: rejection, decline, not interested, pass, no thanks
- Ambiguous: unclear, maybe, needs follow-up, vague response
- Positive: interested, yes, want to proceed, please send more
- Neutral: informational, acknowledgment without clear direction

Always respond with valid JSON only.`;

const USER_PROMPT = (replyText: string) =>
  `Classify this email reply into Negative, Ambiguous, Positive, or Neutral.
Return JSON with: label, confidence (integer 0-100), reason (short, max 15 words), key_phrase (exact quote from the email, max 10 words).

Email reply:
"""
${replyText.slice(0, 1500)}
"""`;

const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    label: {
      type: "string",
      enum: ["Negative", "Ambiguous", "Positive", "Neutral"],
    },
    confidence: { type: "integer" },
    reason: { type: "string" },
    key_phrase: { type: "string" },
  },
  required: ["label", "confidence", "reason", "key_phrase"],
} as const;

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
  error?: { message?: string; status?: string };
}

async function classifySingle(replyText: string): Promise<Classification> {
  const apiKey = requireEnv("geminiApiKey", "GEMINI_API_KEY");

  const res = await fetch(GEMINI_API, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [
        { role: "user", parts: [{ text: USER_PROMPT(replyText) }] },
      ],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 200,
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
      },
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Gemini API error ${res.status}: ${err.slice(0, 300)}`);
  }

  const data = (await res.json()) as GeminiResponse;

  if (data.promptFeedback?.blockReason) {
    throw new Error(`Gemini blocked prompt: ${data.promptFeedback.blockReason}`);
  }

  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    const finish = data.candidates?.[0]?.finishReason ?? "unknown";
    throw new Error(`Gemini returned no text (finishReason: ${finish})`);
  }

  const parsed = JSON.parse(text) as Partial<Classification>;
  return {
    label: (
      ["Negative", "Ambiguous", "Positive", "Neutral"].includes(parsed.label ?? "")
        ? parsed.label
        : "Neutral"
    ) as Classification["label"],
    confidence: Math.min(100, Math.max(0, Number(parsed.confidence) || 50)),
    reason: parsed.reason ?? "No reason provided",
    key_phrase: parsed.key_phrase ?? "",
  };
}

export async function classifyEmails(
  emails: EmailReply[],
  onProgress?: (msg: string) => void
): Promise<EmailReply[]> {
  const BATCH_SIZE = 5;
  const results = [...emails];

  for (let i = 0; i < results.length; i += BATCH_SIZE) {
    const batch = results.slice(i, i + BATCH_SIZE);
    onProgress?.(
      `Classifying emails ${i + 1}–${Math.min(i + BATCH_SIZE, results.length)} of ${results.length}...`
    );

    const classifications = await Promise.all(
      batch.map((email) =>
        classifySingle(email.replyFull || email.replySnippet).catch((err) => {
          console.error("[ai] classify failed:", err);
          const msg = err instanceof Error ? err.message : String(err);
          return {
            label: "Neutral" as Classification["label"],
            confidence: 0,
            reason: `Error: ${msg.slice(0, 120)}`,
            key_phrase: "",
          };
        })
      )
    );

    classifications.forEach((c, idx) => {
      results[i + idx].classification = c;
    });
  }

  return results;
}

export function sortEmails(emails: EmailReply[]): EmailReply[] {
  const labelOrder: Record<string, number> = {
    Negative: 0,
    Ambiguous: 1,
    Positive: 2,
    Neutral: 3,
  };

  return [...emails].sort((a, b) => {
    const aLabel = a.classification?.label ?? "Neutral";
    const bLabel = b.classification?.label ?? "Neutral";
    const labelDiff = (labelOrder[aLabel] ?? 3) - (labelOrder[bLabel] ?? 3);
    if (labelDiff !== 0) return labelDiff;
    const aConf = a.classification?.confidence ?? 0;
    const bConf = b.classification?.confidence ?? 0;
    return bConf - aConf;
  });
}
