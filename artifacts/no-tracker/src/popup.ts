import {
  getSettings,
  saveSettings,
  getCache,
  saveCache,
  clearCache,
  clearToken,
  type Settings,
  type EmailReply,
  type Classification,
} from "./storage.js";
import { fetchRejectionReplies } from "./gmail.js";
import { classifyEmails, sortEmails } from "./ai.js";
import { pushToAirtable, fetchAllRecords } from "./airtable.js";
import { toCsv, downloadCsv } from "./csv.js";

type View = "queue" | "settings";

interface AppState {
  view: View;
  emails: EmailReply[];
  isScanning: boolean;
  isDownloadingNoList: boolean;
  progressMsg: string;
  showPositiveNeutral: boolean;
  settings: Settings;
  toast: { msg: string; type: "success" | "error" } | null;
  toastTimer: number | null;
}

const state: AppState = {
  view: "queue",
  emails: [],
  isScanning: false,
  isDownloadingNoList: false,
  progressMsg: "",
  showPositiveNeutral: false,
  settings: {
    timeWindowDays: 30,
  },
  toast: null,
  toastTimer: null,
};

async function init() {
  state.settings = await getSettings();
  const cache = await getCache();
  if (cache) {
    const ageHours = (Date.now() - cache.timestamp) / 3_600_000;
    if (ageHours < 6) {
      state.emails = cache.emails;
    }
  }
  render();
  bindGlobalEvents();
}

function showToast(msg: string, type: "success" | "error" = "success") {
  if (state.toastTimer !== null) clearTimeout(state.toastTimer);
  state.toast = { msg, type };
  render();
  state.toastTimer = window.setTimeout(() => {
    state.toast = null;
    state.toastTimer = null;
    render();
  }, 3000);
}

async function getToken(interactive: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: "GET_TOKEN", interactive }, (res) => {
      if (chrome.runtime.lastError || res?.error) {
        reject(new Error(res?.error ?? chrome.runtime.lastError?.message));
      } else {
        resolve(res.token as string);
      }
    });
  });
}

async function runScan() {
  if (state.isScanning) return;
  const { timeWindowDays } = state.settings;

  state.isScanning = true;
  state.progressMsg = "Authenticating with Gmail...";
  render();

  try {
    const token = await getToken(true);

    state.progressMsg = "Fetching Gmail threads...";
    render();

    const emails = await fetchRejectionReplies(token, timeWindowDays, (msg) => {
      state.progressMsg = msg;
      render();
    });

    if (emails.length === 0) {
      state.emails = [];
      state.isScanning = false;
      state.progressMsg = "";
      render();
      showToast("No qualifying replies found.", "success");
      await clearCache();
      return;
    }

    state.progressMsg = "Classifying with AI...";
    render();

    const classified = await classifyEmails(emails, (msg) => {
      state.progressMsg = msg;
      render();
    });

    state.emails = sortEmails(classified);
    await saveCache({ timestamp: Date.now(), emails: state.emails });
  } catch (err) {
    showToast(String(err), "error");
  } finally {
    state.isScanning = false;
    state.progressMsg = "";
    render();
  }
}

async function handleConfirmNo(emailId: string) {
  const email = state.emails.find((e) => e.id === emailId);
  if (!email) return;

  try {
    await pushToAirtable(email);
    email.status = "confirmed_no";
    await saveCache({ timestamp: Date.now(), emails: state.emails });
    showToast(`Logged "${email.senderName}" to Airtable.`);
    render();
  } catch (err) {
    showToast(String(err), "error");
  }
}

async function handleDownloadNoList() {
  if (state.isDownloadingNoList) return;
  state.isDownloadingNoList = true;
  render();
  try {
    const records = await fetchAllRecords();
    if (records.length === 0) {
      showToast("No-list is empty.", "success");
      return;
    }
    const rows = records.map((r) => r.fields);
    const cols = [
      "Name",
      "Email",
      "Subject",
      "Classification",
      "Confidence",
      "Reason",
      "Key Phrase",
      "Reply Date",
      "Reply Snippet",
    ];
    const csv = toCsv(rows, cols);
    const date = new Date().toISOString().slice(0, 10);
    downloadCsv(`no-tracker-no-list-${date}.csv`, csv);
    showToast(
      `Downloaded ${records.length} record${records.length === 1 ? "" : "s"}.`
    );
  } catch (err) {
    showToast(String(err), "error");
  } finally {
    state.isDownloadingNoList = false;
    render();
  }
}

function handleAction(emailId: string, action: "confirmed_no" | "not_a_no" | "skipped") {
  if (action === "confirmed_no") {
    handleConfirmNo(emailId);
    return;
  }
  const email = state.emails.find((e) => e.id === emailId);
  if (email) {
    email.status = action;
    saveCache({ timestamp: Date.now(), emails: state.emails });
    render();
  }
}

function handleToggleExpand(emailId: string) {
  const card = document.querySelector(`[data-id="${emailId}"]`);
  if (!card) return;
  const snippet = card.querySelector(".reply-snippet");
  const full = card.querySelector(".reply-full");
  const btn = card.querySelector(".expand-btn");
  if (!snippet || !full || !btn) return;
  const isExpanded = (full as HTMLElement).style.display !== "none";
  (full as HTMLElement).style.display = isExpanded ? "none" : "block";
  (snippet as HTMLElement).style.display = isExpanded ? "block" : "none";
  btn.textContent = isExpanded ? "Show more" : "Show less";
}

function bindGlobalEvents() {
  document.addEventListener("click", async (e) => {
    const target = e.target as HTMLElement;
    const action = target.dataset["action"];
    const emailId = target.dataset["id"];

    if (target.id === "btn-scan") {
      await runScan();
      return;
    }
    if (target.id === "btn-settings") {
      state.view = "settings";
      render();
      return;
    }
    if (target.id === "btn-back") {
      state.view = "queue";
      render();
      return;
    }
    if (target.id === "btn-save-settings") {
      await saveCurrentSettings();
      return;
    }
    if (target.id === "btn-download-nolist") {
      await handleDownloadNoList();
      return;
    }
    if (target.id === "btn-clear-cache") {
      await clearCache();
      state.emails = [];
      showToast("Cache cleared.");
      render();
      return;
    }
    if (target.id === "btn-sign-out") {
      await clearToken();
      showToast("Signed out.");
      return;
    }
    if (target.id === "toggle-positive-neutral") {
      state.showPositiveNeutral = !state.showPositiveNeutral;
      render();
      return;
    }
    if (action && emailId) {
      if (action === "expand") {
        handleToggleExpand(emailId);
      } else {
        handleAction(emailId, action as "confirmed_no" | "not_a_no" | "skipped");
      }
    }
  });
}

async function saveCurrentSettings() {
  const windowEl = document.getElementById("input-time-window") as HTMLSelectElement | null;
  if (windowEl) state.settings.timeWindowDays = Number(windowEl.value);

  await saveSettings(state.settings);
  showToast("Settings saved.");
  state.view = "queue";
  render();
}

function labelColor(label: Classification["label"]): string {
  const map: Record<string, string> = {
    Negative: "label-negative",
    Ambiguous: "label-ambiguous",
    Positive: "label-positive",
    Neutral: "label-neutral",
  };
  return map[label] ?? "label-neutral";
}

function renderEmailCard(email: EmailReply): string {
  const c = email.classification;
  const isActioned = email.status !== "pending";
  const statusBadge = isActioned
    ? `<span class="status-badge status-${email.status}">${email.status.replace("_", " ")}</span>`
    : "";

  return `
    <div class="card ${isActioned ? "card-actioned" : ""}" data-id="${email.id}">
      <div class="card-header">
        <div class="card-sender">
          <span class="sender-name">${escapeHtml(email.senderName)}</span>
          <span class="sender-email">${escapeHtml(email.senderEmail)}</span>
        </div>
        <div class="card-meta">
          ${statusBadge}
          ${c ? `<span class="label ${labelColor(c.label)}">${c.label}</span>` : ""}
          ${c ? `<span class="confidence">${c.confidence}%</span>` : ""}
        </div>
      </div>
      <div class="card-subject">${escapeHtml(email.subject)}</div>
      <div class="card-date">${escapeHtml(email.date)}</div>
      ${
        c
          ? `<div class="card-reason"><em>${escapeHtml(c.reason)}</em>${c.key_phrase ? ` — <strong>"${escapeHtml(c.key_phrase)}"</strong>` : ""}</div>`
          : ""
      }
      <div class="reply-snippet">${escapeHtml(email.replySnippet)}${email.replyFull.length > 300 ? "..." : ""}</div>
      <div class="reply-full" style="display:none">${escapeHtml(email.replyFull)}</div>
      ${
        email.replyFull.length > 300
          ? `<button class="btn-text expand-btn" data-action="expand" data-id="${email.id}">Show more</button>`
          : ""
      }
      ${
        !isActioned
          ? `<div class="card-actions">
              <button class="btn btn-danger" data-action="confirmed_no" data-id="${email.id}">Confirm No</button>
              <button class="btn btn-secondary" data-action="not_a_no" data-id="${email.id}">Not a No</button>
              <button class="btn btn-ghost" data-action="skipped" data-id="${email.id}">Skip</button>
            </div>`
          : ""
      }
    </div>
  `;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function renderQueue(): string {
  const visible = state.emails.filter((e) => {
    if (!state.showPositiveNeutral && e.classification) {
      if (e.classification.label === "Positive" || e.classification.label === "Neutral") {
        return false;
      }
    }
    return true;
  });

  const pending = visible.filter((e) => e.status === "pending").length;
  const total = state.emails.length;

  const toggleLabel = state.showPositiveNeutral
    ? "Hide Positive &amp; Neutral"
    : "Show Positive &amp; Neutral";

  return `
    <div class="toolbar">
      <div class="toolbar-left">
        <span class="count-badge">${pending} pending${total > 0 ? ` / ${total} total` : ""}</span>
        ${total > 0 ? `<button class="btn-text" id="toggle-positive-neutral">${toggleLabel}</button>` : ""}
        <button class="btn-text" id="btn-download-nolist" ${state.isDownloadingNoList ? "disabled" : ""}>
          ${state.isDownloadingNoList ? "Downloading..." : "Download No-List"}
        </button>
      </div>
      <div class="toolbar-right">
        <button class="btn btn-primary" id="btn-scan" ${state.isScanning ? "disabled" : ""}>
          ${state.isScanning ? "Scanning..." : "Scan Inbox"}
        </button>
      </div>
    </div>
    ${state.isScanning ? `<div class="progress-bar"><div class="progress-fill"></div></div><p class="progress-msg">${escapeHtml(state.progressMsg)}</p>` : ""}
    ${
      visible.length === 0 && !state.isScanning
        ? `<div class="empty-state">
            <div class="empty-icon">📭</div>
            <p>No replies to review.</p>
            <p class="empty-hint">Click "Scan Inbox" to fetch and classify emails.</p>
          </div>`
        : visible.map(renderEmailCard).join("")
    }
  `;
}

function renderSettings(): string {
  const s = state.settings;
  return `
    <div class="settings-form">
      <div class="form-group">
        <label>Scan Window</label>
        <select id="input-time-window" class="input">
          ${[7, 14, 30, 60, 90]
            .map((d) => `<option value="${d}" ${s.timeWindowDays === d ? "selected" : ""}>${d} days</option>`)
            .join("")}
        </select>
        <small>How many days back to search Gmail for sent threads.</small>
      </div>
      <hr class="divider" />
      <div class="form-group">
        <label>API Keys</label>
        <small>
          Gemini, Google OAuth, and Airtable credentials are configured in
          <code>artifacts/no-tracker/.env</code> and baked in at build time.
          To rotate or change them, edit <code>.env</code> and run
          <code>pnpm build</code>, then reload the extension.
        </small>
      </div>
      <hr class="divider" />
      <div class="settings-actions">
        <button class="btn btn-primary" id="btn-save-settings">Save Settings</button>
        <button class="btn btn-ghost" id="btn-clear-cache">Clear Cache</button>
        <button class="btn btn-ghost" id="btn-sign-out">Sign Out</button>
      </div>
    </div>
  `;
}

function render() {
  const app = document.getElementById("app");
  if (!app) return;

  const toastHtml = state.toast
    ? `<div class="toast toast-${state.toast.type}">${escapeHtml(state.toast.msg)}</div>`
    : "";

  const headerAction =
    state.view === "settings"
      ? `<button class="btn-icon" id="btn-back" title="Back">←</button>`
      : `<button class="btn-icon" id="btn-settings" title="Settings">⚙</button>`;

  const content = state.view === "settings" ? renderSettings() : renderQueue();

  app.innerHTML = `
    ${toastHtml}
    <header class="header">
      <div class="header-left">
        <span class="logo">No-Tracker</span>
        ${state.view === "queue" ? `<span class="logo-sub">Rejection Review</span>` : ""}
      </div>
      ${headerAction}
    </header>
    <main class="main">
      ${content}
    </main>
  `;
}

document.addEventListener("DOMContentLoaded", init);
