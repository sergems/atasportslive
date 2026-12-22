# USD → UGX Price Estimates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Show a small UGX estimate next to user-facing USD prices, using the admin-configured exchange rate.

**Architecture:** Add `pawapay_exchange_rate` to public settings, a small `currency.ts` helper + `UgxApprox` component in the web app, then wire it into existing user-facing USD price displays.

**Tech Stack:** Express 5 settings route, React 19, TanStack Query, Tailwind CSS, Vite.

**Spec:** `docs/superpowers/specs/2026-12-22-usd-ugx-estimates-design.md`

## Global Constraints

- Estimates use `pawapay_exchange_rate` from `/api/settings/public`, fallback `3700`.
- Display format: `≈ UGX 6,290`, whole shillings, hidden for missing/zero/negative amounts.
- Do not alter admin tables, wallet balances, transaction histories, or APIs other than whitelisting the rate key.
- No new dependencies.

## Review Focus

- Missing/invalid rate setting falls back to 3,700 and never renders `NaN` or `UGX NaN`.
- Zero/free prices (`$0`, `FREE`) render no UGX estimate.
- Tight layouts (stream badges, paywall plan buttons) do not overflow when the estimate is added.
- Live channel query cache key stays compatible with the shared `['settings', 'public']` key.
- Existing USD price text remains unchanged; UGX estimate is supplementary.

---

## File Structure

- Modify: `artifacts/api-server/src/routes/settings.ts` — whitelist `pawapay_exchange_rate`.
- Create: `artifacts/ata-platform/src/lib/currency.ts` — `USD_TO_UGX_FALLBACK`, `formatUgxEstimate`, `useUsdUgxRate`.
- Create: `artifacts/ata-platform/src/components/ui/ugx-approx.tsx` — compact estimate component.
- Modify: `artifacts/ata-platform/src/pages/home.tsx`, `pages/streams/index.tsx`, `pages/streams/[id].tsx`, `pages/upcoming.tsx`, `pages/fixtures.tsx` — stream access prices.
- Modify: `artifacts/ata-platform/src/pages/subscriptions.tsx`, `pages/live-channel.tsx` — subscription prices, live paywall, quick-predict stake.
- Modify: `artifacts/ata-platform/src/pages/games/[id].tsx` — prediction stake.
- Modify: `artifacts/ata-platform/src/pages/tournaments/index.tsx`, `pages/tournaments/[slug].tsx` — entry fees, prizes.
- Modify: `artifacts/ata-platform/src/pages/wallet.tsx` — deposit/withdraw amount inputs.
- Modify: `artifacts/ata-platform/src/pages/admin/settings.tsx` — clarify exchange-rate helper text.

### Task 1: Rate endpoint + shared helper/component

**Files:**
- Create: `artifacts/ata-platform/src/lib/currency.ts`
- Create: `artifacts/ata-platform/src/components/ui/ugx-approx.tsx`
- Modify: `artifacts/api-server/src/routes/settings.ts`

**Interfaces:**
- Produces:
  - `formatUgxEstimate(value: unknown, rate?: number): string | null`
  - `useUsdUgxRate(): number`
  - `<UgxApprox usd={number|string|null} inline? className? />`

- [x] **Step 1:** Add `"pawapay_exchange_rate"` to `PUBLIC_SETTING_KEYS` in `settings.ts`.
- [x] **Step 2:** Create `currency.ts`: fallback 3700, hook reads `['settings','public']` query and parses rate; formatter returns `null` for non-finite/≤0 values, otherwise `≈ UGX ${Math.round(usd * rate).toLocaleString('en-US')}`.
- [x] **Step 3:** Create `UgxApprox` component rendering the estimate in `text-[10px] font-mono leading-tight text-slate-500` with rate tooltip; optional `inline` uses inline span.
- [x] **Step 4:** Run `pnpm --filter ./artifacts/ata-platform run typecheck`.

### Task 2: Stream + subscription surfaces

**Files:**
- Modify: `home.tsx`, `streams/index.tsx`, `streams/[id].tsx`, `upcoming.tsx`, `fixtures.tsx`, `subscriptions.tsx`, `live-channel.tsx`

- [x] Add `<UgxApprox>` under/next to each paid stream price (skip free/access-granted states).
- [x] Subscriptions: estimate under plan card price and in confirmation dialog amount row.
- [x] Live channel StreamGate: inline estimate on signed-out "from $X/day" line; estimate under selected plan price; quick-predict stake estimate under the input.
- [x] Run web typecheck.

### Task 3: Tournaments, predictions, wallet inputs

**Files:**
- Modify: `pages/tournaments/index.tsx`, `pages/tournaments/[slug].tsx`, `pages/games/[id].tsx`, `pages/wallet.tsx`, `pages/admin/settings.tsx`

- [x] Tournament card entry fee: add small estimate under entry text when fee > 0.
- [x] Tournament detail: estimate in header entry-fee badge row, register/pay card fee row + under Pay button, and prize breakdown cells.
- [x] Game detail: estimate under stake input when stake > 0.
- [x] Wallet: estimate under each deposit/withdraw USD amount input when amount > 0.
- [x] Update admin settings helper text for exchange rate.
- [x] Run `pnpm run typecheck` and `pnpm --filter ./artifacts/ata-platform run build`.

### Task 4: Verification

- [x] Confirm built bundle contains `≈ UGX` / `UgxApprox` logic and exceeds no layout exceptions in typecheck/build.
- [x] Inspect `git diff` for unintended files; leave `apps/mobile/app.json` and untracked `uploads/thumb-*.jpg` untouched.
