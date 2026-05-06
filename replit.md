# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)

## Key Commands

- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server run dev` — run API server locally

See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.

## Artifacts

### No-Tracker Chrome Extension (`artifacts/no-tracker/`)
A Chrome Extension (Manifest V3) — "No-Tracker: Email Rejection Review Tool".

**Features:**
- Gmail OAuth via `chrome.identity.launchWebAuthFlow` (configurable Client ID)
- Gmail thread scanning with auto-reply filtering
- OpenAI GPT-4o-mini classification (Negative / Ambiguous / Positive / Neutral), batched in groups of 5
- Review queue UI: sorted by label then confidence, expandable reply text
- Airtable REST API integration for logging confirmed rejections
- Settings panel (all keys stored in `chrome.storage.local`)
- Results cached locally for 6 hours

**Build:** `pnpm --filter @workspace/no-tracker run build` → outputs `dist/`  
**Load in Chrome:** `chrome://extensions` → Developer Mode → Load unpacked → select `artifacts/no-tracker/`  
**Setup guide:** `artifacts/no-tracker/SETUP.md`

**Source files:**
- `src/storage.ts` — types, chrome.storage wrappers, OAuth token helpers
- `src/gmail.ts` — Gmail API fetch, thread filtering, auto-reply detection
- `src/ai.ts` — OpenAI classification + sorting logic
- `src/airtable.ts` — Airtable REST push
- `src/background.ts` — service worker, token management
- `src/popup.ts` — full UI rendering (no framework, pure TS DOM manipulation)
