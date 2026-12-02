# Tournament Improvements Design

## Intent

Improve the existing tournament system based on admin/player feedback: fix date/time round-trip, simplify registration/payment, capture tournament-specific player identity, schedule matches across venue tables, support prize breakdowns, and add completed-tournament visibility/delete controls.

## Scope

Covers tournament DB schema, API routes, draw/scheduling engine, admin tournament pages, and public/player tournament pages in the existing web platform. Mobile app changes are out of scope except API compatibility where easy.

## Decisions (approved by user in chat)

- **Scheduling:** Admin enters venue/table/round/duration setup. Add `tableCount` and per-round duration config. Draw assigns table and time from tournament start to end, filling available tables slot-by-slot in round/playable order without double-booking a table.
- **Registration identity:** Category is selected from tournament-set categories (dropdown). Player enters a tournament nickname; nickname is used only in tournament/admin approvals, bracket, match card, and leaderboard. Uploaded photo/selfie is optional and used in the same tournament contexts.
- **Payment:** Only Wallet and Pesapal. No payment reference. Once paid successfully, payment menu is hidden for that player on revisit; only unpaid players see it.
- **Visibility/delete:** Completed tournaments get admin visibility toggle: visible to everyone or hidden from everyone except admins. Admin can delete tournaments (hard delete with related registrations/matches/chats/photos).
- **Pending draws:** Tournament Centre shows a “Pending draw” cue/filter for tournaments ready to draw (open/closed, has paid registrations, no matches).

## Data Model Changes

### `tournaments`
- `table_count integer` nullable/default 1.
- `round_durations jsonb/text` (JSON map/array) for per-round minutes; fallback default duration.
- `default_match_minutes integer` default 30.
- `prize_breakdown jsonb/text` array of `{ place: number, label: string, amount: number|string }` for 1..16.
- `public_visible boolean` default true (or `hidden` flag) - hidden means non-admin cannot see in public list/detail/bracket/scores/leaderboard; admin can still see/manage.

### `tournament_registrations`
- `display_name text` (tournament nickname).
- `photo_url text` nullable.
- `category text` nullable (selected from tournament categories).

No payment reference field removal in DB immediately required for compatibility; API/UI will stop using it.

## API/Behavior Changes

- **Create/update tournament:** accept `tableCount`, `defaultMatchMinutes`, `roundDurations`, `prizeBreakdown`, `publicVisible/hidden`. Prize breakdown replaces single prize in UI; keep `prize` as total/legacy if needed.
- **Register:** accept `displayName`, `category`, `photoUrl`, `acceptTerms`. Validate category against tournament categories when categories configured.
- **Pay:** accept only `wallet` or `pesapal`; ignore/remove reference. Wallet pays immediately as before. Pesapal remains pending-approval/external flow as currently supported, but no reference input.
- **Draw:** after generating matches, run scheduler: assign `scheduledAt` and `tableNo` using tournament start, tableCount, and round durations. Scheduling walks round-by-round, then match order; each slot takes next free table at earliest time >= round start/previous constraints.
- **Public visibility:** list/detail/bracket/scores/leaderboard/my/public endpoints hide tournaments where hidden from non-admins (404/filtered). Admin endpoints still return them.
- **Delete:** admin-only hard delete endpoint; cascade delete chats/messages/matches/registrations and remove uploaded registration photos from local uploads when local paths.

## UI Changes

### Admin Tournament Form
- Fix datetime-local round-trip bug.
- Add number of tables, default match minutes, per-round duration editor.
- Replace prize text with breakdown editor rows for places 1..16 (editable amount, auto label).
- Categories remain editable as source list; registration uses them as dropdown.

### Admin Tournament Centre
- Add Pending Draw filter/cue.
- Add Hide/Show toggle for completed tournaments.
- Add Delete tournament action with confirmation.

### Registration
- Category dropdown from tournament categories.
- Nickname input.
- Optional photo upload/selfie capture.
- Show paid state clearly; hide payment menu after successful payment.

### Approvals/Bracket/Match/Leaderboard
- Display registration nickname and photo where appropriate; fallback to participant/account name.

## Date Bug

Root cause to confirm during implementation: datetime-local value is sent without timezone and parsed/stored inconsistently; reading back via UTC conversion shifts display. Fix by normalizing to explicit ISO with timezone on save and rendering in local time consistently for datetime-local inputs.

## Risks

- Scheduling is the highest-risk change; keep it deterministic and covered by tests.
- Hard delete must cascade safely and not leave orphan files/rows.
- Hidden tournaments must be filtered consistently across all public endpoints.

## Out of Scope

- Full Pesapal gateway automation changes beyond existing flow.
- Mobile tournament UI.
- Complex rescheduling UI after manual match edits (initial scheduler runs on draw; admin can still manually assign match).