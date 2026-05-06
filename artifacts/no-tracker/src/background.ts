import { getAccessToken, getCachedToken, saveToken, clearToken } from "./storage.js";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "GET_TOKEN") {
    handleGetToken(message.interactive ?? false)
      .then((token) => sendResponse({ token }))
      .catch((err) => sendResponse({ error: String(err) }));
    return true;
  }

  if (message.type === "SIGN_OUT") {
    clearToken()
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
});

async function handleGetToken(interactive: boolean): Promise<string> {
  const cached = await getCachedToken();
  if (cached) return cached;

  const token = await getAccessToken(interactive);
  await saveToken(token, 3500);
  return token;
}
