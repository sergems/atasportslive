# USD → UGX Price Estimates Design

## Intent

Visitors see prices in USD across the website and need a quick, small UGX estimate so they know roughly how much they are paying in shillings.

## Scope

User-facing pricing and payment inputs on the web platform (`artifacts/ata-platform`). Admin tables, wallet balances, transaction histories, and mobile app are out of scope.

## Decision (approved by user in chat)

- Show a small secondary estimate (e.g. `≈ UGX 6,290`) next to/under USD prices on user-facing surfaces.
- Use the existing admin-configured exchange rate `pawapay_exchange_rate` (currently 3,700 UGX per USD), exposed via the public settings endpoint; fall back to 3,700 if missing or invalid.
- Apply to:
  - Subscription plans and the live-stream paywall (signed-out "from" price and selected plan price).
  - Stream access prices: home upcoming cards, streams list, stream detail page, upcoming events, fixtures.
  - Tournament entry fees and prize breakdown amounts.
  - Prediction stake input (game page and live channel quick-predict panel).
  - Wallet deposit and withdrawal amount inputs.
- Leave admin screens, balances, and transaction lists unchanged.

## UI Details

- Shared `UgxApprox` component using a shared `useUsdUgxRate()` hook (TanStack Query key `['settings', 'public']`).
- Format: `≈ UGX 6,290` in `text-[10px]` muted slate, monospace optional. Hide when USD amount is missing or ≤ 0.
- Round to whole shillings with thousands separators. Title tooltip shows the rate used.
- Public settings endpoint whitelists `pawapay_exchange_rate`; update the admin Settings helper text to mention it also drives site-wide UGX estimates.

## Risks

- Multiple components mounting on one page each call the hook, but TanStack Query deduplicates the request under one cache key.
- Very tight UI areas (stream card badges, plan buttons) need compact inline variants to avoid layout overflow.
- Estimates are labelled approximate; actual card/mobile-money charges may differ.
