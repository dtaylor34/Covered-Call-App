// ─── src/features/charts/ChartsView.jsx ──────────────────────────────────────
// "Charts" product — full-page trade visualizations over ALL trading positions
// (covered calls + options, working + closed). Three views, ported in spirit from
// the trading_charts_pack manifest and rebuilt on the app's real data + dark theme:
//   • Network — force-ish cluster of every trade, grouped by symbol, sized by P&L
//   • Flow    — holding-flow timeline (−100%…+100%) with dip detection
//   • Lanes   — A–Z vertical performance lanes with lateral drift + momentum tags
// Quick-switch sub-tabs pick one chart; "View all" stacks them on one page.
//
// Pure React + inline SVG (no D3 / no chart deps). Hover cards are HTML overlays.

import { useState, useMemo, useRef, useLayoutEffect, useEffect } from "react";
import { useTheme } from "../../contexts/ThemeContext";
import { usePositions } from "../../hooks/usePositions";
import { useOptionPositions } from "../../hooks/useOptionPositions";
import { useLivePortfolio } from "../../hooks/useLivePortfolio";
import { useOptionLive } from "../../hooks/useOptionLive";
import { positionCalcs } from "../../lib/coveredCallMath";
import { optionCalcs, closedOptionPnL, optType } from "../../lib/optionsMath";

// ── formatting ────────────────────────────────────────────────────────────────
const money = (v) => (v < 0 ? "−$" : "$") + Math.round(Math.abs(v || 0)).toLocaleString("en-US");
const signed = (v) => (Math.abs(v || 0) < 0.5 ? "$0" : (v > 0 ? "+" : "−") + "$" + Math.round(Math.abs(v)).toLocaleString("en-US"));
const pctTxt = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}%`;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const expMs = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(iso + "T00:00:00").getTime() : null);
const dteOf = (iso) => { const ms = expMs(iso); return ms == null ? null : Math.round((ms - Date.now()) / 86400000); };

// ── unified trade model (both products, open + closed) ───────────────────────
function ccOpenTrade(p, live) {
  const m = { ...p, ...(live[p.id] || {}) };
  const c = positionCalcs(m);
  const pnl = c.hasCostBasis ? c.close : c.kept;
  const base = (c.hasCostBasis ? Math.abs(c.shareCost) : Math.abs(c.premium)) || 1;
  return { id: `cc-${p.id}`, kind: "cc", sym: p.sym, label: `${p.sym} $${p.strike} C`, status: "open", pnl, pnlPct: (pnl / base) * 100, openedMs: p.openedAtMs || null, closedMs: null, dte: dteOf(p.expiry) };
}
function ccClosedTrade(r, i) {
  const shares = (r.contracts || 1) * 100;
  const premium = (Number(r.fillCall) || 0) * shares;
  const pnl = r.how === "bought" ? premium - (Number(r.buyback) || 0) * shares
    : r.how === "expired" ? premium
    : (Number(r.stockGain) || 0) + premium; // called away
  const base = Math.abs((Number(r.fillStock) || 0) * shares) || Math.abs(premium) || 1;
  return { id: `ccx-${r.id || i}`, kind: "cc", sym: r.sym, label: `${r.sym} $${r.strike} C`, status: "closed", pnl, pnlPct: (pnl / base) * 100, openedMs: r.openedAtMs || null, closedMs: r.closedOnMs || null, dte: null };
}
function optOpenTrade(p, live) {
  const m = { ...p, ...(live[p.id] || {}) };
  const c = optionCalcs(m);
  const t = optType(p) === "PUT" ? "P" : "C";
  return { id: `opt-${p.id}`, kind: "opt", sym: p.sym, label: `${p.sym} $${p.strike} ${t}`, status: "open", pnl: c.pl, pnlPct: c.plPct, openedMs: p.openedAtMs || null, closedMs: null, dte: dteOf(p.expiry) };
}
function optClosedTrade(r, i) {
  const c = closedOptionPnL(r);
  const base = Math.abs(c.entryVal || 0) || 1;
  const t = String(r.type || "CALL").toUpperCase() === "PUT" ? "P" : "C";
  return { id: `optx-${r.id || i}`, kind: "opt", sym: r.sym, label: `${r.sym} $${r.strike} ${t}`, status: "closed", pnl: c.pl || 0, pnlPct: c.pl != null ? (c.pl / base) * 100 : 0, openedMs: r.openedAtMs || null, closedMs: r.closedOnMs || null, dte: null };
}

// ── measure a container's pixel width (SVGs scale to it) ─────────────────────
function useWidth() {
  const ref = useRef(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const el = ref.current;
    const read = () => setW(el.clientWidth || 0);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

// ── hover tooltip card (HTML overlay) ─────────────────────────────────────────
function HoverCard({ T, hover }) {
  if (!hover) return null;
  const { x, y, t } = hover;
  return (
    <div style={{ position: "absolute", left: clamp(x + 12, 4, 10000), top: Math.max(4, y - 10), zIndex: 20, pointerEvents: "none", maxWidth: 220, background: T.surface, border: `1px solid ${T.borderActive}`, borderRadius: 8, padding: "8px 10px", boxShadow: "0 10px 30px rgba(0,0,0,0.5)" }}>
      <div style={{ color: T.text, fontFamily: T.fontMono, fontWeight: 700, fontSize: 12 }}>{t.label}</div>
      <div style={{ color: t.pnl >= 0 ? T.success : T.danger, fontFamily: T.fontMono, fontSize: 13, fontWeight: 700, marginTop: 2 }}>{signed(t.pnl)} <span style={{ color: T.textDim, fontWeight: 400 }}>· {pctTxt(t.pnlPct)}</span></div>
      <div style={{ color: T.textDim, fontSize: 11, marginTop: 2 }}>
        {t.kind === "cc" ? "Covered call" : "Option"} · {t.status}{t.status === "open" && t.dte != null ? ` · ${t.dte}d` : ""}
      </div>
    </div>
  );
}

const cardStyle = (T) => ({ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 14, padding: 16 });
const titleRow = (T) => ({ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 10 });
const h3 = (T) => ({ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontWeight: 700, fontSize: 16 });
const sub = (T) => ({ margin: 0, color: T.textMuted, fontSize: 11, fontFamily: T.fontMono });

// ════════════════════════════════════════════════════════════════════════════
// 1) NETWORK — cluster of every trade, grouped by symbol, sized by |P&L|
// ════════════════════════════════════════════════════════════════════════════
function NetworkChart({ T, trades }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const H = w < 560 ? 360 : 460;
  const W = w || 800;

  const nodes = useMemo(() => {
    if (!trades.length || !W) return [];
    const bySym = {};
    for (const t of trades) (bySym[t.sym] ||= []).push(t);
    const syms = Object.keys(bySym).sort();
    const cx = W / 2, cy = H / 2;
    const rx = W * 0.33, ry = H * 0.34;
    const maxAbs = Math.max(1, ...trades.map((t) => Math.abs(t.pnl)));
    const rOf = (pnl) => clamp(6 + 30 * Math.sqrt(Math.abs(pnl) / maxAbs), 6, 34);
    const out = [];
    syms.forEach((sym, si) => {
      const ang = syms.length === 1 ? -Math.PI / 2 : (si / syms.length) * Math.PI * 2 - Math.PI / 2;
      const hubX = syms.length === 1 ? cx : cx + Math.cos(ang) * rx;
      const hubY = syms.length === 1 ? cy : cy + Math.sin(ang) * ry;
      const list = bySym[sym];
      const ringR = clamp(18 + 9 * Math.sqrt(list.length), 20, 90);
      out.push({ hub: true, sym, x: hubX, y: hubY, count: list.length });
      list.forEach((t, ti) => {
        const a = (ti / Math.max(1, list.length)) * Math.PI * 2 + si;
        const rr = list.length === 1 ? 0 : ringR * (0.55 + 0.45 * ((ti % 3) / 2));
        out.push({ ...t, hub: false, hubX, hubY, x: hubX + Math.cos(a) * rr, y: hubY + Math.sin(a) * rr, r: rOf(t.pnl) });
      });
    });
    return out;
  }, [trades, W, H]);

  return (
    <div style={cardStyle(T)}>
      <div style={titleRow(T)}>
        <h3 style={h3(T)}>Trade cluster network</h3>
        <p style={sub(T)}>{trades.length} trades · bubble size = |P&L| · grouped by symbol</p>
      </div>
      <div ref={ref} style={{ position: "relative", width: "100%" }}>
        {W > 0 && (
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: "block", maxWidth: "100%" }} onMouseLeave={() => setHover(null)}>
            {nodes.filter((n) => !n.hub).map((n) => (
              <line key={`l-${n.id}`} x1={n.x} y1={n.y} x2={n.hubX} y2={n.hubY} stroke={T.border} strokeWidth="1" opacity="0.5" />
            ))}
            {nodes.map((n) => n.hub ? (
              <g key={`h-${n.sym}`}>
                <circle cx={n.x} cy={n.y} r={13} fill={T.card} stroke={T.borderActive} strokeWidth="1.5" />
                <text x={n.x} y={n.y - 18} textAnchor="middle" fontSize="12" fontWeight="700" fill={T.text} fontFamily={T.fontMono}>{n.sym}</text>
                <text x={n.x} y={n.y + 4} textAnchor="middle" fontSize="10" fill={T.textDim} fontFamily={T.fontMono}>{n.count}</text>
              </g>
            ) : (
              <circle key={n.id} cx={n.x} cy={n.y} r={n.r}
                fill={n.status === "closed" ? (n.pnl >= 0 ? T.success : T.danger) : "transparent"}
                stroke={n.pnl >= 0 ? T.success : T.danger} strokeWidth={n.status === "open" ? 2.5 : 1}
                fillOpacity={n.status === "closed" ? 0.75 : 1} style={{ cursor: "pointer" }}
                onMouseMove={(e) => { const b = ref.current.getBoundingClientRect(); setHover({ x: e.clientX - b.left, y: e.clientY - b.top, t: n }); }}
                onMouseLeave={() => setHover(null)} />
            ))}
          </svg>
        )}
        <HoverCard T={T} hover={hover} />
      </div>
      <Legend T={T} />
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// 2) FLOW — holding-flow timeline, −100%…+100%, with dip detection
// ════════════════════════════════════════════════════════════════════════════
function FlowChart({ T, trades }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const DIP = -25; // dip-alert threshold (pnl%)
  const H = w < 560 ? 300 : 340;
  const W = w || 800;
  const padL = 44, padR = 16, padT = 18, padB = 28;

  const pts = useMemo(() => {
    if (!trades.length || !W) return [];
    const withT = trades.map((t, i) => ({ ...t, _t: t.closedMs || t.openedMs || i })).sort((a, b) => a._t - b._t);
    const tMin = Math.min(...withT.map((t) => t._t)), tMax = Math.max(...withT.map((t) => t._t));
    const span = tMax - tMin || 1;
    const x = (t) => padL + ((t._t - tMin) / span) * (W - padL - padR);
    const y = (v) => padT + ((100 - clamp(v, -100, 100)) / 200) * (H - padT - padB);
    return withT.map((t) => ({ ...t, cx: x(t), cy: y(t.pnlPct) }));
  }, [trades, W, H]);

  const yOf = (v) => padT + ((100 - clamp(v, -100, 100)) / 200) * (H - padT - padB);
  const path = pts.map((p, i) => (i ? "L" : "M") + p.cx.toFixed(1) + " " + p.cy.toFixed(1)).join(" ");

  return (
    <div style={cardStyle(T)}>
      <div style={titleRow(T)}>
        <h3 style={h3(T)}>Holding-flow timeline</h3>
        <p style={sub(T)}>P&L % over time · −100% → +100% · dips below {DIP}% flagged</p>
      </div>
      <div ref={ref} style={{ position: "relative", width: "100%" }}>
        {W > 0 && (
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: "block", maxWidth: "100%" }} onMouseLeave={() => setHover(null)}>
            {[100, 50, 0, -50, -100].map((v) => (
              <g key={v}>
                <line x1={padL} y1={yOf(v)} x2={W - padR} y2={yOf(v)} stroke={v === 0 ? T.borderActive : T.border} strokeWidth="1" strokeDasharray={v === 0 ? "none" : "3 4"} />
                <text x={padL - 6} y={yOf(v) + 3} textAnchor="end" fontSize="9" fill={T.textDim} fontFamily={T.fontMono}>{v > 0 ? "+" : ""}{v}%</text>
              </g>
            ))}
            <line x1={padL} y1={yOf(DIP)} x2={W - padR} y2={yOf(DIP)} stroke={T.warn} strokeWidth="1" strokeDasharray="2 3" opacity="0.7" />
            {pts.length > 1 && <path d={path} fill="none" stroke={T.accent} strokeWidth="1.5" opacity="0.55" />}
            {pts.map((p) => (
              <g key={p.id}>
                {p.pnlPct <= DIP && <circle cx={p.cx} cy={p.cy} r={9} fill="none" stroke={T.warn} strokeWidth="1.5" opacity="0.8" />}
                <circle cx={p.cx} cy={p.cy} r={5} fill={p.pnlPct >= 0 ? T.success : T.danger} stroke={T.surface} strokeWidth="1" style={{ cursor: "pointer" }}
                  onMouseMove={(e) => { const b = ref.current.getBoundingClientRect(); setHover({ x: e.clientX - b.left, y: e.clientY - b.top, t: p }); }}
                  onMouseLeave={() => setHover(null)} />
              </g>
            ))}
          </svg>
        )}
        <HoverCard T={T} hover={hover} />
      </div>
      {pts.some((p) => p.pnlPct <= DIP) && (
        <p style={{ margin: "6px 0 0", color: T.warn, fontSize: 11, fontFamily: T.fontMono }}>⚠ Dip alerts: {pts.filter((p) => p.pnlPct <= DIP).map((p) => p.label).join(", ")}</p>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// 3) LANES — A–Z vertical performance lanes + lateral drift + momentum tags
// ════════════════════════════════════════════════════════════════════════════
function LanesChart({ T, trades }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState(null);
  const W = w || 800;
  const H = w < 560 ? 360 : 420;
  const padT = 26, padB = 30;

  const lanes = useMemo(() => {
    if (!trades.length || !W) return { items: [], maxAbs: 1 };
    const bySym = {};
    for (const t of trades) (bySym[t.sym] ||= []).push(t);
    const syms = Object.keys(bySym).sort();
    const maxAbs = Math.max(10, ...trades.map((t) => Math.abs(clamp(t.pnlPct, -200, 200))));
    const colW = (W) / syms.length;
    const y = (v) => padT + ((maxAbs - clamp(v, -maxAbs, maxAbs)) / (2 * maxAbs)) * (H - padT - padB);
    const items = syms.map((sym, i) => {
      const list = bySym[sym];
      const cx = i * colW + colW / 2;
      const vals = list.map((t) => clamp(t.pnlPct, -maxAbs, maxAbs));
      const lo = Math.min(...vals), hi = Math.max(...vals);
      const momentum = list.reduce((a, t) => a + t.pnl, 0);
      const dots = list.map((t, ti) => ({ ...t, x: cx + (((ti % 5) - 2) * Math.min(14, colW / 7)), y: y(clamp(t.pnlPct, -maxAbs, maxAbs)) }));
      return { sym, cx, colW, yLo: y(lo), yHi: y(hi), momentum, dots, count: list.length };
    });
    return { items, maxAbs, y };
  }, [trades, W, H]);

  const yMid = padT + (H - padT - padB) / 2;
  return (
    <div style={cardStyle(T)}>
      <div style={titleRow(T)}>
        <h3 style={h3(T)}>A–Z performance lanes</h3>
        <p style={sub(T)}>one lane per symbol · dots = trades by P&L % · ▲/▼ = net momentum</p>
      </div>
      <div ref={ref} style={{ position: "relative", width: "100%" }}>
        {W > 0 && (
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: "block", maxWidth: "100%" }} onMouseLeave={() => setHover(null)}>
            <line x1={0} y1={yMid} x2={W} y2={yMid} stroke={T.borderActive} strokeWidth="1" strokeDasharray="3 4" />
            <text x={4} y={yMid - 4} fontSize="9" fill={T.textDim} fontFamily={T.fontMono}>0%</text>
            {lanes.items.map((ln, i) => (
              <g key={ln.sym}>
                {i > 0 && <line x1={ln.cx - ln.colW / 2} y1={padT - 8} x2={ln.cx - ln.colW / 2} y2={H - padB + 6} stroke={T.border} strokeWidth="1" opacity="0.4" />}
                <rect x={ln.cx - Math.min(16, ln.colW / 5)} y={Math.min(ln.yLo, ln.yHi)} width={2 * Math.min(16, ln.colW / 5)} height={Math.abs(ln.yHi - ln.yLo) || 2} rx={6} fill={ln.momentum >= 0 ? T.success : T.danger} opacity="0.12" />
                {ln.dots.map((d) => (
                  <circle key={d.id} cx={d.x} cy={d.y} r={5} fill={d.pnl >= 0 ? T.success : T.danger} fillOpacity={d.status === "closed" ? 0.75 : 1} stroke={d.status === "open" ? (d.pnl >= 0 ? T.success : T.danger) : T.surface} strokeWidth={d.status === "open" ? 2 : 1} style={{ cursor: "pointer" }}
                    onMouseMove={(e) => { const b = ref.current.getBoundingClientRect(); setHover({ x: e.clientX - b.left, y: e.clientY - b.top, t: d }); }}
                    onMouseLeave={() => setHover(null)} />
                ))}
                <text x={ln.cx} y={padT - 12} textAnchor="middle" fontSize="11" fontWeight="700" fill={ln.momentum >= 0 ? T.success : T.danger} fontFamily={T.fontMono}>{ln.momentum >= 0 ? "▲" : "▼"}</text>
                <text x={ln.cx} y={H - padB + 20} textAnchor="middle" fontSize="10" fontWeight="700" fill={T.text} fontFamily={T.fontMono}>{ln.sym}</text>
              </g>
            ))}
          </svg>
        )}
        <HoverCard T={T} hover={hover} />
      </div>
    </div>
  );
}

function Legend({ T }) {
  const dot = (fill, stroke, open) => ({ display: "inline-block", width: 10, height: 10, borderRadius: "50%", background: open ? "transparent" : fill, border: `${open ? 2 : 1}px solid ${stroke}`, marginRight: 5, verticalAlign: "middle" });
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 10, color: T.textDim, fontSize: 11, fontFamily: T.fontMono }}>
      <span><span style={dot(T.success, T.success, false)} />gain (closed)</span>
      <span><span style={dot(T.danger, T.danger, false)} />loss (closed)</span>
      <span><span style={dot("transparent", T.success, true)} />open position</span>
    </div>
  );
}

// ── empty state ───────────────────────────────────────────────────────────────
function Empty({ T }) {
  return (
    <div style={{ ...cardStyle(T), textAlign: "center", padding: "48px 20px" }}>
      <div style={{ fontSize: 40, marginBottom: 12 }}>📈</div>
      <div style={{ color: T.text, fontFamily: T.fontDisplay, fontSize: 16, marginBottom: 6 }}>No trades to chart yet</div>
      <div style={{ color: T.textDim, fontSize: 13 }}>Add covered calls or options (working or closed) and they'll appear here across all three charts.</div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// Shell — quick-switch sub-nav + "View all"
// ════════════════════════════════════════════════════════════════════════════
const VIEWS = [
  { id: "network", label: "Network" },
  { id: "flow", label: "Flow" },
  { id: "lanes", label: "Lanes" },
  { id: "all", label: "View all" },
];

export default function ChartsView() {
  const { T, isMobile } = useTheme();
  const [view, setView] = useState("network");

  const { positions: ccPos, closed: ccClosed, loading: ccLoading } = usePositions();
  const { positions: optPos, closed: optClosed, loading: optLoading } = useOptionPositions();
  const { live: ccLive } = useLivePortfolio(ccPos);
  const { live: optLive } = useOptionLive(optPos);

  const trades = useMemo(() => {
    const out = [];
    (ccPos || []).forEach((p) => out.push(ccOpenTrade(p, ccLive || {})));
    (ccClosed || []).forEach((r, i) => out.push(ccClosedTrade(r, i)));
    (optPos || []).forEach((p) => out.push(optOpenTrade(p, optLive || {})));
    (optClosed || []).forEach((r, i) => out.push(optClosedTrade(r, i)));
    return out.filter((t) => t.sym && Number.isFinite(t.pnl));
  }, [ccPos, ccClosed, optPos, optClosed, ccLive, optLive]);

  const loading = ccLoading || optLoading;
  const stats = useMemo(() => {
    const net = trades.reduce((a, t) => a + t.pnl, 0);
    const open = trades.filter((t) => t.status === "open").length;
    return { net, open, closed: trades.length - open, total: trades.length };
  }, [trades]);

  const btn = (active) => ({ padding: isMobile ? "7px 12px" : "8px 16px", borderRadius: 8, border: `1px solid ${active ? T.accent : T.border}`, cursor: "pointer", background: active ? T.accent : "transparent", color: active ? "#0A0A0A" : T.textDim, fontFamily: T.fontMono, fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" });

  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", display: "grid", gap: 16, fontVariantNumeric: "tabular-nums" }}>
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div style={{ display: "grid", gap: 3 }}>
          <h1 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontWeight: 800, fontSize: isMobile ? 26 : 32 }}>Charts</h1>
          <p style={{ margin: 0, color: T.textDim, fontSize: 13 }}>Every trading position — covered calls & options, working & closed.</p>
        </div>
        {!loading && trades.length > 0 && (
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
            <Stat T={T} label="NET P&L" value={signed(stats.net)} color={stats.net >= 0 ? T.success : T.danger} />
            <Stat T={T} label="OPEN" value={String(stats.open)} color={T.accent} />
            <Stat T={T} label="CLOSED" value={String(stats.closed)} color={T.textDim} />
          </div>
        )}
      </header>

      {/* Quick-switch sub-nav */}
      <div role="tablist" aria-label="Chart views" style={{ display: "flex", gap: 8, flexWrap: "wrap", background: T.surface, border: `1px solid ${T.border}`, borderRadius: 12, padding: 6 }}>
        {VIEWS.map((v) => (
          <button key={v.id} role="tab" aria-selected={view === v.id} onClick={() => setView(v.id)} style={btn(view === v.id)}>{v.label}</button>
        ))}
      </div>

      {loading ? (
        <div style={{ ...cardStyle(T), color: T.textDim }}>Loading trades…</div>
      ) : trades.length === 0 ? (
        <Empty T={T} />
      ) : view === "all" ? (
        <div style={{ display: "grid", gap: 16 }}>
          <NetworkChart T={T} trades={trades} />
          <FlowChart T={T} trades={trades} />
          <LanesChart T={T} trades={trades} />
        </div>
      ) : view === "network" ? (
        <NetworkChart T={T} trades={trades} />
      ) : view === "flow" ? (
        <FlowChart T={T} trades={trades} />
      ) : (
        <LanesChart T={T} trades={trades} />
      )}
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
