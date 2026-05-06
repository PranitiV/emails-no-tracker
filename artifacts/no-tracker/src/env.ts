declare const __GEMINI_API_KEY__: string;
declare const __GOOGLE_OAUTH_CLIENT_ID__: string;
declare const __AIRTABLE_API_KEY__: string;
declare const __AIRTABLE_BASE_ID__: string;
declare const __AIRTABLE_TABLE_NAME__: string;

export const env = {
  geminiApiKey: __GEMINI_API_KEY__,
  googleOAuthClientId: __GOOGLE_OAUTH_CLIENT_ID__,
  airtableApiKey: __AIRTABLE_API_KEY__,
  airtableBaseId: __AIRTABLE_BASE_ID__,
  airtableTableName: __AIRTABLE_TABLE_NAME__ || "Email Rejections",
} as const;

export function requireEnv(key: keyof typeof env, label: string): string {
  const value = env[key];
  if (!value) {
    throw new Error(
      `${label} is not configured. Add it to artifacts/no-tracker/.env and run \`pnpm build\`, then reload the extension.`
    );
  }
  return value;
}
