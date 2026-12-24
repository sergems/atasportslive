# PawaPay Hosted Checkouts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a full PawaPay hosted Checkout deposit flow (initiate, redirect, callback, return polling, reconciliation) and replace unsafe callback auth/settlement across PawaPay callbacks.

**Architecture:** Extend `lib/pawapay.ts` with checkout API calls and environment-aware helpers. Add `lib/pawapayCallbacks.ts` for RFC-9421 callback signature verification with cached public keys, and `lib/pawapaySettlement.ts` for idempotent atomic deposit/payout settlement reused by callbacks, status polling, and a reconciliation cron. Wallet routes expose checkout initiate/status/callback and web wallet UI redirects to PawaPay's hosted page.

**Tech Stack:** Express 5, Drizzle ORM/PostgreSQL, Node `crypto` + `fetch`, React/Vite + TanStack Query, TypeScript.

**Spec:** Approved design in conversation (PawaPay Checkouts v2 + signatures docs, 2026-12-24).

## Global Constraints

- Callback URLs are dashboard-configured only; never send `callbackUrl` in PawaPay API request bodies.
- Callback URLs: `https://atasportslive.com/api/wallet/pawapay/callback/{deposit,payout,refund,checkout}`.
- PawaPay callback signatures: `sig-pp`, `ecdsa-p256-sha256`, `Content-Digest` `sha-512`, DER signatures; public keys from `/v2/public-key/http` on the configured environment; reject invalid signatures, accept unsigned callbacks only if authoritative status check confirms.
- Always confirm financial status with PawaPay (`GET /v2/checkouts|deposits|payouts/{id}`) before crediting/refunding.
- Settlement must be atomic and idempotent (`UPDATE ... WHERE transaction_id = ? AND status = 'pending' RETURNING` inside DB transaction).
- No DB migration; use existing `transactions` columns/settings.
- Do not touch `apps/mobile/app.json` or `artifacts/api-server/uploads/thumb-*`.

---

### Task 1: PawaPay library — checkouts, helpers, signature verifier

**Files:**
- Modify: `artifacts/api-server/src/lib/pawapay.ts`
- Create: `artifacts/api-server/src/lib/pawapayCallbacks.ts`
- Create: `artifacts/api-server/src/lib/pawapayCheckout.test.ts`

**Interfaces:**
- `pawapay.ts` exports:
  - `baseUrl(env: PawapayEnvironment): string` (export existing helper)
  - `getPawapayCallbackUrl(path: string): string` — `APP_BASE_URL || production default || localhost:5000` joined with `/api/wallet/pawapay/callback/${path}`
  - `countryForCurrency(currency: string): string` — `UGX→UGA`, `KES→KEN`, `TZS→TZA`, `ZMW→ZMB`, `GHS→GHA`, `RWF→RWA`, `XOF→SEN`, fallback `UGA`
  - `toLocalAmount(amountUsd: number, config: PawapayConfig): string`
  - `initiateCheckout(config, input: { checkoutId; amountUsd; returnUrl; clientReferenceId? }): Promise<CheckoutInitResponse>` where response has `checkoutId`, `status: "ACCEPTED"|"REJECTED"|"DUPLICATE_IGNORED"`, `redirectUrl?`, `checkoutCode?`, `failureReason?`. Throws on non-2xx/REJECTED.
  - `getCheckoutStatus(config, checkoutId): Promise<CheckoutData | null>` — `{ status: "FOUND"|"NOT_FOUND", data? }` → returns `data ?? null`; `CheckoutData` has `checkoutId`, `status: "WAITING_PAYMENT"|"PROCESSING"|"COMPLETED"|"FAILED"|"EXPIRED"|"CANCELLED"`, `deposit?`/`depositsHistory?` entries with `amount`, `currency`, `status`, `depositId`.
  - Fix callback status types on deposit/payout: include `ACCEPTED`, `PROCESSING`, `COMPLETED`, `FAILED`, `IN_RECONCILIATION`, `CANCELLED`, `ENQUEUED`.
  - `getPawapayPublicKeys(env): Promise<Map<string,string>>` (or in callbacks module) fetch `${baseUrl(env)}/v2/public-key/http`; validate array/non-empty.
- `pawapayCallbacks.ts` exports:
  - `verifyPawapayCallbackSignature(args: { method: string; url: string; headers: Record<string,string|string[]|undefined>; rawBody: Buffer; publicKeys: Map<string,string>; now?: number }): boolean`
  - `verifyPawapayCallbackRequest(req, callbackPath, env): Promise<boolean>` — returns `true` if no signature headers are present (unsigned callback; caller must confirm status via API); `false` if signature headers present and invalid; fetches/caches keys by env with 24h TTL and 5-min retry throttle.
  - Handle multi-signature header lists, comma-separated labels, case-insensitive headers; require `alg="ecdsa-p256-sha256"`, non-expired `expires`, components include `@method`,`@authority`,`@path`,`content-digest` (+`@query` when URL has query); verify SHA-512 body digest; `crypto.verify("sha256", ...)`.
- Test: verify docs signed callback sample (`https://example.com/callback`, body from PawaPay signatures doc, documented key, skip expiry by passing `now` before expires or test with generated EC P-256 key + signed headers for expiry/modified body/tampered digest). Keep test deterministic using generated key pair so no clock issue; plus one test for docs sample with fixed `now`.

**Steps:**
- [ ] Write failing tests for signature verification (valid signature, tampered body rejected, missing required component rejected, expired rejected, wrong alg rejected, unsigned headers detection).
- [ ] Implement `pawapayCallbacks.ts`, checkout APIs/helpers in `pawapay.ts`.
- [ ] Run `pnpm --filter @workspace/api-server exec tsx --test src/lib/pawapayCheckout.test.ts` (or `npx tsx --test` fallback); confirm pass.
- [ ] Run api-server typecheck.

### Task 2: Raw body capture

**Files:** Modify `artifacts/api-server/src/app.ts`

**Steps:**
- [ ] Change `app.use(express.json())` to capture raw body: `express.json({ verify: (req, _res, buf) => { (req as any).rawBody = buf; } })`.
- [ ] Typecheck later.

### Task 3: Shared settlement + callback handlers

**Files:**
- Create: `artifacts/api-server/src/lib/pawapaySettlement.ts`
- Modify: `artifacts/api-server/src/routes/wallet.ts`

**Interfaces (`pawapaySettlement.ts`):**
- `settlePawapayDeposit(transactionId: string, options: { localAmount?: string; currency?: string; gatewayLabel?: string }): Promise<"completed"|"failed"|"ignored">` — load tx by `transactionId` and `paymentMethod='pawapay'`/type deposit; if not pending → ignored; if localAmount/currency provided and mismatch stored metadata/config → log/ignore or fail (do not credit). In `db.transaction`: conditional `UPDATE transactions SET status='completed' WHERE transaction_id=? AND status='pending' RETURNING *`; if row, credit wallet balance/available/withdrawable. After commit: notify + match auto promo (`findMatchingAutoPromo`, acceptance check, `creditBonus`) same as existing Pesapal/PawaPay logic. Also `failPawapayTransaction(transactionId, expectedStatuses)` atomic conditional update to failed.
- `settlePawapayCheckout(checkout: CheckoutData): Promise<void>` — apply checkout final status (`COMPLETED`→settle deposit with expected local amount/currency from latest completed deposit or metadata; `FAILED|EXPIRED|CANCELLED`→fail tx; `WAITING_PAYMENT|PROCESSING`→no-op).
- `settlePawapayPayout(payoutId, status)` — atomic approved/pending→completed deduct balance/pending, or →rejected refund withdrawable/available and subtract pending; notifications.
- `reconcilePawapayCheckoutTransactions(): Promise<number>` — query pending pawapay deposit tx with metadata flow `checkout` older than 2 min (limit 50), call `getCheckoutStatus`, settle.
- `getPawapayCheckoutDataForTransaction(tx): Promise<CheckoutData|null>` etc as needed.

**Wallet route callbacks (replace lines 33-48 and 691-802):**
- Remove `verifyPawapayCallback` shared-secret helper and `pawapay_callback_token` usage.
- Callback handlers (`deposit`, `payout`, `refund`, `checkout`):
  1. Verify signature headers via `verifyPawapayCallbackRequest` against exact callback URL path; if invalid respond 401.
  2. Parse body.
  3. For deposit/payout/checkout: confirm authoritative status via PawaPay API (if config available) and settle via shared settlement; respond 200 after success, 500 on thrown error so PawaPay retries; ignore unknown tx with 200.
  4. Refund callback: log verified callback and return 200 (no broken currency deduction; no refund initiation exists).

**Steps:**
- [ ] Implement settlement module and update callback routes.
- [ ] Typecheck.

### Task 4: Checkout routes in wallet.ts

**Files:** Modify `artifacts/api-server/src/routes/wallet.ts`

**Interfaces:**
- `POST /pawapay/checkout` (auth): body `{ amount }` USD; validate finite ≥1; gateway enabled & configured; insert pending tx `{ transactionId: checkoutId = uuidv4(), userId, type:"deposit", amount: amount.toFixed(2), status:"pending", paymentMethod:"pawapay", description: `PawaPay Checkout (${config.currency} ${localAmount})`, metadata: JSON.stringify({ flow:"checkout", checkoutId, provider:"pawapay_checkout", currency: config.currency, localAmount, exchangeRate: config.exchangeRate, country }) }`; `returnUrl = `${getPawapayCallbackUrl? no, app base}/wallet?payment=pending&gateway=pawapay&ref=${checkoutId}`` (create `getAppBaseUrl` helper); call `initiateCheckout`; update tx `reference = checkoutCode`, metadata with checkoutCode/redirect? (avoid storing redirect if unnecessary; store checkoutCode); respond 201 `{ checkoutId, status, redirectUrl, checkoutCode }`; on error mark tx failed & 502. On REJECTED throw from lib handles.
- `GET /pawapay/checkout/status?ref=` (auth): find tx by transactionId+user+paymentMethod pawapay; if pending and config exists call `getCheckoutStatus`; if data settle via `settlePawapayCheckout`; re-read tx status; respond `{ status, amount, checkoutCode: tx.reference }`.
- `POST /pawapay/callback/checkout`: per Task 3; parse `checkoutId`; require status; if config, fetch authoritative checkout by checkoutId (for status verification); if FOUND settle; if NOT_FOUND ignore; else use body only if status final? Design: always confirm via API when config available; if no config respond 500? Better 503/500 to retry. Respond 200 on processed/ignored.
- Keep existing direct `/pawapay/deposit` route and status for backwards compatibility, remove dead `callbackUrl` field from `InitiateDepositInput`/call.

**Steps:**
- [ ] Implement routes.
- [ ] Typecheck.

### Task 5: Reconciliation cron

**Files:**
- Create: `artifacts/api-server/src/lib/pawapayReconciliationCron.ts`
- Modify: `artifacts/api-server/src/index.ts`

**Steps:**
- [ ] Implement `startPawapayReconciliationCron()` with `setInterval` every 2 minutes (skip if already running; `.unref()` optional) calling `reconcilePawapayCheckoutTransactions()`, logging errors; run shortly after startup (e.g. initial timeout 30s).
- [ ] Start it in `httpServer.listen` callback alongside other crons.
- [ ] Typecheck.

### Task 6: Wallet UI hosted checkout

**Files:** Modify `artifacts/ata-platform/src/pages/wallet.tsx`

**Steps:**
- [ ] Replace `initiatePawapayDeposit`/`checkPawapayDepositStatus` deps with:
  - `initiatePawapayCheckout(amount): Promise<{ checkoutId; redirectUrl; checkoutCode; status }>` POST `/api/wallet/pawapay/checkout`
  - `checkPawapayCheckoutStatus(ref): Promise<{ status; amount; checkoutCode? }>` GET `/api/wallet/pawapay/checkout/status?ref=`
- [ ] Query params: read `gateway` param (`new URLSearchParams(search).get('gateway')`). Pesapal polling enabled only when `paymentStatus==='pending' && !!paymentRef && gateway !== 'pawapay'`. Add PawaPay status query enabled when `paymentStatus==='pending' && gateway==='pawapay' && !!paymentRef`, refetch every 3000ms while pending; on completed toast success + invalidate + apply pending promo from sessionStorage; on failed toast error and invalidate.
- [ ] Remove `pawapayDepositId`, `pawapayPhone`, `pawapayProvider` deposit state/poll/mutation; keep withdrawal state/provider list. `pawapayCheckoutMutation` stores pending promo in sessionStorage then `window.location.href = redirectUrl`; error toast.
- [ ] PawaPay deposit tab UI: when enabled+configured show green info banner (hosted page), promo code field, USD amount + UgxApprox, button "Continue to PawaPay" (disabled if amount < 1 or pending), note redirect to PawaPay secure page. Remove network/phone fields and "Check your phone" branch.
- [ ] Handle return banner/message for PawaPay pending status (`payment=pending&gateway=pawapay`): show a small "Confirming your PawaPay payment…" card until status final or failed. Ensure existing Pesapal `payment=success` effect still works.
- [ ] Maybe keep `Gateway status` etc.

**Steps:**
- [ ] Edit UI + logic; run `pnpm --filter @workspace/ata-platform typecheck` and build.

### Task 7: Docs + settings help text

**Files:**
- Modify: `artifacts/ata-platform/src/pages/admin/settings.tsx` (PawaPay help text: callback URLs list, signed callbacks/public keys, remove callback token mention if any)
- Modify: `BT_DEPLOY_GUIDE.md`, `UPDATE.md` (replace `pawapay_callback_token` guidance with dashboard callback URLs + signature verification notes)

**Steps:**
- [ ] Update text to list 4 callback URLs and PawaPay Dashboard requirement (HTTPS public URL, sandbox/production separate, signed callbacks recommended; app verifies `sig-pp` and confirms status). Remove shared-token instructions.

### Task 8: Verification + commit

**Steps:**
- [ ] Run signature tests (`tsx --test`).
- [ ] Run API typecheck (`pnpm --filter @workspace/api-server typecheck`).
- [ ] Run web typecheck + build (`pnpm --filter @workspace/ata-platform typecheck && pnpm --filter @workspace/ata-platform build`).
- [ ] Review diff; ensure unrelated files not staged; commit only PawaPay files + plan doc (or leave plan untracked? include docs plan file as part of change).
