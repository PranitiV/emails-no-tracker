import type { EmailReply } from "./storage.js";
import { env, requireEnv } from "./env.js";

export async function pushToAirtable(email: EmailReply): Promise<void> {
  const apiKey = requireEnv("airtableApiKey", "AIRTABLE_API_KEY");
  const baseId = requireEnv("airtableBaseId", "AIRTABLE_BASE_ID");
  const tableName = env.airtableTableName;

  const url = `https://api.airtable.com/v0/${baseId}/${encodeURIComponent(tableName)}`;

  const fields: Record<string, string | number> = {
    Name: email.senderName,
    Email: email.senderEmail,
    "Reply Date": email.date,
    "Reply Snippet": email.replySnippet,
    Subject: email.subject,
    Classification: email.classification?.label ?? "Unknown",
    Reason: email.classification?.reason ?? "",
    Confidence: email.classification?.confidence ?? 0,
    "Key Phrase": email.classification?.key_phrase ?? "",
  };

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ fields }),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Airtable API error ${res.status}: ${err}`);
  }
}

export interface AirtableRecord {
  id: string;
  createdTime: string;
  fields: Record<string, unknown>;
}

export async function fetchAllRecords(): Promise<AirtableRecord[]> {
  const apiKey = requireEnv("airtableApiKey", "AIRTABLE_API_KEY");
  const baseId = requireEnv("airtableBaseId", "AIRTABLE_BASE_ID");
  const tableName = env.airtableTableName;
  const baseUrl = `https://api.airtable.com/v0/${baseId}/${encodeURIComponent(tableName)}`;

  const all: AirtableRecord[] = [];
  let offset: string | undefined;
  do {
    const url = new URL(baseUrl);
    url.searchParams.set("pageSize", "100");
    if (offset) url.searchParams.set("offset", offset);
    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Airtable API error ${res.status}: ${err}`);
    }
    const data = (await res.json()) as {
      records: AirtableRecord[];
      offset?: string;
    };
    all.push(...data.records);
    offset = data.offset;
  } while (offset);

  return all;
}
