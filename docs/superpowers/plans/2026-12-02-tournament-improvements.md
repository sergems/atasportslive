# Tournament Improvements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the 12 tournament improvements: datetime fix, category dropdown, registration nickname/photo, Wallet+Pesapal-only payments, paid-state UX, pending-draw cue, registration-name display, draw table/time scheduling, tournament scheduling/prize-breakdown setup, and completed-tournament hide/delete.

**Architecture:** Extend the existing tournament module in place. Add additive DB columns for scheduling, prize breakdown, visibility, registration nickname/photo/category; keep existing API shapes backward-compatible where possible. Implement scheduling as a pure helper in `tournament-draw.ts`/a small scheduler module invoked by the draw route after match generation. Update web admin/public pages to use the new fields.

**Tech Stack:** TypeScript, Express 5, Drizzle ORM/Postgres, React 19, Vite, Tailwind/shadcn UI, TanStack Query, existing upload endpoint (`POST /api/uploads/thumbnail` or avatar-style upload), Docker Compose deploy.

**Spec:** `docs/superpowers/specs/2026-12-02-tournament-improvements-design.md`

## Global Constraints

- Do not deploy unless the user explicitly asks; local dev first.
- Preserve existing production data; schema changes must be additive/safe.
- Registration nickname is used only in tournament/admin approvals, bracket, match card, leaderboard; account profile name remains elsewhere.
- Registration photo/selfie is optional and used in the same tournament contexts.
- Payment options are only `wallet` and `pesapal`; no payment reference UI/requirement.
- Hidden completed tournaments are invisible to non-admin on all public tournament endpoints/pages; admins can still see/manage.
- Delete is admin-only hard delete with confirmation and cascade cleanup.

## Review Focus

- Datetime-local round-trip: saving a tournament start/end should render the same local time after reload, not shift to UTC/default times.
- Paid registration revisit: a paid/checked_in/winner registration must never see the payment menu again.
- Draw scheduling: with limited tables, no two matches on the same table overlap; round durations and tournament start are respected.
- Hidden tournament leakage: anonymous/non-admin users get 404/filtered results for hidden tournaments across list/detail/bracket/scores/leaderboard.
- Delete cascade: deleting a tournament removes registrations/matches/chats/messages and does not break FK constraints.

---

## File Structure

- Modify: `lib/db/src/schema/tournaments.ts` — add tournament scheduling/visibility/prize fields and registration nickname/photo/category fields.
- Modify: `lib/db/src/schema/index.ts` — export unchanged unless new tables needed.
- Modify: `artifacts/api-server/src/lib/tournament-draw.ts` — add scheduling types/helpers; keep draw generation pure.
- Modify: `artifacts/api-server/src/routes/tournaments.ts` — new fields in serializers/validation, register/pay/draw/hide/delete behavior, public visibility checks.
- Modify: `artifacts/ata-platform/src/pages/tournaments/api.ts` — types, helpers, endpoint args.
- Modify: `artifacts/ata-platform/src/pages/tournaments/admin/form.tsx` — datetime fix, table count, default/per-round durations, prize breakdown editor.
- Modify: `artifacts/ata-platform/src/pages/tournaments/admin/[id].tsx` — pending draw cue, hide/show, delete, approval nickname/photo display.
- Modify: `artifacts/ata-platform/src/pages/tournaments/admin/create.tsx` — uses updated form payload.
- Modify: `artifacts/ata-platform/src/pages/tournaments/[slug].tsx` — category dropdown, nickname, optional photo/selfie upload, Wallet+Pesapal only, paid-state guard.
- Modify: `artifacts/ata-platform/src/pages/tournaments/components.tsx` — display nickname/photo in match/standings cards where appropriate.
- Modify: `artifacts/ata-platform/src/pages/tournaments/index.tsx` — hide hidden tournaments already handled by API; keep admin cues as needed.
- Modify: `artifacts/ata-platform/src/pages/tournaments/my.tsx` and `leaderboard.tsx` if they render names/photos.
- Test/verify: local smoke scripts via `docker exec`/`curl` and `pnpm --filter @workspace/api-server run typecheck`, `pnpm --filter @workspace/ata-platform run typecheck`.

---

### Task 1: Schema and DB Migration

**Files:**
- Modify: `lib/db/src/schema/tournaments.ts`
- Create: `scripts/sql/2026-12-02-tournament-improvements.sql` (manual prod-safe SQL)
- Test: local DB push/smoke

- [ ] **Step 1: Add tournament columns**

Add to `tournamentsTable`:
```ts
tableCount: integer("table_count").notNull().default(1),
defaultMatchMinutes: integer("default_match_minutes").notNull().default(30),
roundDurations: text("round_durations"), // JSON string: [{round:1,label?:string,minutes:30}]
prizeBreakdown: text("prize_breakdown"), // JSON string: [{place:1,label:"1st",amount:100}]
publicVisible: boolean("public_visible").notNull().default(true),
```
Keep `prize` for backward compatibility; UI writes total/primary prize from breakdown.

- [ ] **Step 2: Add registration columns**

Add to `tournamentRegistrationsTable`:
```ts
displayName: text("display_name"),
photoUrl: text("photo_url"),
category: text("category"),
```

- [ ] **Step 3: Generate/apply local schema**

Run:
```bash
$env:DATABASE_URL='postgresql://ata_user:devpass@localhost:55432/ata_db'; pnpm --filter @workspace/db run push-force
```
Expected: schema applies without interactive prompt. If it prompts, use manual SQL in Step 4.

- [ ] **Step 4: Write prod-safe SQL migration**

Create `scripts/sql/2026-12-02-tournament-improvements.sql` with additive statements:
```sql
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS table_count integer NOT NULL DEFAULT 1;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS default_match_minutes integer NOT NULL DEFAULT 30;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS round_durations text;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS prize_breakdown text;
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS public_visible boolean NOT NULL DEFAULT true;
ALTER TABLE tournament_registrations ADD COLUMN IF NOT EXISTS display_name text;
ALTER TABLE tournament_registrations ADD COLUMN IF NOT EXISTS photo_url text;
ALTER TABLE tournament_registrations ADD COLUMN IF NOT EXISTS category text;
```

- [ ] **Step 5: Verify locally**

Run:
```bash
docker exec ata-dev-db psql -U ata_user -d ata_db -c "\d tournaments"
docker exec ata-dev-db psql -U ata_user -d ata_db -c "\d tournament_registrations"
```
Expected: new columns present.

- [ ] **Step 6: Commit**

```bash
git add lib/db/src/schema/tournaments.ts scripts/sql/2026-12-02-tournament-improvements.sql
git commit -m "feat(tournaments): add scheduling visibility and registration fields"
```

### Task 2: API Types, Serializers, and Date Bug Fix

**Files:**
- Modify: `artifacts/api-server/src/routes/tournaments.ts`
- Modify: `artifacts/ata-platform/src/pages/tournaments/api.ts`
- Test: typecheck + curl smoke

- [ ] **Step 1: Extend serializers**

In `toTournament`, include `tableCount`, `defaultMatchMinutes`, `roundDurations`, `prizeBreakdown`, `publicVisible`. Parse JSON text fields safely into arrays/objects; return empty array/null on invalid JSON.
In `toRegistration`, include `displayName`, `photoUrl`, `category`, and make `name` prefer `displayName` over user profile name.

- [ ] **Step 2: Extend shared TS types**

Update `Tournament`/`Registration` interfaces and `tournamentApi` signatures in `api.ts`. Add helpers:
```ts
export function registrationDisplayName(reg?: any): string
export function tournamentVisibleToPublic(t?: any): boolean
```

- [ ] **Step 3: Fix date round-trip**

Root cause check: admin form sends `datetime-local` (`YYYY-MM-DDTHH:mm`) with no timezone; server stores as `new Date(...)`. Ensure server interprets as local/explicit by parsing with `new Date(value)` only when value includes timezone, or by constructing from components. On client, `toDateTimeInput` should format local date from stored ISO.
Concrete fix: in `buildPayload`, send ISO strings via `new Date(form.startDate).toISOString()` and `new Date(form.endDate).toISOString()` when value present; keep `toDateTimeInput` local formatting. Add guard for invalid dates.

- [ ] **Step 4: Verify**

Run:
```bash
pnpm --filter @workspace/api-server run typecheck
pnpm --filter @workspace/ata-platform run typecheck
```
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add artifacts/api-server/src/routes/tournaments.ts artifacts/ata-platform/src/pages/tournaments/api.ts
git commit -m "feat(tournaments): extend serializers and fix datetime round-trip"
```

### Task 3: Tournament Create/Update, Visibility, Delete

**Files:**
- Modify: `artifacts/api-server/src/routes/tournaments.ts`
- Modify: `artifacts/ata-platform/src/pages/tournaments/api.ts`
- Test: curl smoke

- [ ] **Step 1: Accept new tournament fields**

In POST/PATCH handlers, validate/normalize:
```ts
tableCount: clamp int >=1, default 1
defaultMatchMinutes: clamp int >=5, default 30
roundDurations: JSON array of {round:number, minutes:number, label?:string}
prizeBreakdown: JSON array of {place:number,label:string,amount:number}
publicVisible: boolean, default true
```
Keep `prize` as sum of breakdown or first-place/legacy field for compatibility.

- [ ] **Step 2: Hide/show endpoint or patch**

Add admin endpoint `POST /:id/visibility` with `{ publicVisible: boolean }` or support in PATCH. Only admin.

- [ ] **Step 3: Delete endpoint**

Add `DELETE /:id` admin-only. Before delete, load tournament; delete chat messages, chats, matches, registrations; remove local uploaded registration photos (`photoUrl` starting `/uploads/`); then delete tournament. Wrap in transaction where possible.

- [ ] **Step 4: Enforce public visibility**

Update `assertTournamentVisible`/list filters: non-admin/manager cannot see `publicVisible === false` tournaments. Admin/manager can.

- [ ] **Step 5: Verify**

Run local smoke:
```bash
# create draft, hide, ensure public list omits, admin list includes; delete returns 200
```
Expected: hidden tournament not returned by anon list/detail; delete removes rows.

- [ ] **Step 6: Commit**

```bash
git add artifacts/api-server/src/routes/tournaments.ts artifacts/ata-platform/src/pages/tournaments/api.ts
git commit -m "feat(tournaments): add visibility and delete admin controls"
```

### Task 4: Registration Nickname, Category, Photo

**Files:**
- Modify: `artifacts/api-server/src/routes/tournaments.ts`
- Modify: `artifacts/api-server/src/routes/uploads.ts` (if needed for registration photo)
- Modify: `artifacts/ata-platform/src/pages/tournaments/[slug].tsx`
- Modify: `artifacts/ata-platform/src/pages/tournaments/api.ts`
- Test: typecheck + manual smoke

- [ ] **Step 1: Registration API**

Extend `POST /:id/register` body:
```ts
{ acceptTerms: true, displayName: string, category?: string, photoUrl?: string }
```
Validate: `displayName` required, trimmed, 2-60 chars. If tournament has categories, require selected category to be in allowed list. Store `displayName`, `category`, `photoUrl`.

- [ ] **Step 2: Photo upload**

Reuse existing upload endpoint if it supports authenticated image upload; otherwise add `POST /api/uploads/tournament-photo` with multer image validation and return `{ url }`. Frontend should support file picker and `capture="user"` for selfie.

- [ ] **Step 3: Registration UI**

In `[slug].tsx`, replace category text input with dropdown built from `tournament.categories` split/trimmed. Add nickname input and optional photo/selfie upload preview. Disable submit until terms accepted and nickname present.

- [ ] **Step 4: Display nickname/photo**

Update `playerName`/`matchPlayer` and registration rendering to prefer `displayName`. Show photo avatar in approvals, bracket/match cards, leaderboard where available.

- [ ] **Step 5: Verify**

Run typechecks and smoke test register payload with/without photo, invalid category rejected.

- [ ] **Step 6: Commit**

```bash
git add artifacts/api-server/src/routes/tournaments.ts artifacts/api-server/src/routes/uploads.ts artifacts/ata-platform/src/pages/tournaments/[slug].tsx artifacts/ata-platform/src/pages/tournaments/api.ts artifacts/ata-platform/src/pages/tournaments/components.tsx
git commit -m "feat(tournaments): add nickname category and optional registration photo"
```

### Task 5: Payment Simplification

**Files:**
- Modify: `artifacts/api-server/src/routes/tournaments.ts`
- Modify: `artifacts/ata-platform/src/pages/tournaments/[slug].tsx`
- Modify: `artifacts/ata-platform/src/pages/tournaments/api.ts`

- [ ] **Step 1: API accepts only wallet/pesapal**

In pay route, allow only `wallet` and `pesapal`. Remove reference requirement; ignore `reference` field. For pesapal, keep pending-approval behavior unless existing gateway flow is already automated; return clear message.

- [ ] **Step 2: UI shows only two options**

Remove manual/PawaPay/reference input. Show Wallet and Pesapal buttons. After successful paid status (`paid/checked_in/winner`), do not render payment menu. For pending pesapal awaiting approval, show status but no payment form unless status is pending and no successful payment.

- [ ] **Step 3: Verify**

Smoke test: wallet payment succeeds and revisiting detail shows registered state; pesapal submission creates pending/awaiting state; manual/pawapay rejected by API.

- [ ] **Step 4: Commit**

```bash
git add artifacts/api-server/src/routes/tournaments.ts artifacts/ata-platform/src/pages/tournaments/[slug].tsx artifacts/ata-platform/src/pages/tournaments/api.ts
git commit -m "feat(tournaments): limit payments to wallet and pesapal"
```

### Task 6: Draw Scheduling

**Files:**
- Modify: `artifacts/api-server/src/lib/tournament-draw.ts`
- Modify: `artifacts/api-server/src/routes/tournaments.ts`
- Test: local smoke script

- [ ] **Step 1: Add scheduling inputs**

Extend draw/tournament types to include `startDate`, `tableCount`, `defaultMatchMinutes`, `roundDurations`. Add helper:
```ts
export function scheduleMatches(matches: DrawMatch[], opts: ScheduleOptions): Map<string,{scheduledAt:Date;tableNo:string}>
```

- [ ] **Step 2: Implement slot allocator**

Algorithm:
- Normalize rounds in ascending round order, preserving match order within round.
- For each round, get duration from roundDurations[round] or defaultMatchMinutes.
- Maintain next-free time per table.
- For a match, schedule at `max(roundCursor, min(tableNextFree))` on earliest table; set table next free to start+duration.
- Round cursor advances to max end time in round before next round starts (simple, predictable).

- [ ] **Step 3: Apply schedule on draw insert**

In draw route, after matches generated and before/after insert, compute schedule and set `scheduledAt` and `tableNo` on inserted rows. Include table/time in system chat messages instead of TBD.

- [ ] **Step 4: Verify**

Create tournament with 2 tables and known durations, draw, query matches ordered by scheduledAt/tableNo; assert no table overlap and times progress.

- [ ] **Step 5: Commit**

```bash
git add artifacts/api-server/src/lib/tournament-draw.ts artifacts/api-server/src/routes/tournaments.ts
git commit -m "feat(tournaments): schedule draw matches across tables"
```

### Task 7: Admin UI - Form, Pending Draw, Hide/Delete

**Files:**
- Modify: `artifacts/ata-platform/src/pages/tournaments/admin/form.tsx`
- Modify: `artifacts/ata-platform/src/pages/tournaments/admin/[id].tsx`
- Modify: `artifacts/ata-platform/src/pages/tournaments/admin/create.tsx`
- Modify: `artifacts/ata-platform/src/pages/tournaments/api.ts`

- [ ] **Step 1: Form fields**

Add table count, default match minutes, per-round duration editor, prize breakdown editor (1st-16th rows with add/remove/reset defaults). Keep categories as comma-separated source text but present helper note; registration page will parse into dropdown.

- [ ] **Step 2: Pending draw cue**

In Tournament Centre, compute pending draw: status open/closed and has registrations/paid players but match count is zero or draw not run. Add filter/badge/section.

- [ ] **Step 3: Hide/show and delete**

In admin detail, add visibility toggle for completed tournaments calling visibility endpoint/patch. Add delete button with confirmation dialog; on success navigate back to centre.

- [ ] **Step 4: Approvals display nickname/photo**

Pending payments and registrations tables show nickname prominently, account email secondary, photo thumbnail if present.

- [ ] **Step 5: Verify**

Typecheck and manual local UI check at `/tournaments/admin`, `/tournaments/admin/create`, `/tournaments/admin/:id`.

- [ ] **Step 6: Commit**

```bash
git add artifacts/ata-platform/src/pages/tournaments/admin/form.tsx artifacts/ata-platform/src/pages/tournaments/admin/[id].tsx artifacts/ata-platform/src/pages/tournaments/admin/create.tsx artifacts/ata-platform/src/pages/tournaments/api.ts
git commit -m "feat(tournaments): update admin setup draw visibility and delete controls"
```

### Task 8: Public/Player UI Updates

**Files:**
- Modify: `artifacts/ata-platform/src/pages/tournaments/[slug].tsx`
- Modify: `artifacts/ata-platform/src/pages/tournaments/components.tsx`
- Modify: `artifacts/ata-platform/src/pages/tournaments/my.tsx`
- Modify: `artifacts/ata-platform/src/pages/tournaments/leaderboard.tsx`

- [ ] **Step 1: Category dropdown and nickname/photo on registration**

Use tournament categories as select options. Add nickname and optional photo/selfie input. Keep terms acceptance.

- [ ] **Step 2: Paid-state and payment UI**

Hide payment section when registration is paid/checked_in/winner. For pending pesapal, show waiting state; do not show stale payment form as primary action.

- [ ] **Step 3: Display nickname/photo in tournament contexts**

Bracket, match cards, standings, approvals, my tournament use `displayName` and show photo where available. Fallback to participant ID/player label.

- [ ] **Step 4: Prize breakdown display**

Render prize breakdown table/list on detail page; keep legacy prize string fallback.

- [ ] **Step 5: Verify**

Typecheck and smoke test pages in browser/local dev.

- [ ] **Step 6: Commit**

```bash
git add artifacts/ata-platform/src/pages/tournaments/[slug].tsx artifacts/ata-platform/src/pages/tournaments/components.tsx artifacts/ata-platform/src/pages/tournaments/my.tsx artifacts/ata-platform/src/pages/tournaments/leaderboard.tsx
git commit -m "feat(tournaments): update player registration and tournament display"
```

### Task 9: Final Verification

**Files:**
- Modify: none (unless fixes required)
- Test: typechecks, smoke tests

- [ ] **Step 1: Run typechecks**

```bash
pnpm --filter @workspace/api-server run typecheck
pnpm --filter @workspace/ata-platform run typecheck
```
Expected: PASS.

- [ ] **Step 2: Run local smoke checks**

Verify with local dev services:
- create tournament with table count/default/round durations/prize breakdown/categories;
- register with nickname/category/photo;
- pay with wallet and confirm payment menu hidden on revisit;
- run draw and confirm scheduledAt/tableNo assigned without same-table overlap;
- hide completed tournament and confirm anon 404/list omission;
- delete tournament and confirm cascade.

- [ ] **Step 3: Commit final fixes**

```bash
git add -A
git commit -m "test(tournaments): verify tournament improvements"
```

If there are no changes, skip commit.

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-12-02-tournament-improvements.md`. Please review the plan. Does it capture what you want?

When you confirm, I’ll implement it in this session (native execution, no subagents) because the tasks are tightly coupled across schema/API/UI and local verification. Reply with any corrections, or tell me to proceed.