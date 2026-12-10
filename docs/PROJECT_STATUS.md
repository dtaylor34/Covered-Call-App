# RivetTrade — Project Status

> **Resume point.** Point me here ("read docs/PROJECT_STATUS.md and continue") to pick up.
> This is the living status doc — update it as items close or new ones appear.
> Source of truth is always the git log + the code; if this doc disagrees with the repo, trust the repo.

_Last updated: 2026-12-04 · Live: **v2.6.9** · Branch: `api-integration` (pushed to origin; tags through v2.6.9) · also: `feature/smart-money` (Smart Money backend live, frontend localhost-only)_
_Live app: https://covered-calls-prod.web.app · Brand: **RivetTrade** · Firebase project: `covered-calls-prod`_

---

## 🟢 Current state
- **App is live and healthy** at v2.6.9. Everything builds (`npm run build`), tests pass (`npm test` → 73 tests), Schwab is connected.
- **Rebrand to RivetTrade** shipped (title, header, manifest, auth screen, tagline, "Craftsman Approach" positioning). The URL is unchanged (still covered-calls-prod.web.app) — see open item on the domain.
- **Options Working tab** fully revamped: intent-based grouping (combine/ungroup), per-position free-roll "Sell N now" scale-out, sell-to-gain ladder + chart target lines, Call/Put/Total value strip, after-hours "as of close" badge, **Fees column** (round-trip, itemized tooltip), live stock + call prices, portal tooltips, bulk delete, Material chevrons, Roboto font.
- **Covered Calls**: share-allocation pairing fix (each short call gets its own 100-share lot); Best Return Hint / Auto-Optimize no longer recommend ITM strikes; per-row live stock price + call mark.
- **Realized P&L reconcile** (Trade History): pulls Schwab **transactions** (`schwabGetTransactions`, 1-yr, net of real fees), closed-positions-only, option vs. called-away-stock broken out, **per-account picker**, **persists + auto-refreshes**, Monthly P&L reflects it. Current realized for the covered-call account = **$4,761.91** (option premium).

---

## 🧠 Smart Money (new product — branch `feature/smart-money`)
Third top-level product (**Covered Calls · Options · Smart Money**) tracking institutional flow: SEC **13F** quarter-over-quarter fund moves, **13D/13G + Form 4** actor filings (with subject tickers), a fund × sector **rotation heatmap**, and daily **unusual options activity** from Schwab. Four sub-tabs: Fund moves · Rotation heatmap · Today's flow · My positions.

- **Backend: LIVE on `covered-calls-prod`.** Firestore read rules + the `holdings` composite index deployed; three scheduled functions deployed: `edgarDaily` (weeknights 6:15pm PT, 1GiB/300s), `edgarQuarterly` (quarterly rotation rollup), `flowIntraday` (every 30 min in market hours; binds `SCHWAB_ENC_KEY` for the token). Collections: `fundEvents`, `rotation/{period}`, `flow/{day}/tickers/*`; `smartMoney/**` is server-internal (config, filing ledger, gzipped 13F holdings). `smartMoney/config` seeded: ownerUid + 5 funds + scan tickers.
- **Frontend: branch + localhost ONLY** (not deployed to hosting). Lazy-loaded `src/features/smart-money/SmartMoney.{jsx,css}`; 3rd `appMode: "smartMoney"` + render branch in `src/views/Dashboard.jsx`.
- **Data seeded** via one-time token-guarded admin functions (all since removed): **384 historical 13F move events** (last 4 quarters × 5 funds, top ~25/qtr, CUSIP→ticker via OpenFIGI) + **rotation heatmap** (6 quarters) + **actor-only 13D/G + Form 4** events with tickers. Today's flow fills on the next market session.
- Funds watched: Berkshire, Pershing Square, Citadel, Tiger Global, Appaloosa (CIKs verified on EDGAR). Code: `functions/smartMoney/{index,edgar,schwabFlow,sectors,holdingsStore}.js`.

Smart Money open items:
- **Deploy frontend to hosting + merge `feature/smart-money`** when ready (currently localhost-only by choice).
- **OpenFIGI key** (optional, free at openfigi.com): speeds/completes CUSIP→ticker. Read from `process.env.OPENFIGI_KEY` (unset → slower, rate-limited).
- **13D/G + Form 4 subject parser**: `resolveFiling` (edgar.js) keeps actor-only filings + resolves subject ticker. ✓ done.
- **Citadel 13F > 1 MiB/doc**: fixed via gzip in `holdingsStore.js` (backward-compatible reads). ✓ done.
- Backfill is historical-only; ongoing moves land via the scheduled jobs. 13F data lags ≤45 days (labels are retrospective).

## 🧵 Work in flight (resume here — as of 2026-12-10)
Open threads mid-conversation; uncommitted edits are on disk (`git status`), not pushed/deployed.

1. **Strike-range presets on the Covered Calls dashboard** (partially built, NOT deployed).
   - Goal: replace the fixed 95–120% / top-20 limit with selectable bands: **±5% · ±10% · ±15% · ±20% · ±30% · All**.
   - **Done (uncommitted):** `functions/engine/scoring.js` — `limit` is now a config field (was hard `slice(0,20)`). `functions/index.js` — `getCoveredCalls` accepts `request.data.range`, maps via `STRIKE_RANGES`, keys cache by range, passes config to `scoreCoveredCalls`.
   - **TODO:** (a) `src/components/CoveredCallsDashboard.jsx` — replace the strike slider (~lines 436–488) with a 6-button segmented control; add `strikeRange` state; derive strikeMin/Max for the client filter + $ display ("All" → show "All strikes"). (b) `src/hooks/useMarketData.js` — `useCoveredCalls(symbol, range)` passes `{ symbol, range }` + refetches on change. (c) Deploy `firebase deploy --only functions:getCoveredCalls` (cache TTL ~5min). `getFullChain` already returns the full chain, so "All" needs no provider change.
2. **Options "Transactions"** (awaiting user choice). The Options P&L already lives in the **Trades** tab (`OptionsTradesTab`, id `transactions`) + **History** tab. Proposed fix: rename shared "Trades" → "Transactions" in `src/views/Dashboard.jsx` TABS (affects BOTH products). Not started.
3. **Google Analytics** (awaiting GA4 Measurement ID `G-…`). App currently uses CUSTOM analytics → Firestore `analyticsEvents` (not GA). Wire `getAnalytics(app)` in `src/firebase.js` (needs `measurementId`; enable Analytics in Firebase console) or gtag in `index.html`.
4. **Lock down sign-up** (offered, optional). App is login-gated but registration is OPEN (email/Google/Apple + trial; `FAMILY34` = free). To make private: a Firebase blocking function with an email allowlist.
5. **Options archive feature** (complete, uncommitted): `src/components/OptionsClosedTable.jsx` (new) + `OptionsWorkingTab.jsx` — closed-trades archive + track-record (realized profit / invested / gain% / win-loss) on the Options Working tab. Ready to commit.

## ⏳ Immediate next action (awaiting user)
- **Options live marks — is it Schwab or Yahoo?** Just shipped v2.6.9 (⟲ Update prices button, source+timestamp badge, strike window 50→250). **User to click "Update prices" on Options → Working and report the badge:**
  - `● Schwab live · <time>` → fixed (the strike-window fix did it).
  - `Yahoo · 15-min delayed · <time>` → the `schwabGetOptionChain` call itself is failing server-side → investigate throttling / Schwab options market-data entitlement.
  - `Schwab live` but values still frozen → likely a Schwab **options market-data entitlement** (delayed quotes), which is a Schwab-side setting, not a code fix.

---

## 📋 Open items / backlog

### Realized P&L — exact CS match (optional, bigger build)
- Reconcile shows **option-premium realized ($4,761.91)**; Schwab's *combined* Gain/Loss report is **$4,748.17**. The ~$13.74 difference is the **PFE assignment stock leg** — Schwab folds the assigned call's premium into the stock cost basis; we keep it as clean option income + show called-away stock separately. To match CS's combined figure to the penny would need **full equity tax-lot reconciliation** (cost basis, partial lots, assignment premium rollup). Scoped but not built.
- Possible cleanup: make the transaction reconcile **populate the actual Trade History rows** too, so there's one source of truth (today the rows are order-based/~60-day/gross; the realized is transaction-based/1-yr/net — they can drift).

### Options Fees column
- Commission constant assumes **$0.65/contract**, but this account's actual Schwab option commission is **$0** (only pennies of SEC/reg fees). Consider setting commission to $0 or making it configurable so the Fees column matches the account.

### Market data provider (getBestReturns)
- `getBestReturns` was returning empty because **Yahoo throttles the Cloud Function's datacenter IP**. Mitigated with a cache/stale fallback (v2.6.1). Durable fix: add a **Tradier or Polygon API key** and switch `ACTIVE_PROVIDER` (the provider abstraction already exists in `functions/providers/`).

### Branding follow-ups
- **RivetTrade domain** (not started): if moving to e.g. `rivettrade.com`, it's config, not code (the Schwab redirect uses `window.location.origin`): (1) Firebase Hosting custom domain on the SAME project, (2) **register the new callback URL in the Schwab developer portal** (`https://<domain>/api/schwab/callback` — user must do this), (3) add the domain to Firebase Auth authorized domains. Reconnect Schwab once from the new URL.
- **App icons / favicon** still the old graphics — need RivetTrade icon assets.

### Smaller / nice-to-have
- **Theoretical after-hours option value** ("C"): reprice open options off the live underlying + last IV so after-hours P&L reflects the move (clearly badged "theoretical").
- **Covered-call call-leg live price**: added live mark on the GTC leg; could also show it on the SELL-call leg (points + dollars).
- **Consolidate the two Schwab buttons**: "Import closed trades" (writes rows, ~60-day orders) vs "Refresh from Schwab" (recomputes realized, 1-yr transactions) — could unify once the reconcile populates rows.

### Known debt
- `firebase-admin` on `^12` (bump to 14 is a deliberate 2-major jump).
- ~18 pre-existing transitive npm vulns in `functions/` (googleapis/stripe trees).
- **Google Sheet sync** functions deployed but need the **Google Sheets API enabled** in the GCP project before `connectSheet` works.

---

## 🚀 Deploy & workflow
- **Frontend:** `bash scripts/deploy.sh` — reads version from `docs/CHANGELOG.md` (bump it first), prompts to confirm, builds, deploys hosting, tags, logs to `deployments.log`. **Never raw `firebase deploy` for hosting.**
- **Functions:** `npx firebase-tools deploy --only functions:<name>` (e.g. `schwabGetTransactions`, `getBestReturns`). Note: functions module must cold-load under ~10s (heavy deps like `googleapis` are now lazy-loaded in `sheetsSync.js` — don't re-add top-level heavy requires).
- **Tests/build:** `npm test` (vitest) + `npm run build` before every deploy.
- **Push:** commit, then `git push origin api-integration` + `git push origin v<version>`.
- **Rollback:** `bash scripts/rollback.sh`.

## 🧭 Key architecture notes
- **Two live-mark paths:** `useLivePortfolio` (covered-call Working) and `useOptionLive` (Options Working) — both Schwab-first, Yahoo fallback, 60s refresh, marks held in memory (persisted to Firestore only on explicit Sync).
- **Two Schwab data sources in Trade History:** order-based `closed` records (via `parseSchwabClosedCycles`, ~60-day) drive the rows; transaction-based reconcile (`realizedFromTransactions` over `schwabGetTransactions`) drives the Realized P&L tile + Monthly.
- **Reconcile logic** (`src/lib/schwabTransactions.js`): closed = round-tripped (net qty 0) or expired/assigned (option past expiry); realized = Σ `netAmount` (already net of fees); option vs. stock split by leg assetType.
