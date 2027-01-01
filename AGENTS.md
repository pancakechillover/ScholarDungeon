# AGENTS.md — Scholar's Dungeon

Read this first. Chat with the user in **Chinese**; the app UI is **pure English**.

This file lives inside **`ScholarDungeon`** (primary repo, Vercel deployment) and is also copied into **`Rougue2`** when synced.
- **WorkBuddy / Qoder CN / spawned agents** working inside a `ScholarDungeon` git worktree follow the **Worktree Worker** rules below.
- **Google AI Studio** does **not** participate in live multi-agent orchestration — it only reads this file after `ScholarDungeon` is synced/packed into **`Rougue2`**. When working directly in `Rougue2`, follow the **Direct Main / Release** rules below.

## Project & Docs

- **Stack**: React 19 + Vite + TypeScript + Tailwind 4 + Zustand + Recharts; Vercel serverless API (`api/`) + Redis / Supabase Realtime cloud sync / WebDAV / Web Push; PWA.
- **Product**: Gamified study & Lyubishev-style time-ledger PWA (Stopwatch / Countdown / Rest timer, Expeditions, Ledger Calendar/List/Split/Analytics, Journal, Stats, Shop/Gacha, Guilds, Sage AI).
- **Design & History Docs**:
  - Architecture & 3.0 Lyubishev Ledger design: [`docs/PLAN.md`](./docs/PLAN.md)
  - 3.0 UI handoff notes: [`docs/PLAN-3.0-HANDOFF.md`](./docs/PLAN-3.0-HANDOFF.md)
  - Legacy `v1.0.0` economy notes (Talents/Quests removed, `1 focus min = 1 coin`): [`docs/CHANGELOG-1.0.0.md`](./docs/CHANGELOG-1.0.0.md)
- Do not re-introduce retired systems (`TalentsView`, `QuestManager`, session multipliers).

## Multi-Agent & Branch Workflow

### 1. Worktree Worker (WorkBuddy / Qoder CN / helper agents on `ScholarDungeon`)
- Work **only** inside your assigned git worktree branch (cut from latest `main`) and stay within the assigned task scope.
- Avoid unrelated edits to hot files (`src/App.tsx`, `src/components/ledger/LedgerView.tsx`, etc.) unless the task requires them.
- **Do NOT bump versions** (`package.json`, `src/version.ts`, `public/version.json`) and **do NOT push** or edit `main`. Commit your scoped fix on the worktree branch; the Antigravity coordinator reviews, merges into `main`, bumps the version once, and runs final verification.
- Never force-push or delete user files.

### 2. Direct Main / Release (Antigravity `main` session, or Google AI Studio on `Rougue2`)
- Commit cleanly to `main`. Keep unrelated local notes untouched (never commit untracked `.canvas` / personal `.md` notes, `.workbuddy/`, or `.obsidian*`). Never force-push.
- On every code change, bump version in **`package.json`** (`"version"`) and **`src/version.ts`** (`APP_VERSION`, `LAST_UPDATE_DATE`, `LAST_UPDATE_TIME`, plus prepend one entry to `RELEASE_HISTORY`).
- `public/version.json` is auto-generated during `pnpm build` (`scripts/generate-version.ts`). Never edit it manually alone.
- Keep `api/` serverless rules green: max 12 `.ts` route files, shared helpers under `api/_shared/`, explicit `.js` extensions on relative imports (`"type": "module"`), Bearer session auth via `_shared/identity.ts` `resolveSyncIdentity()`, and match `server.ts` dev shim behavior when editing `api/sync` or `api/teams`.
- Verify with `pnpm typecheck`, `pnpm test` (note: Clash fake-ip may cause a single `dav.example.com` false positive locally), and `pnpm build` (CI runs `.github/workflows/ci.yml`: `typecheck` / `lint` / `test` / `build`).

## Hard UI Rules (Must Not Violate)

- **Pure English UI**: Every label, button, tooltip, and placeholder in `src/` must be English.
- **All Themes (Dark: `indigo`/`night`/`forest`/`ocean`; Light: `daylight`/`warm`/`candy`)**:
  - `src/index.css` inverts `--color-slate-*` and remaps `--color-indigo-*` in `warm`/`candy`, and forces `#ffffff !important` on solid `.bg-*-500/600` buttons.
  - Never use bare pale `text-*-200/300` on tinted/light backgrounds. Keep Gold `<Coins>` icons consistent bright gold (`text-amber-500`, adjusted to `#d97706` in `warm`) rather than muddy brown `#b45309`.
- **No Native `<select>` or `<input type="date">`**: Always reuse `<PopoverPortal>`, `<DatePicker>`, `<DateTime24Picker>`, `<TagBadge>`, and `<DurationText>`.
- **Full-Screen Modals**: Always render via `createPortal(..., document.body)`.
- **Touch Usability**: Critical row/card actions must be visible/tappable without hover-only hiding.
- **Italic Clipping**: Add `pr-1` (or similar padding) on italic bold headings/metrics.
- **Red-Dot Badges**: Bottom-right (`-bottom-0.5 -right-0.5`), never top-right.

## Web Push Troubleshooting (in order)

1. Test in a new tab or installed PWA (iframes block push) -> 2. permission "Allowed" -> 3. SW console `Application > Service Workers > Inspect` -> 4. OS focus-assist -> 5. Dev settings "Test Local Notification (Direct)" -> 6. VAPID keys changed? Then "Clear Server Sub" + "Reset Service Worker".
