// ─── src/lib/coveredCallMath.js ──────────────────────────────────────────────
// Pure covered-call math, ported verbatim from the working prototype
// (handover/reference/Portfolio.dc.html <script type="text/x-dc">).
//
// Rules of the road:
//   • Pure functions only — no React, no Firestore, no I/O. Fully unit-tested.
//   • `iv` is always a DECIMAL here (0.22 = 22%). Callers convert stored percents.
//   • Money helpers work in dollars; `shares = contracts * 100`.
//   • Risk-free rate r = 4% (matches the prototype and docs/BROKER math notes).
//
// Verified against the PFE acceptance trade in handover/HANDOVER.md.
// ─────────────────────────────────────────────────────────────────────────────

export const RISK_FREE_RATE = 0.04;
export const DEFAULT_IV = 0.25;          // 25% when a position has none
export const DEFAULT_TARGET_YIELD = 1;   // 1% per month "Ready" threshold

// ── Black-Scholes ─────────────────────────────────────────────────────────────

/** Standard normal CDF (Abramowitz-Stegun approximation, as in the prototype). */
export function ncdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

/**
 * Black-Scholes value of a call (per share).
 * @param {number} S underlying price
 * @param {number} K strike
 * @param {number} days calendar days to expiry
 * @param {number} iv implied vol as a decimal (0.22)
 */
export function callVal(S, K, days, iv) {
  if (days <= 0.001) return Math.max(0, S - K);
  const T = days / 365, r = RISK_FREE_RATE, v = iv * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + iv * iv / 2) * T) / v;
  return S * ncdf(d1) - K * Math.exp(-r * T) * ncdf(d1 - v);
}

/** Put value via put-call parity: P = C − S + K·e^(−rT). */
export function putVal(S, K, days, iv) {
  const T = days / 365;
  return callVal(S, K, days, iv) - S + K * Math.exp(-RISK_FREE_RATE * T);
}

/** Probability the call finishes in the money ≈ N(d1) (the prototype's "call chance"). */
export function callDelta(S, K, days, iv) {
  if (days <= 0.001) return S >= K ? 1 : 0;
  const T = days / 365, v = iv * Math.sqrt(T);
  return ncdf((Math.log(S / K) + (RISK_FREE_RATE + iv * iv / 2) * T) / v);
}

// ── Strike stepping ───────────────────────────────────────────────────────────

/** Strike increment used when suggesting a call: 0.5 (<$50), 1 (<$200), else 5. */
export function strikeStep(price) {
  if (price < 50) return 0.5;
  if (price < 200) return 1;
  return 5;
}

/** Ceil x up to the nearest `step` (with the prototype's epsilon guard). */
export function ceilTo(x, step) {
  return Math.ceil(x / step - 1e-9) * step;
}

// ── Option price ticks ──────────────────────────────────────────────────────
// Suggested buy-back/limit prices must land on a strike's VALID tick or the
// broker rejects them. Most equity options (e.g. META) trade in $0.05 at/above
// $3 and $0.01 below $3; some (penny-pilot names) trade in $0.01 at every price.
// Store the rule per underlying — { boundary, under, over } — and default to the
// common $3 rule when a symbol has none.
export const DEFAULT_TICK_RULE = { boundary: 3, under: 0.01, over: 0.05 };

/** Valid price increment for an option trading at `price` under `rule`. */
export function priceTick(price, rule = DEFAULT_TICK_RULE) {
  const { boundary = 3, under = 0.01, over = 0.05 } = rule || {};
  return (Number(price) || 0) >= boundary ? over : under;
}

/** Round `price` to the nearest valid tick (number = fixed tick, object = rule). */
export function roundToTick(price, rule = DEFAULT_TICK_RULE) {
  const tick = typeof rule === "number" ? rule : priceTick(price, rule);
  if (!(tick > 0)) return price;
  return Number((Math.round(price / tick) * tick).toFixed(4));
}

// ── Per-position P&L ──────────────────────────────────────────────────────────

/**
 * Core covered-call numbers for one position.
 * @param {object} p { contracts, fillStock, fillCall, strike, liveStock, liveCall }
 * @param {object} [opts] { fee } — total buy-back fee in dollars (commission ≈ $0,
 *   regulatory fees are cents). Defaults to 0.
 * @returns {object} dollar figures + breakeven/maxProfit/health
 */
export function positionCalcs(p, opts = {}) {
  const contracts = p.contracts || 1;
  const shares = contracts * 100;
  const { fillStock, fillCall, strike: K, liveStock, liveCall } = p;
  const fee = Math.max(0, Number(opts.fee) || 0);

  const shareCost = fillStock * shares;
  const premium = fillCall * shares;
  // A short call can NEVER be worth less than its intrinsic value (stock − strike).
  // A quote below that floor is stale/thin — clamp it so the buy-back/kept numbers
  // don't understate the cost to close (this is the $10.75-vs-$14.40 bug: $10.75
  // was below the $14.21 intrinsic at $714.21/700). Flag it so the UI can warn.
  const intrinsic = Math.max(0, (Number(liveStock) || 0) - K);
  const effLiveCall = Math.max(Number(liveCall) || 0, intrinsic);
  const callFloored = Number(liveCall) >= 0 && Number(liveCall) < intrinsic - 1e-9;
  const itm = Number(liveStock) >= K;

  const buyback = effLiveCall * shares;               // cost to close now (live mark)
  const kept = premium - buyback - fee;               // net on call if bought back
  const marketValue = liveStock * shares;
  const stockPL = marketValue - shareCost;
  const maxProfit = (K - fillStock) * shares + premium;
  // If closed now = shares' gain/loss + net on call. Once in the money the upside
  // is capped: the shares can't be worth more than the strike (above it the short
  // call offsets dollar-for-dollar), so this can never exceed Max Profit.
  const closeRaw = stockPL + kept;
  const close = itm ? Math.min(closeRaw, maxProfit) : closeRaw;
  const breakeven = fillStock - fillCall;             // stock breakeven (per share)
  // Buy-back breakeven: the per-share price at/under which closing the call still
  // keeps ≥ $0 of premium — (premium received − fee) / shares, floored to the cent.
  const breakevenBuyback = shares > 0 ? Math.floor(((premium - fee) / shares) * 100) / 100 : 0;
  const health = shareCost ? (marketValue + premium - buyback) / shareCost : 0;
  const basis = shareCost - premium;                  // "money in the trade"
  // Stock-leg metrics (breakeven/maxProfit/health/basis/stockPL/close) are only
  // meaningful with a real share cost basis. A missing or sub-premium fillStock
  // (e.g. a call imported/entered without the stock leg) makes them nonsense.
  const hasCostBasis = Number(fillStock) > 0 && fillStock > fillCall;

  return { contracts, shares, shareCost, premium, buyback, kept, marketValue, stockPL, close, breakeven, breakevenBuyback, maxProfit, health, basis, hasCostBasis, fee, intrinsic, effLiveCall, callFloored, itm };
}

// ── Stoplight ─────────────────────────────────────────────────────────────────

/**
 * Health stoplight for an open call.
 *   Red    if S ≥ K or delta ≥ 0.60
 *   Yellow if delta ≥ 0.35 or S < breakeven
 *   Green  otherwise
 * @returns {{ key:'g'|'y'|'r', label:string, delta:number }}
 */
export function stoplight({ liveStock, strike, daysToExpiry, iv, breakeven }) {
  // Use the REAL days left (allow 0) so an ITM call on expiration day reads ~100%,
  // not the ~94% a forced one-day floor produced. callDelta collapses to pure
  // moneyness (1 if ITM, else 0) at/under expiry.
  const dte = Math.max(0, Number(daysToExpiry) || 0);
  const delta = dte < 0.5 ? (liveStock >= strike ? 1 : callDelta(liveStock, strike, Math.max(dte, 1e-4), iv))
                          : callDelta(liveStock, strike, dte, iv);
  let key, label;
  if (liveStock >= strike || delta >= 0.6) { key = 'r'; label = 'Likely called'; }
  else if (delta >= 0.35 || liveStock < breakeven) { key = 'y'; label = liveStock < breakeven ? 'Watch · below BE' : 'Watch · near strike'; }
  else { key = 'g'; label = 'Good'; }
  return { key, label, delta };
}

// ── GTC buy-back fill estimate ────────────────────────────────────────────────

/**
 * When does a GTC buy-back at `gtc` fill, and how much premium does it lock in?
 * Steps down from `daysLeft` in 0.25-day increments to the first day the modeled
 * call value is ≤ the GTC price at stock price S.
 * @returns {{ fillDays:number|null, gtcKeep:number }} fillDays = days-to-expiry
 *          at which it fills (null if never within the window); gtcKeep in dollars.
 */
export function gtcFillEstimate({ S, strike, daysLeft, iv, gtc, fillCall, contracts = 1, liveCall = null }) {
  const shares = contracts * 100;
  const gtcKeep = (fillCall - gtc) * shares;
  // Whether the buy-back has filled is decided by the call's ACTUAL price (the
  // live mark), not a model — a stale/default IV can badly misprice the call and
  // falsely declare a fill. Use the live mark when present; model only as a last
  // resort, and calibrate the fill-timing projection to the mark's implied vol.
  const modeled = callVal(S, strike, daysLeft, iv);
  const usingLiveMark = Number.isFinite(liveCall) && liveCall > 0;
  const markNow = usingLiveMark ? liveCall : modeled;
  const filledNow = Number.isFinite(markNow) && markNow <= gtc;
  const ivUsed = usingLiveMark ? impliedVol(liveCall, S, strike, daysLeft, iv) : iv;
  // Modeled projection of WHEN it could fill (stock flat, decay only) — an
  // estimate using the mark-implied vol, not a quote. null = not within the window.
  let fillDays = null;
  if (filledNow) {
    fillDays = daysLeft;
  } else {
    for (let d = daysLeft; d >= 0; d -= 0.25) {
      if (callVal(S, strike, Math.max(0, d), ivUsed) <= gtc) { fillDays = Math.max(0, d); break; }
    }
  }
  return { fillDays, gtcKeep, markNow, filledNow, usingLiveMark };
}

/** Implied volatility from a call's market price (bisection). Falls back to `guess`. */
export function impliedVol(mark, S, K, days, guess = DEFAULT_IV) {
  if (!(mark > 0) || !(S > 0) || !(K > 0) || !(days > 0)) return guess;
  let lo = 0.01, hi = 5;
  if (callVal(S, K, days, hi) < mark) return hi;     // mark above model's max → cap
  if (callVal(S, K, days, lo) > mark) return lo;     // below model's min → floor
  for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (callVal(S, K, days, mid) < mark) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

// ── Lots ──────────────────────────────────────────────────────────────────────

/**
 * Effective per-share cost of a lot after premium kept (from prior closes and
 * from any open call currently covering it).
 * @param {object} lot { shares, cost, premiumKept }
 * @param {object|null} coveringPosition open position covering this lot, or null
 */
export function effectiveLotCost(lot, coveringPosition = null) {
  const openPremium = coveringPosition
    ? coveringPosition.fillCall * (coveringPosition.contracts || 1) * 100
    : 0;
  const kept = (lot.premiumKept || 0) + openPremium;
  return lot.cost - kept / lot.shares;
}

/**
 * Free-lot signal: can this uncovered lot sell a worthwhile call today?
 *   Ready if a ~30-day call at/above cost yields ≥ target (%/month)
 *   Thin  if it yields ≥ 0.35 × target
 *   Hold  otherwise (scans upward for the stock price where it turns Ready)
 * @param {object} args { S, eff, iv, target=1, step? }
 * @returns {{ signal:'ready'|'thin'|'hold', strike, premium, monthlyYieldPct, readyPrice:number|null }}
 */
export function freeLotSignal({ S, eff, iv, target = DEFAULT_TARGET_YIELD, step }) {
  const stp = step || strikeStep(S);
  const strike = ceilTo(Math.max(eff, S), stp);
  const premium = callVal(S, strike, 30, iv);
  const monthlyYieldPct = premium / S * 100;

  if (monthlyYieldPct >= target) {
    return { signal: 'ready', strike, premium, monthlyYieldPct, readyPrice: null };
  }
  if (monthlyYieldPct >= target * 0.35) {
    return { signal: 'thin', strike, premium, monthlyYieldPct, readyPrice: null };
  }
  // Hold: scan upward for the price where a call at/above cost turns Ready.
  let readyPrice = null;
  for (let s2 = S; s2 <= Math.max(eff, S) * 1.25; s2 += stp / 10) {
    const K2 = ceilTo(Math.max(eff, s2), stp);
    if (callVal(s2, K2, 30, iv) / s2 * 100 >= target) { readyPrice = s2; break; }
  }
  return { signal: 'hold', strike, premium, monthlyYieldPct, readyPrice };
}

/**
 * Order lots for delivery if shares are called at strike K:
 * highest cost at or under K first (smallest gain), then lowest cost above K.
 * @param {string} sym
 * @param {number} K strike
 * @param {Array} lots [{ sym, shares, cost }]
 */
export function deliveryOrder(sym, K, lots) {
  const held = lots.filter((l) => l.sym === sym && l.shares > 0);
  const under = held.filter((l) => l.cost <= K).sort((a, b) => b.cost - a.cost);
  const over = held.filter((l) => l.cost > K).sort((a, b) => a.cost - b.cost);
  return under.concat(over);
}

/**
 * Wash-sale flag for selling `lot` at a loss: true if another lot of the same
 * symbol was bought within the last 30 days. Clear date = latest such buy + 31d.
 * @param {object} lot the lot being (potentially) sold at a loss
 * @param {Array} lots all lots
 * @param {Date} today reference date (pass explicitly for deterministic results)
 * @param {number} livePrice current price, to confirm the lot is at a loss
 * @returns {{ wash:boolean, clearDate:Date|null }}
 */
export function washSale(lot, lots, today, livePrice) {
  const atLoss = (livePrice - lot.cost) < -0.005;
  if (!atLoss) return { wash: false, clearDate: null };
  const t0 = new Date(today); t0.setHours(0, 0, 0, 0);
  const recent = lots
    .filter((o) => {
      if (o.id === lot.id || o.sym !== lot.sym) return false;
      const ageDays = (t0 - new Date(o.bought)) / 86400000;
      return ageDays >= 0 && ageDays <= 30;
    })
    .map((o) => new Date(o.bought))
    .sort((a, b) => b - a)[0];
  if (!recent) return { wash: false, clearDate: null };
  const clearDate = new Date(recent);
  clearDate.setDate(clearDate.getDate() + 31);
  return { wash: true, clearDate };
}

// ── Tax estimate ──────────────────────────────────────────────────────────────

/**
 * Combined estimated tax on realized gains. NIIT adds 3.8%. Applied to
 * max(0, realized). Always label results "estimate, not tax advice".
 * @param {object} rates { fed, state, niit }  fed/state as percents (24, 9.3)
 * @param {number} realized realized gain in dollars
 * @returns {{ ratePct:number, rate:number, tax:number }}
 */
export function taxEstimate(rates, realized) {
  const ratePct = (Number(rates.fed) || 0) + (Number(rates.state) || 0) + (rates.niit ? 3.8 : 0);
  const rate = ratePct / 100;
  return { ratePct, rate, tax: Math.max(0, realized) * rate };
}
