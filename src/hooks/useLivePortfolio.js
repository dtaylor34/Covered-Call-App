// ─── src/hooks/useLivePortfolio.js ───────────────────────────────────────────
// Feeds the Working portfolio with LIVE stock + call prices from two sources:
//   • Schwab (real-time) when the user has connected their broker key, else
//   • Yahoo (15-min delayed) — always available, no key required.
//
// Schwab is preferred when connected; any value it doesn't return falls back to
// Yahoo, and anything still missing falls back to the position's stored mark.
// Both data sets work; the UI shows which one is live.
//
// Returns { live: { [positionId]: { liveStock?, liveCall?, source } }, status }.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect, useMemo } from "react";
import { getApp } from "firebase/app";
import { getFunctions, httpsCallable } from "firebase/functions";
import { useBrokerConnection } from "./useBrokerConnection";
import { schwabGetQuotes, schwabGetOptionChain } from "../services/schwabApi";

// Resolve callables at call time (Vite chunk-order safe).
const yahoo = (name) => (data) => httpsCallable(getFunctions(getApp()), name)(data).then((r) => r.data);

// Schwab's callExpDateMap: { "YYYY-MM-DD:dte": { "28.0": [{ mark, last, bid, ask }] } }
function eachSchwabCall(chain, expiry, cb) {
  const map = chain?.callExpDateMap || {};
  for (const expKey of Object.keys(map)) {
    if (!expKey.startsWith(expiry)) continue;
    const strikes = map[expKey];
    for (const kStr of Object.keys(strikes)) {
      const c = (strikes[kStr] || [])[0];
      if (!c) continue;
      // MARK first (or bid/ask midpoint) — never `last`, which goes stale on thin
      // or after-hours contracts and freezes while the stock keeps moving.
      const mid = c.bid > 0 && c.ask > 0 ? (c.bid + c.ask) / 2 : 0;
      const mark = c.mark || mid || c.last || 0;
      const quoteMs = c.quoteTimeInLong || c.tradeTimeInLong || null;
      if (mark > 0) cb(parseFloat(kStr), mark, quoteMs);
    }
  }
}

// Options expiring TODAY move fastest near the close — poll harder so the mark
// and buy-back math don't lag. Returns true if any position expires today.
function expiresToday(positions) {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return positions.some((p) => p.expiry === today);
}

export function useLivePortfolio(positions, { refreshMs = 60000 } = {}) {
  const { activeConnection } = useBrokerConnection();
  const schwabOn = activeConnection?.status === "connected";

  const [live, setLive] = useState({});
  // `at` = when WE fetched; `quoteMs` = oldest broker quote time across positions
  // (what "stale" is measured against). `expDay` = expiration-day fast-poll mode.
  const [status, setStatus] = useState({ source: "yahoo", loading: false, error: null, at: null, quoteMs: null, expDay: false });

  const symKey = useMemo(() => [...new Set(positions.map((p) => p.sym))].sort().join(","), [positions]);
  const chainKey = useMemo(() => [...new Set(positions.map((p) => `${p.sym}|${p.expiry}`))].sort().join(";"), [positions]);

  useEffect(() => {
    if (!positions.length) { setLive({}); return; }
    let cancelled = false;
    const symbols = symKey ? symKey.split(",") : [];
    const chains = chainKey ? chainKey.split(";") : [];

    async function run() {
      setStatus((s) => ({ ...s, loading: true, error: null }));
      const stock = {};      // sym -> price
      const stockMs = {};    // sym -> broker quote time (ms)
      const callMark = {};   // "sym|expiry|strike" -> price
      const callMs = {};     // "sym|expiry|strike" -> broker quote time (ms)

      // 1) Stock quotes — Schwab first (if connected), Yahoo for the rest.
      if (schwabOn) {
        try { const r = await schwabGetQuotes({ symbols }); (r?.quotes || []).forEach((q) => { if (q.lastPrice > 0) { stock[q.symbol] = q.lastPrice; if (q.quoteTimeMs) stockMs[q.symbol] = q.quoteTimeMs; } }); } catch { /* fall through */ }
      }
      const missing = symbols.filter((s) => !(stock[s] > 0));
      if (missing.length) {
        try { const r = await yahoo("getWatchlistData")({ symbols: missing }); (r?.quotes || []).forEach((q) => { if (q.price > 0) stock[q.symbol] = q.price; }); } catch { /* leave missing */ }
      }

      // 2) Call marks per (symbol, expiry).
      for (const key of chains) {
        const [sym, expiry] = key.split("|");
        let got = false;
        if (schwabOn) {
          try {
            const res = await schwabGetOptionChain({ symbol: sym, expiration: expiry });
            const chain = res?.data;   // callable returns { data }; the raw Schwab chain is in .data
            eachSchwabCall(chain, expiry, (strike, mark, quoteMs) => { const k = `${sym}|${expiry}|${strike}`; callMark[k] = mark; if (quoteMs) callMs[k] = quoteMs; });
            got = Object.keys(callMark).some((k) => k.startsWith(`${sym}|${expiry}|`));
          } catch { /* fall through to Yahoo */ }
        }
        if (!got) {
          try {
            const chain = await yahoo("getOptionsChain")({ symbol: sym, expiration: expiry });
            const calls = chain?.chain?.[expiry]?.calls || (chain?.chain ? Object.values(chain.chain)[0]?.calls : null) || [];
            // Prefer the bid/ask midpoint (a live mark proxy) over the last trade —
            // an option's last print can be hours stale and freeze the value.
            calls.forEach((c) => { const mid = c.bid > 0 && c.ask > 0 ? (c.bid + c.ask) / 2 : 0; const m = mid || c.lastPrice || 0; if (m > 0) callMark[`${sym}|${expiry}|${c.strike}`] = m; });
          } catch { /* leave missing */ }
        }
      }

      if (cancelled) return;
      const next = {};
      let oldest = null;   // oldest broker quote time across all positions → stale check
      for (const p of positions) {
        const s = stock[p.sym];
        const key = `${p.sym}|${p.expiry}|${p.strike}`;
        const cm = callMark[key];
        const entry = {};
        if (s > 0) { entry.liveStock = s; if (stockMs[p.sym]) entry.stockQuoteMs = stockMs[p.sym]; }
        if (cm > 0) { entry.liveCall = cm; if (callMs[key]) entry.callQuoteMs = callMs[key]; }
        if (Object.keys(entry).length) {
          entry.source = schwabOn ? "schwab" : "yahoo";
          next[p.id] = entry;
          for (const t of [entry.stockQuoteMs, entry.callQuoteMs]) if (t && (oldest == null || t < oldest)) oldest = t;
        }
      }
      setLive(next);
      setStatus({ source: schwabOn ? "schwab" : "yahoo", loading: false, error: null, at: Date.now(), quoteMs: oldest, expDay });
    }

    // Poll faster on expiration day (prices move fastest near the close).
    const expDay = expiresToday(positions);
    const interval = refreshMs > 0 ? (expDay ? Math.min(refreshMs, 20000) : refreshMs) : 0;
    run();
    const t = interval > 0 ? setInterval(run, interval) : null;
    return () => { cancelled = true; if (t) clearInterval(t); };
  }, [symKey, chainKey, schwabOn, refreshMs, positions]);

  return { live, status };
}
