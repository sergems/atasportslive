# Tournament Management System — local build contract

Everything is built locally first. **Do not deploy to the live server.** No live DB writes, no EAS submit.

## Data model (Drizzle, new file `lib/db/src/schema/tournaments.ts`, export from `index.ts`)

- `tournaments`: `id`, `slug` (unique), `name`, `sport`, `format` (`single|double|double_to_single|round_robin|group_knockout`), `entryFee` numeric, `maxPlayers` int, `startDate`, `endDate`, `venue`, `categories` text, `description`, `terms`, `prize`, `raceTo` int, `seedBy` (`random|ranking`), `status` (`draft|open|closed|in_progress|completed`), `createdAt`, `updatedAt`.
- `tournament_registrations`: `id`, `tournamentId`, `userId`, `participantId` text unique nullable (generated on PAID), `status` (`pending|paid|checked_in|eliminated|winner|disqualified`), `paymentMethod` (`wallet|manual|pawapay|pesapal`), `paymentReference`, `amount` numeric, `acceptedTerms` bool, `seed` int, `groupLabel`, `createdAt`, `updatedAt`.
- `tournament_matches`: `id`, `tournamentId`, `round` int, `roundLabel` text, `bracket` (`winners|losers|group|final`), `matchNumber` int, `playerAId` int (reg id), `playerBId` int nullable (null = bye), `winnerId` int nullable, `status` (`pending|live|completed|walkover`), `scoreA`, `scoreB`, `raceTo`, `tableNo`, `umpireId` int nullable (users id), `scheduledAt`, `nextMatchId` int nullable (self reference), `nextSlot` (`a|b`), `groupLabel`, `createdAt`, `updatedAt`.
- `tournament_chats`: `id`, `tournamentId`, `matchId` int nullable, `groupLabel` text nullable, `name` text, `createdAt`.
- `tournament_chat_messages`: `id`, `chatId`, `userId` nullable (null = system), `message`, `createdAt`.

## API (mount at `/api/tournaments`, file `artifacts/api-server/src/routes/tournaments.ts`)

Use existing `authMiddleware`, `requireRole`, `db`, `sql`, `notify()` from `../lib/notify`.

Public:
- `GET /` → `{ tournaments: [...] }`
- `GET /:slug` → `{ tournament, registration?: ..., stats: { players, matches, live } }`
- `GET /:id/bracket` → `{ rounds: [{ round, label, bracket, matches: [...] }] }`
- `GET /:id/scores` → `{ matches: [...] }` (live + recent completed)
- `GET /:id/leaderboard` → `{ standings: [{ registrationId, participantId, name, wins, losses, framesFor, framesAgainst, points, status }] }`

Authenticated:
- `GET /my` → `{ registrations: [...] }`
- `GET /:id/my` → `{ registration, nextMatch, chat, results, prize }`
- `POST /:id/register` body `{ acceptTerms: true, category? }` → creates PENDING registration with user data auto-populated; duplicate check (tournament + user).
- `POST /:id/pay` body `{ method, reference? }` → wallet: deduct wallet via same SQL pattern as deposits and create transaction; manual: stays PENDING until approval; gateway: mark pending with reference. On paid: generate `participantId` `ATA-<year>-<0001...>` unique per tournament, set status `paid`, send registration + payment notifications.
- `GET /:id/chat/:chatId` and `POST /:id/chat/:chatId/message` body `{ message }`.

Admin (`requireRole("admin")`) — plus manager where noted:
- `POST /`, `PATCH /:id`, `POST /:id/status` `{ status }`
- `POST /:id/draw` body `{ force?: boolean }` → draw engine; if matches exist and `force` is not true, return 409. Creates matches + chats, sets tournament `in_progress`, notifies all paid players.
- `GET /:id/admin` → `{ registrations, matches, chats, pendingPayments }`
- `POST /:id/approve/:regId` → approve manual payment (paid + participant ID)
- `POST /:id/matches/:matchId/assign` `{ tableNo?, umpireId?, scheduledAt? }`
- `POST /:id/matches/:matchId/score` `{ scoreA, scoreB }` (admin or manager assigned to that match) → sets status `live`, saves score, notifies both players.
- `POST /:id/matches/:matchId/confirm` → confirm winner: match `completed`, winner saved, bracket advanced, chats updated, leaderboard updated, notifications (win/loss/next match).
- `POST /:id/matches/:matchId/walkover` `{ winnerRegistrationId }` → no-show/walkover, same advance logic.
- `POST /:id/players/:regId/disqualify`
- `POST /:id/broadcast` `{ message }` → post system message to all chats + notify all players.
- Manager may `GET /:id/admin` but only sees matches assigned to them; may only score/confirm/walkover those matches.

## Draw engine (`artifacts/api-server/src/lib/tournament-draw.ts`)

Implement `runDraw(tournament, registrations, options)` returning match descriptors to insert.

- `single`: knockout, random or seeded by `seed`, byes to top seeds when count is not a power of two; `32→16→…→final`.
- `double`: winners + losers brackets; first loss moves to losers, second eliminates; final winners vs losers.
- `double_to_single`: double until quarter-final/semi-final, then single.
- `round_robin`: every pair once; points win=2 loss=0; tie-break frame difference → head-to-head → play-off flag.
- `group_knockout`: groups of 4 (or nearest), round robin per group, top 2 qualify, then single elimination.
- Avoid same opponent twice in first round where possible.
- Winner advancement: set `nextMatchId` + `nextSlot`; BYE winners auto-advanced.
- Once drawn, only admin can change via `force`.

## Chat rules

- One chat per match: `Match {matchNumber} - {nameA} vs {nameB} - {roundLabel}`. Group chats for round robin/group stage: `Group A - {tournamentName}`.
- Seed system messages with match time, table, format, race-to, participant IDs.
- On winner confirm: system message in old chat "You have been eliminated" for loser; system message in next chat "Congratulations, you are drawn to {roundLabel} - Match {n}".
- Admin broadcast posts to all chats.

## Notifications

Use `notify(userId, type, title, body, url)` for: registration successful, payment successful, draw published, drawn to next match, score updated, won/lost, tournament completed. A "match starting in 30 mins" cron can be added if time permits; otherwise note it as pending.

## Website (artifacts/ata-platform/src)

Pages under `pages/tournaments/`: `index.tsx` (list), `[slug].tsx` (detail + terms + register + pay), `my.tsx`, `live.tsx`, `leaderboard.tsx`, `admin/[id].tsx` (control centre: create/edit, open/close, draw, approvals, assign, score, confirm, broadcast, standings). Add a `Tournament` link to public nav and footer, and routes in `App.tsx`. Use plain `fetch` with `authHeaders()` where needed; follow existing page/component styling.

## Out of scope for local build

No live deployment, no EAS build, no mobile app screens. Mobile can be added after local approval.
