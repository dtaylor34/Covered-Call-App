// ─── src/features/charts/ChartsView.jsx ──────────────────────────────────────
// "Charts" product — full-page trade visualizations over ALL trading positions
// (covered calls + options, working + closed), rebuilt to match the trading_charts
// prototype aesthetic (neon glow, curved traces, value/% bubbles, rich hover
// cards) on the app's real data + dark theme:
//   • Network — force cluster of every trade around a Market-Feed hub
//   • Flow    — holding-flow timeline, traces fan from the 0% entry baseline
//   • Lanes   — A–Z vertical lanes, curved trace baseline → current per symbol
// Quick-switch sub-tabs pick one chart; "View all" stacks them.
//
// Pure React + inline SVG (no D3). Day-by-day history isn't stored per position,
// so each trace is synthesized from entry (0%) → current P&L% over days held.

import { useState, useMemo, useRef, useLayoutEffect, useEffect } from "react";
import { useTheme } from "../../contexts/ThemeContext";
import { usePositions } from "../../hooks/usePositions";
import { useOptionPositions } from "../../hooks/useOptionPositions";
import { useLivePortfolio } from "../../hooks/useLivePortfolio";
import { useOptionLive } from "../../hooks/useOptionLive";
import { useBrokerConnection } from "../../hooks/useBrokerConnection";
import { positionCalcs, callVal, putVal } from "../../lib/coveredCallMath";
import { optionCalcs, closedOptionPnL, optType, isLong } from "../../lib/optionsMath";
import { groupIntoStrategies } from "../../lib/optionStrategies";
import { getPriceHistory } from "../../services/priceHistory";

const DAY = 86400000;
const now = Date.now();
// ── formatting ────────────────────────────────────────────────────────────────
const signed = (v) => (Math.abs(v || 0) < 0.5 ? "$0" : (v > 0 ? "+" : "−") + "$" + Math.round(Math.abs(v)).toLocaleString("en-US"));
const abbr = (v) => { const a = Math.abs(v || 0); const s = v < 0 ? "−$" : "$"; return a >= 1e6 ? `${s}${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${s}${(a / 1e3).toFixed(1)}K` : `${s}${Math.round(a)}`; };
const pctTxt = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}%`;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const expMs = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(iso + "T00:00:00").getTime() : null);
const dteOf = (iso) => { const ms = expMs(iso); return ms == null ? null : Math.round((ms - now) / DAY); };
const heldDays = (openedMs, closedMs) => { if (!openedMs) return null; return Math.max(1, Math.round(((closedMs || now) - openedMs) / DAY)); };
// Year a trade belongs to — by expiration (so future-dated options land in future
// years), falling back to the close/open date when there's no expiry.
const yearOf = (expiry, openedMs, closedMs) => { const ms = expMs(expiry) || closedMs || openedMs; return ms ? new Date(ms).getFullYear() : null; };
const easeIO = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const titleCase = (s) => String(s || "").replace(/\b\w/g, (c) => c.toUpperCase());
// Human trade "type" for a single-leg option: Buy/Sell + Put/Call.
const legType = (x) => `${isLong(x) ? "Buy" : "Sell"} ${optType(x) === "PUT" ? "Put" : "Call"}`;
// A trade's P&L % (vs cost) at a given underlying close/time — NOT the stock's
// price change. For a covered call this models the if-closed-now result (stock
// gain minus the cost to buy the short call back), so a deep-ITM call reads as a
// loss on the premium leg. `metric` follows the Data filter (all/premium/stock).
function valuePctMetric(lv, close, t, metric) {
  if (!lv || !(close > 0)) return null;
  const days = Math.max(0, (lv.expiryMs - t) / DAY);
  if (lv.kind === "cc") {
    const shareCost = lv.fillStock * lv.shares;
    if (!(shareCost > 0) && metric !== "premium") return null;
    const stockPL = (close - lv.fillStock) * lv.shares;
    const premium = lv.fillCall * lv.shares;
    const buyback = callVal(close, lv.strike, days, lv.iv) * lv.shares;
    const kept = premium - buyback;
    if (metric === "premium") return premium ? (kept / premium) * 100 : 0;
    if (metric === "stock") return shareCost ? (stockPL / shareCost) * 100 : 0;
    return shareCost ? ((stockPL + kept) / shareCost) * 100 : 0;
  }
  // option: direction-aware P&L on the modeled option value vs cost
  const cost = lv.fill * lv.mult * lv.contracts;
  if (!(cost > 0)) return null;
  const v = (lv.type === "PUT" ? putVal(close, lv.strike, days, lv.iv) : callVal(close, lv.strike, days, lv.iv)) * lv.mult * lv.contracts;
  const pnl = lv.long ? v - cost : cost - v;
  return (pnl / cost) * 100;
}

// Catmull-Rom → cubic bezier smoothing of [x,y] points.
function smoothPath(pts) {
  if (pts.length < 2) return pts.length ? `M ${pts[0][0]} ${pts[0][1]}` : "";
  let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

// ── unified trade model (both products, open + closed) ───────────────────────
// Each trade carries a P&L breakdown so the "Data" filter can show the combined
// (premium + stock), the premium (call) leg only, or the stock leg only.
//   comp.all | comp.premium | comp.stock = { pnl, pct }.  hasStock = has a real
// stock leg (open covered call w/ cost basis, or a called-away close).
function pack(o) {
  const pc = (p, b) => clamp(b ? (p / b) * 100 : 0, -100, 100);
  return {
    id: o.id, kind: o.kind, sym: o.sym, label: o.label, status: o.status, value: o.value, type: o.type,
    days: o.days, dte: o.dte, acct: o.acct, year: o.year, hasStock: o.hasStock,
    openedMs: o.openedMs ?? null, closedMs: o.closedMs ?? null, lv: o.lv || null,
    comp: {
      // `value` is per-metric so a node's size/label matches the selected Data view
      // (e.g. Premium shows the premium amount, not the full stock notional).
      all: { pnl: o.allPnl, pct: pc(o.allPnl, o.allBase), value: o.value },
      premium: { pnl: o.premPnl, pct: pc(o.premPnl, o.premBase), value: o.valPremium ?? o.value },
      stock: { pnl: o.stockPnl, pct: pc(o.stockPnl, o.stockBase), value: o.valStock ?? o.value },
    },
    pnl: o.allPnl, pnlPct: pc(o.allPnl, o.allBase),
  };
}
function ccOpenTrade(p, live) {
  const m = { ...p, ...(live[p.id] || {}) };
  const c = positionCalcs(m);
  const has = c.hasCostBasis;
  return pack({
    id: `cc-${p.id}`, kind: "cc", sym: p.sym, label: `${p.sym} $${p.strike} C`, status: "open", type: "Covered Call",
    value: Math.abs(c.marketValue) || Math.abs(c.premium) || 1, valPremium: Math.abs(c.premium) || 1, valStock: Math.abs(c.marketValue) || 1,
    days: heldDays(p.openedAtMs, null), dte: dteOf(p.expiry), acct: p.acct || null, year: yearOf(p.expiry, p.openedAtMs, null),
    allPnl: has ? c.close : c.kept, allBase: has ? Math.abs(c.shareCost) : Math.abs(c.premium),
    premPnl: c.kept, premBase: Math.abs(c.premium),
    stockPnl: has ? c.stockPL : 0, stockBase: Math.abs(c.shareCost), hasStock: has,
    openedMs: p.openedAtMs || null, closedMs: null,
    lv: { kind: "cc", shares: c.shares, fillStock: Number(m.fillStock) || 0, fillCall: Number(m.fillCall) || 0, strike: Number(p.strike) || 0, iv: (Number(p.iv) || 25) / 100, expiryMs: expMs(p.expiry) || now, itm: c.itm, buyback: c.buyback, premium: c.premium },
  });
}
function ccClosedTrade(r, i) {
  const shares = (r.contracts || 1) * 100;
  const premium = (Number(r.fillCall) || 0) * shares;
  const called = r.how === "called";
  const premPnl = r.how === "bought" ? premium - (Number(r.buyback) || 0) * shares : premium; // expired/called keep full premium
  const stockPnl = called ? (Number(r.stockGain) || 0) : 0;
  const stockBase = Math.abs((Number(r.fillStock) || 0) * shares) || 1;
  return pack({
    id: `ccx-${r.id || i}`, kind: "cc", sym: r.sym, label: `${r.sym} $${r.strike} C`, status: "closed", type: "Covered Call",
    value: (called ? stockBase : 0) || Math.abs(premium) || 1, valPremium: Math.abs(premium) || 1, valStock: stockBase,
    days: heldDays(r.openedAtMs, r.closedOnMs), dte: null, acct: r.acct || null, year: yearOf(r.expiry, r.openedAtMs, r.closedOnMs),
    allPnl: premPnl + stockPnl, allBase: called ? stockBase : Math.abs(premium),
    premPnl, premBase: Math.abs(premium),
    stockPnl, stockBase, hasStock: called,
    openedMs: r.openedAtMs || null, closedMs: r.closedOnMs || null,
    lv: { kind: "cc", shares, fillStock: Number(r.fillStock) || 0, fillCall: Number(r.fillCall) || 0, strike: Number(r.strike) || 0, iv: (Number(r.iv) || 25) / 100, expiryMs: expMs(r.expiry) || now, itm: called, buyback: (Number(r.buyback) || 0) * shares, premium },
  });
}
function optOpenTrade(p, live, groupType) {
  const m = { ...p, ...(live[p.id] || {}) };
  const c = optionCalcs(m);
  const t = optType(p) === "PUT" ? "P" : "C";
  return pack({
    id: `opt-${p.id}`, kind: "opt", sym: p.sym, label: `${p.sym} $${p.strike} ${t}`, status: "open", type: groupType || legType(p),
    value: Math.abs(c.value) || Math.abs(c.cost) || 1, days: heldDays(p.openedAtMs, null), dte: dteOf(p.expiry), acct: p.acct || null, year: yearOf(p.expiry, p.openedAtMs, null),
    allPnl: c.pl, allBase: Math.abs(c.cost) || 1, premPnl: c.pl, premBase: Math.abs(c.cost) || 1,
    stockPnl: 0, stockBase: 0, hasStock: false,
    openedMs: p.openedAtMs || null, closedMs: null,
    lv: { kind: "opt", fill: Number(m.fillPrice) || 0, mult: Number(p.multiplier) || 100, contracts: Number(p.contracts) || 1, long: isLong(p), strike: Number(p.strike) || 0, iv: (Number(p.iv) || 25) / 100, type: optType(p), expiryMs: expMs(p.expiry) || now },
  });
}
function optClosedTrade(r, i) {
  const c = closedOptionPnL(r);
  const base = Math.abs(c.entryVal || 0) || 1;
  const t = String(r.type || "CALL").toUpperCase() === "PUT" ? "P" : "C";
  const pl = c.pl || 0;
  return pack({
    id: `optx-${r.id || i}`, kind: "opt", sym: r.sym, label: `${r.sym} $${r.strike} ${t}`, status: "closed", type: legType(r),
    value: base, days: heldDays(r.openedAtMs, r.closedOnMs), dte: null, acct: r.acct || null, year: yearOf(r.expiry, r.openedAtMs, r.closedOnMs),
    allPnl: pl, allBase: base, premPnl: pl, premBase: base, stockPnl: 0, stockBase: 0, hasStock: false,
    openedMs: r.openedAtMs || null, closedMs: r.closedOnMs || null,
    lv: { kind: "opt", fill: Number(c.fill) || 0, mult: Number(r.multiplier) || 100, contracts: r.contracts || 1, long: isLong(r), strike: Number(r.strike) || 0, iv: (Number(r.iv) || 25) / 100, type: String(r.type || "CALL").toUpperCase() === "PUT" ? "PUT" : "CALL", expiryMs: expMs(r.expiry) || now },
  });
}

// ── measure container width ───────────────────────────────────────────────────
function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const el = ref.current; const read = () => setW(el.clientWidth || 0); read();
    const ro = new ResizeObserver(read); ro.observe(el); return () => ro.disconnect();
  }, []);
  return [ref, w];
}

// ── shared glow <defs> ────────────────────────────────────────────────────────
function GlowDefs({ id, T }) {
  return (
    <defs>
      <filter id={`${id}-glow`} x="-60%" y="-60%" width="220%" height="220%">
        <feGaussianBlur stdDeviation="3.2" result="b" />
        <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
      </filter>
      <radialGradient id={`${id}-win`} cx="50%" cy="45%" r="60%">
        <stop offset="0%" stopColor={T.success} stopOpacity="0.35" /><stop offset="100%" stopColor={T.success} stopOpacity="0.05" />
      </radialGradient>
      <radialGradient id={`${id}-loss`} cx="50%" cy="45%" r="60%">
        <stop offset="0%" stopColor={T.danger} stopOpacity="0.35" /><stop offset="100%" stopColor={T.danger} stopOpacity="0.05" />
      </radialGradient>
    </defs>
  );
}

// ── rich hover card ───────────────────────────────────────────────────────────
function HoverCard({ T, hover, containerW }) {
  if (!hover) return null;
  const { x, y, t } = hover;
  const W = 210;
  const left = clamp(x + 14, 4, (containerW || 9999) - W - 4);
  const col = t.pnl >= 0 ? T.success : T.danger;
  return (
    <div style={{ position: "absolute", left, top: Math.max(4, y - 12), zIndex: 30, pointerEvents: "none", width: W, background: T.surface, border: `1px solid ${col}66`, borderRadius: 10, padding: "10px 12px", boxShadow: `0 12px 34px rgba(0,0,0,0.6), 0 0 0 1px ${col}22` }}>
      <div style={{ color: T.text, fontFamily: T.fontMono, fontWeight: 700, fontSize: 12.5 }}>{t.label}</div>
      <div style={{ color: T.textDim, fontSize: 10.5, fontFamily: T.fontMono, marginTop: 1 }}>{t.kind === "cc" ? "Covered call" : "Option"} · {t.status === "open" ? "ACTIVE" : "CLOSED"}</div>
      <div style={{ height: 1, background: T.border, margin: "7px 0" }} />
      <Row T={T} k="Value" v={abbr(t.value)} />
      <Row T={T} k="P&L" v={`${signed(t.pnl)} (${pctTxt(t.pnlPct)})`} color={col} />
      {t.days != null && <Row T={T} k="Held" v={`${t.days}d`} />}
      {t.status === "open" && t.dte != null && <Row T={T} k="DTE" v={`${t.dte}d`} />}
    </div>
  );
}
function Row({ T, k, v, color }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 11.5, fontFamily: T.fontMono, marginTop: 2 }}>
      <span style={{ color: T.textDim }}>{k}</span><span style={{ color: color || T.text, fontWeight: 700 }}>{v}</span>
    </div>
  );
}

// chart card chrome
const card = (T) => ({ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 14, padding: 16, overflow: "hidden" });
const chartHead = (T, title, subtitle, right) => (
  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 12 }}>
    <div>
      <h3 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontWeight: 800, fontSize: 17, letterSpacing: 0.3 }}>{title}</h3>
      {subtitle && <p style={{ margin: "2px 0 0", color: T.textMuted, fontSize: 11, fontFamily: T.fontMono }}>{subtitle}</p>}
    </div>
    {right}
  </div>
);

// ════════════════════════════════════════════════════════════════════════════
// 1) NETWORK — cluster around a Market-Feed hub, glowing connectors + bubbles
// ════════════════════════════════════════════════════════════════════════════
function NetworkChart({ T, trades, stats }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const [layout, setLayout] = useState("force");
  const W = w || 900;
  const H = w < 620 ? 460 : 560;

  const nodes = useMemo(() => {
    if (!trades.length || !W) return { bubbles: [], hubs: [], cx: W / 2, cy: H / 2 };
    const cx = W / 2, cy = H / 2;
    const maxVal = Math.max(1, ...trades.map((t) => t.value));
    const rOf = (v) => clamp(16 + 30 * Math.sqrt(v / maxVal), 15, 46);
    const bubbles = [], hubs = [];
    if (layout === "grid") {
      const cols = Math.max(1, Math.ceil(Math.sqrt(trades.length * (W / H))));
      const cw = W / cols, rows = Math.ceil(trades.length / cols), ch = (H - 20) / rows;
      trades.forEach((t, i) => bubbles.push({ ...t, x: (i % cols) * cw + cw / 2, y: Math.floor(i / cols) * ch + ch / 2 + 10, r: rOf(t.value), hubX: cx, hubY: cy }));
    } else {
      const bySym = {}; for (const t of trades) (bySym[t.sym] ||= []).push(t);
      const syms = Object.keys(bySym).sort();
      const rx = W * 0.34, ry = H * 0.36;
      syms.forEach((sym, si) => {
        const ang = syms.length === 1 ? -Math.PI / 2 : (si / syms.length) * Math.PI * 2 - Math.PI / 2;
        const hubX = syms.length === 1 ? cx : cx + Math.cos(ang) * rx;
        const hubY = syms.length === 1 ? cy : cy + Math.sin(ang) * ry;
        const list = bySym[sym];
        hubs.push({ sym, x: hubX, y: hubY, count: list.length });
        const ringR = clamp(26 + 12 * Math.sqrt(list.length), 28, 104);
        list.forEach((t, ti) => {
          const a = (ti / Math.max(1, list.length)) * Math.PI * 2 + si * 0.7;
          const rr = list.length === 1 ? 0 : ringR * (0.6 + 0.4 * ((ti % 3) / 2));
          bubbles.push({ ...t, x: hubX + Math.cos(a) * rr, y: hubY + Math.sin(a) * rr, r: rOf(t.value), hubX, hubY });
        });
      });
    }
    return { bubbles, hubs, cx, cy };
  }, [trades, W, H, layout]);

  const curve = (x1, y1, x2, y2) => { const mx = (x1 + x2) / 2, my = (y1 + y2) / 2; const dx = x2 - x1, dy = y2 - y1; const cxx = mx - dy * 0.18, cyy = my + dx * 0.18; return `M ${x1} ${y1} Q ${cxx} ${cyy} ${x2} ${y2}`; };
  const toggle = (id, lbl) => (
    <button key={id} onClick={() => setLayout(id)} style={{ padding: "4px 10px", borderRadius: 6, border: `1px solid ${layout === id ? T.accent : T.border}`, background: layout === id ? T.accentDim : "transparent", color: layout === id ? T.accent : T.textDim, fontFamily: T.fontMono, fontSize: 10, fontWeight: 700, cursor: "pointer" }}>{lbl}</button>
  );

  return (
    <div style={card(T)}>
      {chartHead(T, "Trade cluster network", `${stats.total} trades · ${stats.winners} profit · ${stats.losers} loss · bubble = value`,
        <div style={{ display: "flex", gap: 6 }}>{toggle("force", "Force")}{toggle("grid", "Grid")}</div>)}
      <div ref={ref} style={{ position: "relative", width: "100%" }}>
        {W > 0 && (
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: "block", maxWidth: "100%" }} onMouseLeave={() => setHover(null)}>
            <GlowDefs id="net" T={T} />
            {layout !== "grid" && nodes.hubs.map((h) => (
              <path key={`hc-${h.sym}`} d={curve(nodes.cx, nodes.cy, h.x, h.y)} fill="none" stroke={T.accent} strokeWidth="1.2" opacity="0.28" />
            ))}
            {nodes.bubbles.map((b) => (
              <path key={`bc-${b.id}`} d={curve(b.hubX, b.hubY, b.x, b.y)} fill="none" stroke={b.pnl >= 0 ? T.success : T.danger} strokeWidth="1" opacity="0.22" />
            ))}
            <g>
              <circle cx={nodes.cx} cy={nodes.cy} r={22} fill={T.card} stroke={T.accent} strokeWidth="1.5" filter="url(#net-glow)" />
              <text x={nodes.cx} y={nodes.cy + 4} textAnchor="middle" fontSize="12" fill={T.accent} fontFamily={T.fontMono}>◉</text>
              <text x={nodes.cx} y={nodes.cy + 38} textAnchor="middle" fontSize="10" fill={T.textDim} fontFamily={T.fontMono}>Market Feed</text>
            </g>
            {layout !== "grid" && nodes.hubs.map((h) => (
              <text key={`ht-${h.sym}`} x={h.x} y={h.y - 1} textAnchor="middle" fontSize="9.5" fill={T.textMuted} fontFamily={T.fontMono} opacity="0.65">{h.sym}</text>
            ))}
            {nodes.bubbles.map((b) => {
              const col = b.pnl >= 0 ? T.success : T.danger;
              const big = b.r >= 26;
              return (
                <g key={b.id} style={{ cursor: "pointer" }}
                  onMouseMove={(e) => { const r = ref.current.getBoundingClientRect(); setHover({ x: e.clientX - r.left, y: e.clientY - r.top, t: b }); }}
                  onMouseLeave={() => setHover(null)}>
                  <circle cx={b.x} cy={b.y} r={b.r} fill={`url(#net-${b.pnl >= 0 ? "win" : "loss"})`} stroke={col} strokeWidth={b.status === "open" ? 2 : 1.3} filter="url(#net-glow)" opacity={b.status === "closed" ? 0.9 : 1} />
                  {big && <text x={b.x} y={b.y - 3} textAnchor="middle" fontSize="10.5" fontWeight="700" fill={T.text} fontFamily={T.fontMono}>{abbr(b.value)}</text>}
                  {big ? <text x={b.x} y={b.y + 10} textAnchor="middle" fontSize="9" fill={col} fontFamily={T.fontMono}>{pctTxt(b.pnlPct)}</text>
                       : <text x={b.x} y={b.y + 3} textAnchor="middle" fontSize="8.5" fontWeight="700" fill={T.text} fontFamily={T.fontMono}>{abbr(b.value)}</text>}
                </g>
              );
            })}
          </svg>
        )}
        <HoverCard T={T} hover={hover} containerW={W} />
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// 2) FLOW — traces fan from 0% entry baseline across days held; dip detection
// ════════════════════════════════════════════════════════════════════════════
function FlowChart({ T, trades }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const DIP = -25;
  const W = w || 900;
  const H = w < 620 ? 320 : 380;
  const padL = 52, padR = 92, padT = 22, padB = 30;
  const maxDays = Math.max(10, ...trades.map((t) => t.days || 1));

  const yOf = (v) => padT + ((100 - clamp(v, -100, 100)) / 200) * (H - padT - padB);
  const lines = useMemo(() => {
    if (!trades.length || !W) return [];
    const x = (d) => padL + (d / maxDays) * (W - padL - padR);
    return trades.map((t, idx) => {
      const days = t.days || Math.max(2, (idx % 10) + 3);
      const end = clamp(t.pnlPct, -100, 100);
      const seed = (t.id.charCodeAt(t.id.length - 1) || idx) % 7;
      const steps = 8; const pts = [];
      for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const amp = Math.min(14, Math.abs(end) * 0.18 + 4) * (1 - f) * (f > 0 ? 1 : 0);
        const wob = Math.sin(f * Math.PI * (2 + seed * 0.4) + seed) * amp;
        pts.push([x(f * days), yOf(end * easeIO(f) + wob)]);
      }
      return { t, d: smoothPath(pts), end, endX: pts[pts.length - 1][0], endY: pts[pts.length - 1][1], isDip: end <= DIP, col: end >= 0 ? T.success : T.danger };
    });
  }, [trades, W, H, maxDays]);

  const dayTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(f * maxDays));
  return (
    <div style={card(T)}>
      {chartHead(T, "Trading flow — position tracker & dip detector", `${trades.length} positions · entry 0% → current · dips below ${DIP}% flagged`)}
      <div ref={ref} style={{ position: "relative", width: "100%" }}>
        {W > 0 && (
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: "block", maxWidth: "100%" }} onMouseLeave={() => setHover(null)}>
            <GlowDefs id="flow" T={T} />
            {[100, 50, 0, -50, -100].map((v) => (
              <g key={v}>
                <line x1={padL} y1={yOf(v)} x2={W - padR} y2={yOf(v)} stroke={v === 0 ? T.borderActive : T.border} strokeWidth="1" strokeDasharray={v === 0 ? "none" : "3 5"} />
                <text x={padL - 8} y={yOf(v) + 3} textAnchor="end" fontSize="9.5" fill={v === 0 ? T.textDim : T.textMuted} fontFamily={T.fontMono}>{v > 0 ? "+" : ""}{v}%</text>
              </g>
            ))}
            <text x={W - padR + 6} y={yOf(100) + 3} fontSize="9" fill={T.success} fontFamily={T.fontMono}>PROFIT</text>
            <text x={W - padR + 6} y={yOf(0) + 3} fontSize="9" fill={T.textDim} fontFamily={T.fontMono}>EVEN</text>
            <text x={W - padR + 6} y={yOf(-100) + 3} fontSize="9" fill={T.danger} fontFamily={T.fontMono}>LOSS</text>
            <line x1={padL} y1={yOf(DIP)} x2={W - padR} y2={yOf(DIP)} stroke={T.warn} strokeWidth="1" strokeDasharray="2 4" opacity="0.55" />
            {dayTicks.map((d, i) => <text key={i} x={padL + (d / maxDays) * (W - padL - padR)} y={H - 8} textAnchor="middle" fontSize="9" fill={T.textMuted} fontFamily={T.fontMono}>D{d}</text>)}
            {lines.map((ln) => (
              <g key={ln.t.id} style={{ cursor: "pointer" }}
                onMouseMove={(e) => { const r = ref.current.getBoundingClientRect(); setHover({ x: e.clientX - r.left, y: e.clientY - r.top, t: ln.t }); }}
                onMouseLeave={() => setHover(null)}>
                <path d={ln.d} fill="none" stroke={ln.col} strokeWidth="4" opacity="0.18" filter="url(#flow-glow)" />
                <path d={ln.d} fill="none" stroke={ln.col} strokeWidth="1.8" opacity="0.9" />
                {ln.isDip && <circle cx={ln.endX} cy={ln.endY} r="9" fill="none" stroke={T.warn} strokeWidth="1.5" opacity="0.8" />}
                <circle cx={ln.endX} cy={ln.endY} r="4.5" fill={ln.col} stroke={T.surface} strokeWidth="1" />
                <text x={ln.endX + 9} y={ln.endY + 3.5} fontSize="11" fontWeight="700" fill={ln.col} fontFamily={T.fontMono}>{pctTxt(ln.end)}</text>
              </g>
            ))}
          </svg>
        )}
        <HoverCard T={T} hover={hover} containerW={W} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6 }}>
        <span style={{ color: T.textMuted, fontSize: 10, fontFamily: T.fontMono }}>DAYS HELD / TRADE DURATION</span>
        {lines.some((l) => l.isDip) && <span style={{ color: T.warn, fontSize: 11, fontFamily: T.fontMono }}>⚡ Dip alerts: {lines.filter((l) => l.isDip).map((l) => l.t.label).join(", ")}</span>}
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// 3) LANES — A–Z vertical lanes; curved trace 0% baseline → current per symbol
// ════════════════════════════════════════════════════════════════════════════
function LanesChart({ T, trades }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const W = w || 900;
  const bySym = useMemo(() => { const m = {}; for (const t of trades) (m[t.sym] ||= []).push(t); return m; }, [trades]);
  const syms = useMemo(() => Object.keys(bySym).sort(), [bySym]);
  const laneW = clamp(W / Math.max(1, syms.length), 54, 150);
  const svgW = Math.max(W, syms.length * laneW);
  const H = w < 620 ? 380 : 440;
  const padT = 26, padB = 34;
  const yMid = padT + (H - padT - padB) / 2;
  const y = (v) => padT + ((100 - clamp(v, -100, 100)) / 200) * (H - padT - padB);
  const chips = syms.map((s) => { const sum = bySym[s].reduce((a, t) => a + t.pnl, 0); const pctAvg = bySym[s].reduce((a, t) => a + t.pnlPct, 0) / bySym[s].length; return { s, up: sum >= 0, pctAvg }; });

  return (
    <div style={card(T)}>
      {chartHead(T, "Vertical performance lanes (A–Z)", `${syms.length} symbols · trace from 0% entry → current · ▲/▼ momentum`)}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
        {chips.map((c) => (
          <span key={c.s} style={{ display: "inline-flex", gap: 6, alignItems: "baseline", border: `1px solid ${T.border}`, background: T.card, borderRadius: 6, padding: "3px 8px", fontSize: 10.5, fontFamily: T.fontMono }}>
            <b style={{ color: T.text }}>{c.s}</b><span style={{ color: c.up ? T.success : T.danger }}>{pctTxt(c.pctAvg)}</span>
          </span>
        ))}
      </div>
      <div ref={ref} style={{ position: "relative", width: "100%", overflowX: svgW > W ? "auto" : "visible" }}>
        {W > 0 && (
          <svg width={svgW} height={H} viewBox={`0 0 ${svgW} ${H}`} style={{ display: "block" }} onMouseLeave={() => setHover(null)}>
            <GlowDefs id="lane" T={T} />
            <line x1={0} y1={yMid} x2={svgW} y2={yMid} stroke={T.borderActive} strokeWidth="1" strokeDasharray="3 5" />
            <text x={4} y={padT + 3} fontSize="9" fill={T.success} fontFamily={T.fontMono}>+100%</text>
            <text x={4} y={yMid - 4} fontSize="9" fill={T.textDim} fontFamily={T.fontMono}>0%</text>
            <text x={4} y={H - padB + 10} fontSize="9" fill={T.danger} fontFamily={T.fontMono}>−100%</text>
            {syms.map((sym, i) => {
              const cx = i * laneW + laneW / 2;
              const list = bySym[sym];
              const sum = list.reduce((a, t) => a + t.pnl, 0);
              return (
                <g key={sym}>
                  {i > 0 && <line x1={i * laneW} y1={padT - 6} x2={i * laneW} y2={H - padB + 8} stroke={T.border} strokeWidth="1" opacity="0.35" />}
                  {list.map((t, ti) => {
                    const drift = ((ti % 3) - 1) * Math.min(16, laneW / 5);
                    const x0 = cx - drift * 0.4, x1 = cx + drift;
                    const yEnd = y(t.pnlPct);
                    const pts = [[x0, yMid], [cx + drift * 0.5, (yMid + yEnd) / 2 + (t.pnlPct >= 0 ? -6 : 6)], [x1, yEnd]];
                    const col = t.pnl >= 0 ? T.success : T.danger;
                    return (
                      <g key={t.id} style={{ cursor: "pointer" }}
                        onMouseMove={(e) => { const r = ref.current.getBoundingClientRect(); setHover({ x: e.clientX - r.left, y: e.clientY - r.top, t }); }}
                        onMouseLeave={() => setHover(null)}>
                        <path d={smoothPath(pts)} fill="none" stroke={col} strokeWidth="5" opacity="0.16" filter="url(#lane-glow)" />
                        <path d={smoothPath(pts)} fill="none" stroke={col} strokeWidth="2" opacity="0.9" />
                        <circle cx={x0} cy={yMid} r="3" fill={T.textMuted} />
                        <circle cx={x1} cy={yEnd} r="5.5" fill={col} stroke={T.surface} strokeWidth="1" filter="url(#lane-glow)" />
                      </g>
                    );
                  })}
                  <text x={cx} y={padT - 12} textAnchor="middle" fontSize="12" fontWeight="700" fill={sum >= 0 ? T.success : T.danger} fontFamily={T.fontMono}>{sum >= 0 ? "▲" : "▼"}</text>
                  <text x={cx} y={H - padB + 24} textAnchor="middle" fontSize="10" fontWeight="700" fill={T.text} fontFamily={T.fontMono}>{sym}</text>
                </g>
              );
            })}
          </svg>
        )}
        <HoverCard T={T} hover={hover} containerW={W} />
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// 4) LEVELS — per trade: purchase baseline, lifetime high, last-5-day range bar,
//    and a green/red current-value dot (vs what you paid). All % vs entry value.
// ════════════════════════════════════════════════════════════════════════════
function levelsFor(t, hist, metric) {
  // Current P&L% is the trade's resolved (Data-metric) P&L — same thing the dot
  // color keys off, so green/red always matches whether you're actually up.
  const currentPct = t.pnlPct;
  const start = t.openedMs || 0, end = t.closedMs || now;
  const pts = (hist[t.sym] || []).filter((p) => p.t >= start && p.t <= end && p.c > 0);
  const series = pts.map((p) => valuePctMetric(t.lv, p.c, p.t, metric)).filter((v) => v != null);
  series.push(currentPct);
  const highPct = Math.max(0, ...series);
  const lowPct = Math.min(0, ...series);
  const last5 = series.slice(-5);
  return { currentPct, highPct, lowPct, last5, hasHist: pts.length > 0 };
}
function LevelsChart({ T, trades, hist, metric = "all", onViewSource, initialFocusId = null }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const [focusId, setFocusId] = useState(initialFocusId);
  const W = w || 900;
  const rows = useMemo(() => trades.map((t) => ({ t, ...levelsFor(t, hist, metric) })).sort((a, b) => b.currentPct - a.currentPct), [trades, hist, metric]);
  const focused = rows.find((r) => r.t.id === focusId) || null;
  const axisMax = useMemo(() => clamp(Math.max(25, ...rows.map((r) => Math.max(Math.abs(r.highPct), Math.abs(r.lowPct), Math.abs(r.currentPct)))), 25, 400), [rows]);
  const laneW = clamp(W / Math.max(1, rows.length), 60, 150);
  const svgW = Math.max(W, rows.length * laneW);
  const H = w < 620 ? 380 : 440;
  const padT = 26, padB = 34;
  const yMid = padT + (H - padT - padB) / 2;
  const y = (v) => padT + ((axisMax - clamp(v, -axisMax, axisMax)) / (2 * axisMax)) * (H - padT - padB);
  const anyHist = rows.some((r) => r.hasHist);

  return (
    <div style={card(T)}>
      {chartHead(T, "Levels — entry, lifetime high & current", `${rows.length} trades · % vs purchase · ▲ lifetime high · bar = last 5 days · dot = now`)}
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 10, color: T.textDim, fontSize: 11, fontFamily: T.fontMono }}>
        <span><span style={{ display: "inline-block", width: 10, height: 10, borderRadius: "50%", background: T.success, marginRight: 5, verticalAlign: "middle" }} />up vs buy</span>
        <span><span style={{ display: "inline-block", width: 10, height: 10, borderRadius: "50%", background: T.danger, marginRight: 5, verticalAlign: "middle" }} />down vs buy</span>
        <span>▲ lifetime high · ▬ last 5 days · — purchase (0%)</span>
        <span style={{ color: T.textMuted }}>· click a column to focus</span>
      </div>
      <div ref={ref} style={{ position: "relative", width: "100%", overflowX: svgW > W ? "auto" : "visible" }}>
        {W > 0 && (
          <svg width={svgW} height={H} viewBox={`0 0 ${svgW} ${H}`} style={{ display: "block" }} onMouseLeave={() => setHover(null)}>
            <GlowDefs id="lvl" T={T} />
            <line x1={0} y1={yMid} x2={svgW} y2={yMid} stroke={T.borderActive} strokeWidth="1" strokeDasharray="3 5" />
            <text x={4} y={yMid - 4} fontSize="9" fill={T.textDim} fontFamily={T.fontMono}>0% · buy</text>
            <text x={4} y={padT + 3} fontSize="9" fill={T.success} fontFamily={T.fontMono}>+{Math.round(axisMax)}%</text>
            <text x={4} y={H - padB + 10} fontSize="9" fill={T.danger} fontFamily={T.fontMono}>−{Math.round(axisMax)}%</text>
            {rows.map((r, i) => {
              const cx = i * laneW + laneW / 2;
              const col = r.currentPct >= 0 ? T.success : T.danger;
              const hi = y(r.highPct), lo = y(r.lowPct), cur = y(r.currentPct);
              const l5 = r.last5.length ? r.last5 : [r.currentPct];
              const l5hi = y(Math.max(...l5)), l5lo = y(Math.min(...l5));
              // ITM covered call: you must buy the call back (or be assigned). Show a
              // green-outlined, red-filled marker at the purchase line and a solid red
              // bar below = what it costs to buy it back (× premium received).
              const lv = r.t.lv;
              const itmCC = lv && lv.kind === "cc" && lv.itm;
              const buybackPct = itmCC && lv.premium > 0 ? (lv.buyback / lv.premium) * 100 : 0;
              const bbY = y(-clamp(buybackPct, 0, axisMax));
              const isFocus = focusId === r.t.id;
              const dim = focusId && !isFocus;
              return (
                <g key={r.t.id} style={{ cursor: "pointer" }} opacity={dim ? 0.22 : 1}
                  onClick={() => setFocusId(isFocus ? null : r.t.id)}
                  onMouseMove={(e) => { const b = ref.current.getBoundingClientRect(); setHover({ x: e.clientX - b.left, y: e.clientY - b.top, t: r.t }); }}
                  onMouseLeave={() => setHover(null)}>
                  {i > 0 && <line x1={i * laneW} y1={padT - 6} x2={i * laneW} y2={H - padB + 8} stroke={T.border} strokeWidth="1" opacity="0.3" />}
                  {/* focus highlight column */}
                  {isFocus && <rect x={cx - laneW / 2 + 2} y={padT - 8} width={laneW - 4} height={H - padT - padB + 16} rx={8} fill={T.accent} opacity="0.06" stroke={`${T.accent}55`} />}
                  {/* lifetime range (faint) */}
                  <line x1={cx} y1={hi} x2={cx} y2={lo} stroke={col} strokeWidth="2" opacity="0.22" />
                  {/* lifetime-high marker */}
                  <text x={cx} y={hi - 4} textAnchor="middle" fontSize="10" fill={T.success} fontFamily={T.fontMono}>▲</text>
                  {/* on-chart callouts for the focused column (if room) */}
                  {isFocus && <text x={cx + 12} y={hi + 1} fontSize="9.5" fill={T.success} fontFamily={T.fontMono}>high {pctTxt(r.highPct)}</text>}
                  {isFocus && <text x={cx + 12} y={yMid - 3} fontSize="9.5" fill={T.textDim} fontFamily={T.fontMono}>buy (0%)</text>}
                  {itmCC ? (<>
                    {/* solid red bar below the line = cost to buy it back */}
                    <rect x={cx - 6} y={yMid} width={12} height={Math.max(3, bbY - yMid)} rx={5} fill={T.danger} opacity="0.92" filter="url(#lvl-glow)" />
                    {/* buy-back marker at purchase line: green outline, red fill */}
                    <circle cx={cx} cy={yMid} r="8" fill={T.danger} stroke={T.success} strokeWidth="3" filter="url(#lvl-glow)" />
                    <text x={cx} y={bbY + 16} textAnchor="middle" fontSize="10" fontWeight="700" fill={T.danger} fontFamily={T.fontMono}>buy back {Math.round(buybackPct)}%</text>
                  </>) : (<>
                    {/* last-5-day range bar */}
                    <rect x={cx - 7} y={Math.min(l5hi, l5lo)} width={14} height={Math.max(3, Math.abs(l5lo - l5hi))} rx={4} fill={col} opacity="0.3" />
                    {/* entry tick at baseline */}
                    <line x1={cx - 8} y1={yMid} x2={cx + 8} y2={yMid} stroke={T.textMuted} strokeWidth="2" />
                    {/* current dot */}
                    <circle cx={cx} cy={cur} r="6" fill={col} stroke={T.surface} strokeWidth="1.5" filter="url(#lvl-glow)" />
                    <text x={cx} y={cur + (r.currentPct >= 0 ? -11 : 18)} textAnchor="middle" fontSize="10" fontWeight="700" fill={col} fontFamily={T.fontMono}>{pctTxt(r.currentPct)}</text>
                  </>)}
                  <text x={cx} y={H - padB + 24} textAnchor="middle" fontSize="10" fontWeight="700" fill={T.text} fontFamily={T.fontMono}>{r.t.sym}</text>
                </g>
              );
            })}
          </svg>
        )}
        <HoverCard T={T} hover={hover} containerW={W} />
      </div>
      {focused && <FocusCallout T={T} r={focused} onClose={() => setFocusId(null)} onViewSource={onViewSource} />}
      {!anyHist && <p style={{ margin: "8px 0 0", color: T.textMuted, fontSize: 11, fontFamily: T.fontMono }}>Lifetime high / last-5-day use daily price history; showing entry → current until history loads.</p>}
    </div>
  );
}

// Focused-trade callout: all the key numbers + a link into the working trade.
function FocusCallout({ T, r, onClose, onViewSource }) {
  const t = r.t, lv = t.lv;
  const col = t.pnl >= 0 ? T.success : T.danger;
  const itmCC = lv && lv.kind === "cc" && lv.itm;
  const buybackPct = itmCC && lv.premium > 0 ? (lv.buyback / lv.premium) * 100 : 0;
  const l5 = r.last5.length ? r.last5 : [r.currentPct];
  const stat = (k, v, c) => (
    <div style={{ display: "grid", gap: 2, minWidth: 0 }}>
      <span style={{ color: T.textMuted, fontSize: 9.5, fontWeight: 700, letterSpacing: 0.8, fontFamily: T.fontMono }}>{k}</span>
      <span style={{ color: c || T.text, fontSize: 14, fontWeight: 700, fontFamily: T.fontMono }}>{v}</span>
    </div>
  );
  const dest = t.kind === "opt" ? "Options" : "Working 2";
  return (
    <div style={{ marginTop: 14, borderRadius: 10, border: `1px solid ${col}55`, background: T.surface, padding: 14, boxShadow: `0 0 0 1px ${col}18` }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 10 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
          <h4 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontSize: 16, fontWeight: 800 }}>{t.sym}</h4>
          <span style={{ color: T.textDim, fontSize: 12, fontFamily: T.fontMono }}>{t.type} · {t.status === "open" ? "ACTIVE" : "CLOSED"}{t.acct ? ` · ··${t.acct}` : ""}</span>
        </div>
        <button onClick={onClose} aria-label="Close focus" style={{ border: `1px solid ${T.border}`, background: "transparent", color: T.textDim, borderRadius: 6, padding: "3px 9px", fontFamily: T.fontMono, fontSize: 11, cursor: "pointer" }}>✕ Close</button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(100px, 1fr))", gap: 12 }}>
        {stat("CURRENT", pctTxt(r.currentPct), col)}
        {stat("P&L", signed(t.pnl), col)}
        {stat("LIFETIME HIGH", pctTxt(r.highPct), T.success)}
        {stat("LAST 5-DAY", `${pctTxt(Math.min(...l5))} → ${pctTxt(Math.max(...l5))}`)}
        {stat("VALUE", abbr(t.value))}
        {t.days != null && stat("HELD", `${t.days}d`)}
        {t.status === "open" && t.dte != null && stat("DTE", `${t.dte}d`)}
        {itmCC && stat("BUY BACK", `${Math.round(buybackPct)}%`, T.danger)}
      </div>
      {itmCC && <p style={{ margin: "10px 0 0", color: T.danger, fontSize: 11.5, fontFamily: T.fontMono, lineHeight: 1.5 }}>⚠ In the money — you'd pay ~{Math.round(buybackPct)}% of the premium received to buy the call back, or let the shares be called away.</p>}
      {onViewSource && (
        <div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end" }}>
          <button onClick={() => onViewSource(t)} style={{ border: `1px solid ${T.accent}`, background: T.accent, color: "#0A0A0A", borderRadius: 8, padding: "8px 14px", fontFamily: T.fontMono, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>View source in {dest} →</button>
        </div>
      )}
    </div>
  );
}

// ── empty state ───────────────────────────────────────────────────────────────
function Empty({ T }) {
  return (
    <div style={{ ...card(T), textAlign: "center", padding: "48px 20px" }}>
      <div style={{ fontSize: 40, marginBottom: 12 }}>📈</div>
      <div style={{ color: T.text, fontFamily: T.fontDisplay, fontSize: 16, marginBottom: 6 }}>No trades to chart yet</div>
      <div style={{ color: T.textDim, fontSize: 13 }}>Add covered calls or options (working or closed) and they'll appear here across all three charts.</div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Shell — quick-switch sub-nav + "View all"
// ════════════════════════════════════════════════════════════════════════════
const VIEWS = [{ id: "levels", label: "Levels" }, { id: "network", label: "Network" }, { id: "flow", label: "Flow" }, { id: "lanes", label: "Lanes" }, { id: "all", label: "View all" }];

export default function ChartsView({ onViewSource }) {
  const { T, isMobile } = useTheme();
  const { positions: ccPos, closed: ccClosed, loading: ccLoading } = usePositions();
  const { positions: optPos, closed: optClosed, loading: optLoading } = useOptionPositions();
  const { live: ccLive } = useLivePortfolio(ccPos);
  const { live: optLive } = useOptionLive(optPos);
  const { accounts: brokerAccts } = useBrokerConnection();

  const trades = useMemo(() => {
    // Combined multi-leg option positions get their strategy name (Iron condor,
    // Call vertical, …); single legs fall back to Buy/Sell Put/Call.
    const gmap = {};
    try { for (const g of groupIntoStrategies(optPos || [])) { if (g.multiLeg) for (const l of g.legs) gmap[l.id] = titleCase(g.strategy); } } catch { /* ignore */ }
    const out = [];
    (ccPos || []).forEach((p) => out.push(ccOpenTrade(p, ccLive || {})));
    (ccClosed || []).forEach((r, i) => out.push(ccClosedTrade(r, i)));
    (optPos || []).forEach((p) => out.push(optOpenTrade(p, optLive || {}, gmap[p.id])));
    (optClosed || []).forEach((r, i) => out.push(optClosedTrade(r, i)));
    return out.filter((t) => t.sym && Number.isFinite(t.pnl));
  }, [ccPos, ccClosed, optPos, optClosed, ccLive, optLive]);

  // Daily price history per symbol — powers the Levels chart (lifetime high,
  // last-5-day range). Fetched once per symbol, deduped, best-effort.
  const [hist, setHist] = useState({});
  const symKey = useMemo(() => [...new Set(trades.map((t) => t.sym))].sort().join(","), [trades]);
  useEffect(() => {
    const syms = symKey ? symKey.split(",") : [];
    const need = syms.filter((s) => s && !hist[s]);
    if (!need.length) return;
    let cancelled = false;
    Promise.all(need.map((s) => getPriceHistory(s, "6M").then((r) => [s, r?.points || []]).catch(() => [s, []])))
      .then((pairs) => { if (!cancelled) setHist((h) => { const n = { ...h }; for (const [s, pts] of pairs) n[s] = pts; return n; }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symKey]);

  return <ChartsBoard T={T} isMobile={isMobile} trades={trades} loading={ccLoading || optLoading} brokerAccts={brokerAccts} hist={hist} onViewSource={onViewSource} />;
}

// Presentational board (filters + view switching + charts) — data-free so it can
// be rendered/verified with any trade array.
export function ChartsBoard({ T, isMobile, trades, loading, brokerAccts, hist = {}, initial, onViewSource }) {
  const [view, setView] = useState(initial?.view ?? "levels");  // Levels is the default landing chart
  const [acctF, setAcctF] = useState(initial?.acct ?? "all");  // all | <acct tag>
  const [activityF, setActivityF] = useState(initial?.activity ?? "all");  // all | working | closed
  const [typeF, setTypeF] = useState(initial?.type ?? "all");  // all | <trade type, e.g. "Covered Call" | "Iron Condor">

  const [yearF, setYearF] = useState(initial?.year ?? "all");  // all | <year>
  const [dataF, setDataF] = useState(initial?.data ?? "all");  // all (premium+stock) | premium | stock
  const [profitF, setProfitF] = useState(initial?.profit ?? "all");  // all | profit | loss

  // Saved FILTER presets ("views"), persisted to localStorage. A view is just a
  // filter combination — it's independent of the chart type, so the same view
  // stays applied/selected across Levels / Network / Flow / Lanes. Seeded with a
  // "Working orders" example (Activity = Working, Data = Premium).
  const [savedViews, setSavedViews] = useState(() => {
    try { const s = JSON.parse(localStorage.getItem("cc:chartViews")); if (Array.isArray(s)) return s; } catch { /* ignore */ }
    return [{ id: "working-orders", name: "Working orders", acct: "all", activity: "working", type: "all", year: "all", data: "premium", profit: "all" }];
  });
  useEffect(() => { try { localStorage.setItem("cc:chartViews", JSON.stringify(savedViews)); } catch { /* ignore */ } }, [savedViews]);
  const applyView = (v) => { setAcctF(v.acct ?? "all"); setActivityF(v.activity ?? "all"); setTypeF(v.type ?? "all"); setYearF(v.year ?? "all"); setDataF(v.data ?? "all"); setProfitF(v.profit ?? "all"); };
  const saveView = (name) => {
    const nm = String(name || "").trim();
    if (!nm) return;
    const v = { id: `v-${Date.now()}`, name: nm, acct: acctF, activity: activityF, type: typeF, year: yearF, data: dataF, profit: profitF };
    setSavedViews((prev) => [...prev.filter((x) => x.name.toLowerCase() !== nm.toLowerCase()), v]);
  };
  const removeView = (id) => setSavedViews((prev) => prev.filter((x) => x.id !== id));
  const activeView = savedViews.find((v) => (v.acct ?? "all") === acctF && (v.activity ?? "all") === activityF && (v.type ?? "all") === typeF && (v.year ?? "all") === yearF && (v.data ?? "all") === dataF && (v.profit ?? "all") === profitF);
  const acctLabel = (tag) => { const a = (brokerAccts || []).find((x) => String(x.accountId || "").slice(-4) === tag); return a?.label || `··${tag}`; };

  // Filter option lists come from ALL trades (so they don't vanish while filtering).
  const accounts = useMemo(() => [...new Set(trades.map((t) => t.acct).filter(Boolean))].sort(), [trades]);
  const years = useMemo(() => [...new Set(trades.map((t) => t.year).filter(Boolean))].sort((a, b) => b - a), [trades]);
  const types = useMemo(() => [...new Set(trades.map((t) => t.type).filter(Boolean))].sort(), [trades]);

  const shown = useMemo(() => trades
    .filter((t) => {
      if (yearF !== "all" && String(t.year) !== yearF) return false;
      if (activityF === "working" && t.status !== "open") return false;
      if (activityF === "closed" && t.status !== "closed") return false;
      if (acctF !== "all" && t.acct !== acctF) return false;
      if (typeF !== "all" && t.type !== typeF) return false;
      if (dataF === "stock" && !t.hasStock) return false;  // only trades with a stock leg
      return true;
    })
    // Re-point pnl/pnlPct/value to the chosen P&L component so every chart follows
    // it (incl. bubble size — Premium shows the premium amount, not stock notional).
    .map((t) => (dataF === "all" ? t : { ...t, pnl: t.comp[dataF].pnl, pnlPct: t.comp[dataF].pct, value: t.comp[dataF].value }))
    // Profit/loss filter keys off the resolved (metric-selected) P&L.
    .filter((t) => (profitF === "profit" ? t.pnl > 0 : profitF === "loss" ? t.pnl < 0 : true)),
  [trades, acctF, activityF, typeF, yearF, dataF, profitF]);

  const stats = useMemo(() => {
    const net = shown.reduce((a, t) => a + t.pnl, 0);
    const winners = shown.filter((t) => t.pnl > 0).length;
    const open = shown.filter((t) => t.status === "open").length;
    const value = shown.reduce((a, t) => a + (t.value || 0), 0);
    return { net, winners, losers: shown.length - winners, open, closed: shown.length - open, total: shown.length, value };
  }, [shown]);

  const btn = (active) => ({ padding: isMobile ? "7px 12px" : "8px 16px", borderRadius: 8, border: `1px solid ${active ? T.accent : T.border}`, cursor: "pointer", background: active ? T.accent : "transparent", color: active ? "#0A0A0A" : T.textDim, fontFamily: T.fontMono, fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" });
  const fbtn = (active) => ({ padding: "5px 11px", borderRadius: 7, border: `1px solid ${active ? T.accent : T.border}`, cursor: "pointer", background: active ? T.accentDim : "transparent", color: active ? T.accent : T.textDim, fontFamily: T.fontMono, fontSize: 11, fontWeight: 700, whiteSpace: "nowrap" });

  const acctOpts = [{ id: "all", label: "All" }, ...accounts.map((a) => ({ id: a, label: acctLabel(a) }))];
  const activityOpts = [{ id: "all", label: "All" }, { id: "working", label: "Working" }, { id: "closed", label: "Closed" }];
  const typeOpts = [{ id: "all", label: "All" }, ...types.map((ty) => ({ id: ty, label: ty }))];
  const yearOpts = [{ id: "all", label: "All" }, ...years.map((y) => ({ id: String(y), label: String(y) }))];
  const dataOpts = [{ id: "all", label: "All" }, { id: "premium", label: "Premium" }, { id: "stock", label: "Stock" }];
  const profitOpts = [{ id: "all", label: "All" }, { id: "profit", label: "Profit" }, { id: "loss", label: "Loss" }];

  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", display: "grid", gap: 16, fontVariantNumeric: "tabular-nums" }}>
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div style={{ display: "grid", gap: 3 }}>
          <h1 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontWeight: 800, fontSize: isMobile ? 26 : 32 }}>Charts</h1>
          <p style={{ margin: 0, color: T.textDim, fontSize: 13 }}>Every trading position — covered calls & options, working & closed.</p>
        </div>
        {!loading && trades.length > 0 && (
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            <Stat T={T} label="TOTAL VALUE" value={abbr(stats.value)} color={T.text} />
            <Stat T={T} label="NET P&L" value={signed(stats.net)} color={stats.net >= 0 ? T.success : T.danger} />
            <Stat T={T} label="ACTIVE" value={`${stats.open}`} color={T.accent} />
            <Stat T={T} label="W / L" value={`${stats.winners} / ${stats.losers}`} color={T.textDim} />
          </div>
        )}
      </header>

      <div role="tablist" aria-label="Chart views" style={{ display: "flex", gap: 8, flexWrap: "wrap", background: T.surface, border: `1px solid ${T.border}`, borderRadius: 12, padding: 6 }}>
        {VIEWS.map((v) => <button key={v.id} role="tab" aria-selected={view === v.id} onClick={() => setView(v.id)} style={btn(view === v.id)}>{v.label}</button>)}
      </div>

      {/* Filters: Type (All / Working / Closed / per-account) + Year — dropdowns */}
      {!loading && trades.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", padding: "10px 12px", background: T.surface, border: `1px solid ${T.border}`, borderRadius: 12 }}>
          <ViewsMenu T={T} views={savedViews} activeName={activeView?.name} onApply={applyView} onSave={saveView} onRemove={removeView} />
          <div style={{ width: 1, alignSelf: "stretch", background: T.border, margin: "0 2px" }} />
          <Dropdown T={T} label="ACCOUNT" value={acctF} options={acctOpts} onChange={setAcctF} />
          <Dropdown T={T} label="ACTIVITY" value={activityF} options={activityOpts} onChange={setActivityF} />
          <Dropdown T={T} label="TYPE" value={typeF} options={typeOpts} onChange={setTypeF} />
          <Dropdown T={T} label="YEAR" value={yearF} options={yearOpts} onChange={setYearF} />
          <Dropdown T={T} label="DATA" value={dataF} options={dataOpts} onChange={setDataF} />
          <Dropdown T={T} label="PROFIT" value={profitF} options={profitOpts} onChange={setProfitF} />
          {(acctF !== "all" || activityF !== "all" || typeF !== "all" || yearF !== "all" || dataF !== "all" || profitF !== "all") && (
            <button onClick={() => { setAcctF("all"); setActivityF("all"); setTypeF("all"); setYearF("all"); setDataF("all"); setProfitF("all"); }} style={{ padding: "6px 10px", borderRadius: 7, border: `1px solid ${T.border}`, background: "transparent", color: T.textDim, fontFamily: T.fontMono, fontSize: 11, cursor: "pointer" }}>Clear</button>
          )}
          <span style={{ marginLeft: "auto", color: T.textDim, fontSize: 11, fontFamily: T.fontMono }}>{shown.length} of {trades.length} trades</span>
        </div>
      )}

      {loading ? (
        <div style={{ ...card(T), color: T.textDim }}>Loading trades…</div>
      ) : trades.length === 0 ? (
        <Empty T={T} />
      ) : shown.length === 0 ? (
        <div style={{ ...card(T), textAlign: "center", padding: "40px 20px" }}>
          <div style={{ color: T.text, fontFamily: T.fontDisplay, fontSize: 15, marginBottom: 6 }}>No trades match these filters</div>
          <button onClick={() => { setTypeF("all"); setYearF("all"); }} style={{ ...fbtn(false), marginTop: 6 }}>Clear filters</button>
        </div>
      ) : view === "all" ? (
        <div style={{ display: "grid", gap: 16 }}>
          <NetworkChart T={T} trades={shown} stats={stats} />
          <FlowChart T={T} trades={shown} />
          <LanesChart T={T} trades={shown} />
          <LevelsChart T={T} trades={shown} hist={hist} metric={dataF} onViewSource={onViewSource} />
        </div>
      ) : view === "network" ? <NetworkChart T={T} trades={shown} stats={stats} />
        : view === "flow" ? <FlowChart T={T} trades={shown} />
        : view === "lanes" ? <LanesChart T={T} trades={shown} />
        : <LevelsChart T={T} trades={shown} hist={hist} metric={dataF} onViewSource={onViewSource} />}
    </div>
  );
}

function Stat({ T, label, value, color }) {
  return (
    <div style={{ display: "grid", gap: 2 }}>
      <span style={{ color: T.textMuted, fontSize: 10, fontWeight: 700, letterSpacing: 1, fontFamily: T.fontMono }}>{label}</span>
      <span style={{ color: color || T.text, fontSize: 18, fontWeight: 800, fontFamily: T.fontMono }}>{value}</span>
    </div>
  );
}

// Saved views menu — apply / add / remove named filter+chart presets.
function ViewsMenu({ T, views, activeName, onApply, onSave, onRemove }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const commit = () => { if (name.trim()) { onSave(name); setName(""); setOpen(false); } };
  return (
    <div style={{ position: "relative" }}>
      <button onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open}
        style={{ display: "inline-flex", alignItems: "center", gap: 10, justifyContent: "space-between", minWidth: 150, padding: "8px 12px", borderRadius: 8, border: `1px solid ${open || activeName ? T.accent : T.border}`, background: activeName ? T.accentDim : T.card, cursor: "pointer", fontFamily: T.fontMono }}>
        <span style={{ display: "inline-flex", alignItems: "baseline", gap: 7, minWidth: 0 }}>
          <span style={{ color: T.textMuted, fontSize: 10, fontWeight: 700, letterSpacing: 1 }}>VIEW</span>
          <span style={{ color: activeName ? T.accent : T.text, fontSize: 12.5, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{activeName || "Custom"}</span>
        </span>
        <span style={{ color: T.textDim, fontSize: 10, transform: open ? "rotate(180deg)" : "none", transition: "transform .15s" }}>▾</span>
      </button>
      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 40 }} />
          <div role="listbox" style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, zIndex: 41, minWidth: 240, maxHeight: 340, overflowY: "auto", background: T.surface, border: `1px solid ${T.borderActive}`, borderRadius: 10, padding: 6, boxShadow: "0 16px 44px rgba(0,0,0,0.6)" }}>
            <div style={{ color: T.textMuted, fontSize: 9.5, fontWeight: 700, letterSpacing: 1, fontFamily: T.fontMono, padding: "2px 6px 6px" }}>SAVED VIEWS</div>
            {views.length === 0 && <div style={{ color: T.textDim, fontSize: 12, fontFamily: T.fontMono, padding: "4px 6px 8px" }}>None yet — save the current filters below.</div>}
            {views.map((v) => (
              <div key={v.id} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button onClick={() => { onApply(v); setOpen(false); }} style={{ flex: 1, textAlign: "left", background: activeName === v.name ? T.accentDim : "transparent", color: activeName === v.name ? T.accent : T.text, border: "none", borderRadius: 7, padding: "8px 10px", fontFamily: T.fontMono, fontSize: 12, fontWeight: activeName === v.name ? 700 : 500, cursor: "pointer" }}>{v.name}</button>
                <button onClick={() => onRemove(v.id)} aria-label={`Remove ${v.name}`} title="Remove view" style={{ border: "none", background: "transparent", color: T.textDim, cursor: "pointer", fontSize: 12, padding: "6px 8px" }}>✕</button>
              </div>
            ))}
            <div style={{ height: 1, background: T.border, margin: "6px 2px" }} />
            <div style={{ display: "flex", gap: 6, padding: "2px 2px 2px" }}>
              <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} placeholder="Save current as…"
                style={{ flex: 1, minWidth: 0, boxSizing: "border-box", minHeight: 32, padding: "0 10px", border: `1px solid ${T.border}`, borderRadius: 7, background: T.inputBg || T.card, color: T.text, fontFamily: T.fontMono, fontSize: 12 }} />
              <button onClick={commit} disabled={!name.trim()} style={{ border: `1px solid ${T.accent}`, background: name.trim() ? T.accent : "transparent", color: name.trim() ? "#0A0A0A" : T.textDim, borderRadius: 7, padding: "0 12px", fontFamily: T.fontMono, fontSize: 12, fontWeight: 700, cursor: name.trim() ? "pointer" : "default" }}>＋ Save</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// Labeled dropdown — shows the current selection inline; opens a menu to pick.
function Dropdown({ T, label, value, options, onChange }) {
  const [open, setOpen] = useState(false);
  const cur = options.find((o) => o.id === value) || options[0];
  return (
    <div style={{ position: "relative" }}>
      <button onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open}
        style={{ display: "inline-flex", alignItems: "center", gap: 10, justifyContent: "space-between", minWidth: 160, padding: "8px 12px", borderRadius: 8, border: `1px solid ${open ? T.accent : T.border}`, background: T.card, cursor: "pointer", fontFamily: T.fontMono }}>
        <span style={{ display: "inline-flex", alignItems: "baseline", gap: 7, minWidth: 0 }}>
          <span style={{ color: T.textMuted, fontSize: 10, fontWeight: 700, letterSpacing: 1 }}>{label}</span>
          <span style={{ color: T.text, fontSize: 12.5, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cur?.label}</span>
        </span>
        <span style={{ color: T.textDim, fontSize: 10, transform: open ? "rotate(180deg)" : "none", transition: "transform .15s" }}>▾</span>
      </button>
      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 40 }} />
          <div role="listbox" style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, zIndex: 41, minWidth: 190, maxHeight: 300, overflowY: "auto", background: T.surface, border: `1px solid ${T.borderActive}`, borderRadius: 10, padding: 4, boxShadow: "0 16px 44px rgba(0,0,0,0.6)" }}>
            {options.map((o) => (
              <button key={o.id} role="option" aria-selected={o.id === value} onClick={() => { onChange(o.id); setOpen(false); }}
                style={{ display: "flex", width: "100%", boxSizing: "border-box", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "8px 10px", borderRadius: 7, border: "none", cursor: "pointer", background: o.id === value ? T.accentDim : "transparent", color: o.id === value ? T.accent : T.text, fontFamily: T.fontMono, fontSize: 12, fontWeight: o.id === value ? 700 : 500, textAlign: "left" }}>
                <span>{o.label}</span>{o.id === value && <span>✓</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
