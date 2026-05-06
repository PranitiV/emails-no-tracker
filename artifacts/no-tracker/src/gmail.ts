import type { EmailReply } from "./storage.js";

const GMAIL_API = "https://www.googleapis.com/gmail/v1/users/me";

const AUTO_REPLY_PATTERNS = [
  /auto[\s-]?reply/i,
  /out of office/i,
  /automatic reply/i,
  /vacation responder/i,
  /away from (the )?office/i,
  /delivery (status )?notification/i,
  /mail delivery failed/i,
  /undeliverable/i,
  /mailer-daemon/i,
  /do[-\s]not[-\s]reply/i,
  /noreply/i,
];

function isAutoReply(headers: Record<string, string>, body: string): boolean {
  const subject = headers["subject"] ?? "";
  const from = headers["from"] ?? "";
  const autoSubmitted = headers["auto-submitted"] ?? "";
  const xAutoResponseSuppression = headers["x-auto-response-suppress"] ?? "";

  if (autoSubmitted && autoSubmitted !== "no") return true;
  if (xAutoResponseSuppression) return true;

  return AUTO_REPLY_PATTERNS.some(
    (p) => p.test(subject) || p.test(from) || p.test(body.slice(0, 300))
  );
}

function decodeBase64(data: string): string {
  try {
    const binary = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  } catch {
    return "";
  }
}

function extractBodyText(payload: GmailPayload): string {
  if (!payload) return "";

  if (payload.mimeType === "text/plain" && payload.body?.data) {
    return decodeBase64(payload.body.data);
  }

  if (payload.parts) {
    for (const part of payload.parts) {
      if (part.mimeType === "text/plain" && part.body?.data) {
        return decodeBase64(part.body.data);
      }
    }
    for (const part of payload.parts) {
      const nested = extractBodyText(part);
      if (nested) return nested;
    }
  }

  if (payload.body?.data) {
    return decodeBase64(payload.body.data);
  }

  return "";
}

function headersToMap(headers: Array<{ name: string; value: string }>): Record<string, string> {
  const map: Record<string, string> = {};
  for (const h of headers) {
    map[h.name.toLowerCase()] = h.value;
  }
  return map;
}

function extractEmail(raw: string): string {
  const match = raw.match(/<([^>]+)>/) ?? raw.match(/[\w.+-]+@[\w.-]+\.\w+/);
  return match ? (match[1] ?? match[0]) : raw;
}

function extractName(raw: string): string {
  const match = raw.match(/^"?([^"<]+)"?\s*</);
  return match ? match[1].trim() : extractEmail(raw);
}

interface GmailPayload {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPayload[];
  headers?: Array<{ name: string; value: string }>;
}

interface GmailMessage {
  id: string;
  threadId: string;
  payload?: GmailPayload;
  internalDate?: string;
  snippet?: string;
}

interface GmailThread {
  id: string;
  messages?: GmailMessage[];
}

async function gmailGet(path: string, token: string): Promise<unknown> {
  const res = await fetch(`${GMAIL_API}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Gmail API error ${res.status}: ${err}`);
  }
  return res.json();
}

export async function fetchRejectionReplies(
  token: string,
  timeWindowDays: number,
  onProgress?: (msg: string) => void
): Promise<EmailReply[]> {
  const afterTimestamp = Math.floor((Date.now() - timeWindowDays * 86400_000) / 1000);

  onProgress?.(`Searching for sent emails in the last ${timeWindowDays} days...`);

  const profileData = (await gmailGet("/profile", token)) as { emailAddress: string };
  const myEmail = profileData.emailAddress.toLowerCase();

  const sentData = (await gmailGet(
    `/messages?labelIds=SENT&maxResults=200&q=after:${afterTimestamp}`,
    token
  )) as { messages?: Array<{ id: string; threadId: string }> };

  const sentMessages = sentData.messages ?? [];
  if (sentMessages.length === 0) return [];

  onProgress?.(`Found ${sentMessages.length} sent messages. Fetching threads...`);

  const threadIds = [...new Set(sentMessages.map((m) => m.threadId))];

  const results: EmailReply[] = [];
  const BATCH = 10;

  for (let i = 0; i < threadIds.length; i += BATCH) {
    const batch = threadIds.slice(i, i + BATCH);
    onProgress?.(`Processing threads ${i + 1}–${Math.min(i + BATCH, threadIds.length)} of ${threadIds.length}...`);

    const threads = await Promise.all(
      batch.map((id) => gmailGet(`/threads/${id}?format=full`, token) as Promise<GmailThread>)
    );

    for (const thread of threads) {
      const messages = thread.messages ?? [];
      if (messages.length < 2) continue;

      const firstMsg = messages[0];
      const firstHeaders = headersToMap(firstMsg.payload?.headers ?? []);
      const firstFrom = firstHeaders["from"] ?? "";

      const iStarted = extractEmail(firstFrom).toLowerCase() === myEmail;
      if (!iStarted) continue;

      const replies = messages.slice(1).filter((m) => {
        const h = headersToMap(m.payload?.headers ?? []);
        const from = extractEmail(h["from"] ?? "").toLowerCase();
        return from !== myEmail;
      });

      if (replies.length === 0) continue;

      const latestReply = replies[replies.length - 1];
      const replyHeaders = headersToMap(latestReply.payload?.headers ?? []);
      const replyBody = extractBodyText(latestReply.payload ?? {});

      if (isAutoReply(replyHeaders, replyBody)) continue;

      const from = replyHeaders["from"] ?? "";
      const subject = firstHeaders["subject"] ?? "(no subject)";
      const date = new Date(Number(latestReply.internalDate)).toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      });

      const replyFull = replyBody.slice(0, 2000).trim();
      const replySnippet = replyFull.slice(0, 300);

      results.push({
        id: latestReply.id,
        threadId: thread.id,
        senderName: extractName(from),
        senderEmail: extractEmail(from),
        subject,
        replySnippet,
        replyFull,
        date,
        status: "pending",
      });
    }
  }

  onProgress?.(`Found ${results.length} replies to classify.`);
  return results;
}
