import { requireEnv } from "./env.js";

export interface Settings {
  timeWindowDays: number;
}

export interface EmailReply {
  id: string;
  threadId: string;
  senderName: string;
  senderEmail: string;
  subject: string;
  replySnippet: string;
  replyFull: string;
  date: string;
  classification?: Classification;
  status: "pending" | "confirmed_no" | "not_a_no" | "skipped";
}

export interface Classification {
  label: "Negative" | "Ambiguous" | "Positive" | "Neutral";
  confidence: number;
  reason: string;
  key_phrase: string;
}

export interface CacheEntry {
  timestamp: number;
  emails: EmailReply[];
}

const SETTINGS_KEY = "nt_settings";
const CACHE_KEY = "nt_cache";

const DEFAULT_SETTINGS: Settings = {
  timeWindowDays: 30,
};

export async function getSettings(): Promise<Settings> {
  return new Promise((resolve) => {
    chrome.storage.local.get(SETTINGS_KEY, (result) => {
      const stored = result[SETTINGS_KEY] as Partial<Settings> | undefined;
      resolve({
        timeWindowDays:
          typeof stored?.timeWindowDays === "number"
            ? stored.timeWindowDays
            : DEFAULT_SETTINGS.timeWindowDays,
      });
    });
  });
}

export async function saveSettings(settings: Settings): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [SETTINGS_KEY]: settings }, resolve);
  });
}

export async function getCache(): Promise<CacheEntry | null> {
  return new Promise((resolve) => {
    chrome.storage.local.get(CACHE_KEY, (result) => {
      resolve(result[CACHE_KEY] ?? null);
    });
  });
}

export async function saveCache(entry: CacheEntry): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [CACHE_KEY]: entry }, resolve);
  });
}

export async function clearCache(): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.local.remove(CACHE_KEY, resolve);
  });
}

export async function getAccessToken(interactive: boolean): Promise<string> {
  const clientId = requireEnv("googleOAuthClientId", "GOOGLE_OAUTH_CLIENT_ID");

  return new Promise((resolve, reject) => {
    const redirectUri = `https://${chrome.runtime.id}.chromiumapp.org/`;
    const scope = "https://www.googleapis.com/auth/gmail.readonly";
    const authUrl =
      `https://accounts.google.com/o/oauth2/v2/auth` +
      `?client_id=${encodeURIComponent(clientId)}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&response_type=token` +
      `&scope=${encodeURIComponent(scope)}`;

    chrome.identity.launchWebAuthFlow(
      { url: authUrl, interactive },
      (responseUrl) => {
        if (chrome.runtime.lastError || !responseUrl) {
          reject(new Error(chrome.runtime.lastError?.message ?? "Auth cancelled"));
          return;
        }
        const hash = new URL(responseUrl).hash.slice(1);
        const params = new URLSearchParams(hash);
        const token = params.get("access_token");
        if (!token) {
          reject(new Error("No access token in response"));
          return;
        }
        resolve(token);
      }
    );
  });
}

export async function saveToken(token: string, expiresIn: number): Promise<void> {
  const expiresAt = Date.now() + expiresIn * 1000;
  return new Promise((resolve) => {
    chrome.storage.local.set({ nt_token: token, nt_token_expires: expiresAt }, resolve);
  });
}

export async function getCachedToken(): Promise<string | null> {
  return new Promise((resolve) => {
    chrome.storage.local.get(["nt_token", "nt_token_expires"], (result) => {
      const token = result["nt_token"] as string | undefined;
      const expires = result["nt_token_expires"] as number | undefined;
      if (token && expires && Date.now() < expires - 60_000) {
        resolve(token);
      } else {
        resolve(null);
      }
    });
  });
}

export async function clearToken(): Promise<void> {
  return new Promise((resolve) => {
    chrome.storage.local.remove(["nt_token", "nt_token_expires"], resolve);
  });
}
