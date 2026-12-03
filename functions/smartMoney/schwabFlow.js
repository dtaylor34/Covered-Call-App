// schwabFlow.js - DAILY "where money is moving" layer built from your existing Schwab API access.
// Schwab gives day-aggregate option chains (volume, OI, mark, greeks), not individual trade prints,
// so this computes UNUSUAL ACTIVITY (volume vs open interest, premium) rather than true tape flow.
// Swap in Unusual Whales later for print-level sweeps/blocks and dark pool.
//
// CommonJS module (functions/ is CommonJS). Node 22 provides global fetch.
//
// Token adapter: this repo's Schwab OAuth machinery lives in functions/schwab.js and
// is exposed server-side via `_internal` (getSecret + ensureFreshToken), so there is
// ONE implementation of the security-critical decrypt/refresh logic. Any scheduled
// function that calls scanTicker/movers MUST bind the SCHWAB_ENC_KEY secret in its
// options (see functions/smartMoney/index.js) so decrypt can read it at runtime.
const { getSecret, ensureFreshToken } = require("../schwab")._internal;

/** Return a valid Schwab access token for a user, refreshing if needed. */
async function getSchwabAccessToken(uid) {
  const secret = await getSecret(uid);
  return ensureFreshToken(uid, secret);
}

const MD = "https://api.schwabapi.com/marketdata/v1";
const TR = "https://api.schwabapi.com/trader/v1";

async function schwab(url, uid) {
  const token = await getSchwabAccessToken(uid);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  if (!res.ok) throw new Error(`Schwab ${res.status} ${url}`);
  return res.json();
}

/** Thresholds - tune in Firestore config later. */
const UNUSUAL = { minVolume: 500, minVolOI: 1.5, minPremium: 100_000 };

/** Pull one chain and return unusual contracts + per-ticker totals. */
async function scanTicker(symbol, uid, opts = UNUSUAL) {
  const q = new URLSearchParams({ symbol, contractType: "ALL", strikeCount: "40", includeUnderlyingQuote: "true", range: "ALL" });
  const chain = await schwab(`${MD}/chains?${q}`, uid);
  const spot = chain.underlyingPrice ?? chain.underlying?.last;
  const contracts = [];
  let callPrem = 0, putPrem = 0, callVol = 0, putVol = 0;

  for (const [side, map] of [["CALL", chain.callExpDateMap], ["PUT", chain.putExpDateMap]]) {
    for (const [expKey, strikes] of Object.entries(map || {})) {
      for (const [strike, arr] of Object.entries(strikes)) {
        const o = arr[0];
        const vol = o.totalVolume || 0;
        const prem = vol * (o.mark || o.last || 0) * 100;
        if (side === "CALL") { callPrem += prem; callVol += vol; } else { putPrem += prem; putVol += vol; }
        const volOI = vol / Math.max(o.openInterest || 0, 1);
        if (vol >= opts.minVolume && volOI >= opts.minVolOI && prem >= opts.minPremium) {
          // Aggressor estimate: last trade at/above ask = buyer-initiated, at/below bid = seller-initiated.
          const aggressor = o.last >= o.ask ? "ask" : o.last <= o.bid ? "bid" : "mid";
          contracts.push({
            symbol: o.symbol, underlying: symbol, side, strike: Number(strike), exp: expKey.split(":")[0],
            dte: o.daysToExpiration, volume: vol, openInterest: o.openInterest, volOI: +volOI.toFixed(2),
            premium: Math.round(prem), iv: o.volatility, delta: o.delta, aggressor,
            otm: side === "CALL" ? Number(strike) > spot : Number(strike) < spot,
          });
        }
      }
    }
  }
  return {
    ticker: symbol, spot, callPrem: Math.round(callPrem), putPrem: Math.round(putPrem), callVol, putVol,
    netPrem: Math.round(callPrem - putPrem),               // >0 = call-heavy (bullish lean)
    pcRatio: callVol ? +(putVol / callVol).toFixed(2) : null,
    unusual: contracts.sort((a, b) => b.premium - a.premium).slice(0, 25),
  };
}

/** Market movers - free discovery list to decide which chains to scan. */
async function movers(uid, index = "$SPX", sort = "VOLUME") {
  const j = await schwab(`${MD}/movers/${encodeURIComponent(index)}?sort=${sort}`, uid);
  return (j.screeners || []).map((m) => ({ ticker: m.symbol, volume: m.volume, pctChg: m.netPercentChange, last: m.lastPrice }));
}

/** Quotes incl. 52-wk range and volume, used for the heatmap price-change channel. */
async function quotes(symbols, uid) {
  const j = await schwab(`${MD}/quotes?symbols=${symbols.join(",")}&fields=quote`, uid);
  return Object.fromEntries(Object.entries(j).map(([t, v]) => [t, {
    last: v.quote?.lastPrice, pctChg: v.quote?.netPercentChange, volume: v.quote?.totalVolume,
  }]));
}

/** Your open positions -> underlyings + short calls (for the "My positions" signal view). */
async function myPositions(uid) {
  const accts = await schwab(`${TR}/accounts?fields=positions`, uid);
  const rows = [];
  for (const a of accts) {
    for (const p of a.securitiesAccount?.positions || []) {
      const inst = p.instrument || {};
      rows.push({
        symbol: inst.symbol, underlying: inst.underlyingSymbol || inst.symbol, assetType: inst.assetType,
        putCall: inst.putCall || null, qty: (p.longQuantity || 0) - (p.shortQuantity || 0), marketValue: p.marketValue,
      });
    }
  }
  return rows;
}

module.exports = { UNUSUAL, scanTicker, movers, quotes, myPositions, getSchwabAccessToken };
