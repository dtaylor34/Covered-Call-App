// ─── src/components/OptionsWorkingTab2.jsx ───────────────────────────────────
// "Working 2" for the Options section — the redesigned Working layout (ported
// from Covered Calls Working 2) fed by the same options data as OptionsWorkingTab:
//   • useOptionPositions() — Firestore option positions (+ closed)
//   • useOptionLive()      — live option + underlying marks
//   • optionsMath (optionCalcs / freeRollPlan / moneyness / sellTargets)
//   • groupIntoStrategies  — strategy names (Iron Condor, verticals, …)
//   • OptionPositionChart  — the per-position price chart
// One row per open option position. Row headline = Current value; Open P&L beneath.
// Dark theme (useTheme → T), responsive desktop/tablet/mobile. The existing
// Options Working tab is untouched.

import { useState, useMemo } from "react";
import { useTheme } from "../contexts/ThemeContext";
import { useOptionPositions } from "../hooks/useOptionPositions";
import { useOptionLive } from "../hooks/useOptionLive";
import { useBrokerConnection } from "../hooks/useBrokerConnection";
import { optionCalcs, moneyness, daysToExpiry, optType, isLong, freeRollPlan } from "../lib/optionsMath";
import { groupIntoStrategies } from "../lib/optionStrategies";
import OptionPositionChart from "./OptionPositionChart";

// ── formatting ────────────────────────────────────────────────────────────────
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (v) => currency.format(v || 0);
const money0 = (v) => "$" + Math.round(Math.abs(v || 0)).toLocaleString("en-US");
const signed = (v) => (Math.abs(v || 0) < 0.005 ? money(0) : `${v < 0 ? "−" : "+"}${money(Math.abs(v))}`);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const expFmt = (iso) => { const [y, m, d] = String(iso || "").split("-").map(Number); return y ? `${MON3[(m || 1) - 1]} ${d}, ${y}` : "—"; };
const clockTime = (ms) => (Number.isFinite(ms) ? new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "");
const titleCase = (s) => String(s || "").replace(/\b\w/g, (c) => c.toUpperCase());
const legType = (x) => `${isLong(x) ? "Buy" : "Sell"} ${optType(x) === "PUT" ? "Put" : "Call"}`;

const COLS = "minmax(0,180fr) minmax(0,150fr) minmax(0,150fr) minmax(0,260fr) minmax(0,160fr) 28px";

// ── Per-position derived model ────────────────────────────────────────────────
function deriveRow(p, live, groupType) {
  const lv = live[p.id];
  const m = lv ? { ...p, livePrice: lv.livePrice ?? p.livePrice, liveUnderlying: lv.liveUnderlying ?? p.liveUnderlying } : p;
  const c = optionCalcs(m);
  const mny = moneyness(m, m.liveUnderlying ?? m.fillUnderlying);
  const dte = daysToExpiry(m.expiry);
  const fr = freeRollPlan(m);
  const type = groupType || legType(m);
  return { p: m, c, mny, dte, fr, type };
}

export default function OptionsWorkingTab2() {
  const { T, isMobile, windowWidth } = useTheme();
  const desk = windowWidth >= 1024;
  const { positions, loading, updateLive, closePosition, scaleOut } = useOptionPositions();
  const { live, status } = useOptionLive(positions);
  const { accounts } = useBrokerConnection();
  const [open, setOpen] = useState(null);

  const rows = useMemo(() => {
    const gmap = {};
    try { for (const g of groupIntoStrategies(positions || [])) { if (g.multiLeg) for (const l of g.legs) gmap[l.id] = titleCase(g.strategy); } } catch { /* ignore */ }
    return (positions || []).map((p) => deriveRow(p, live || {}, gmap[p.id])).sort((a, b) => (a.dte ?? 1e9) - (b.dte ?? 1e9));
  }, [positions, live]);

  const acctLabel = useMemo(() => {
    const a = (accounts || [])[0];
    const tag = a?.accountId ? String(a.accountId).slice(-4) : null;
    return a?.label ? `${a.label} ··${tag}` : tag ? `··${tag}` : null;
  }, [accounts]);

  const page = { maxWidth: 1440, margin: "0 auto", display: "grid", gap: desk ? 24 : 16, alignContent: "start" };

  return (
    <div role="region" aria-label="Working options — new layout" style={{ ...page, fontVariantNumeric: "tabular-nums" }}>
      <header style={{ display: "flex", flexDirection: desk ? "row" : "column", alignItems: desk ? "center" : "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div style={{ display: "grid", gap: 4 }}>
          <h1 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontWeight: 800, fontSize: desk ? 34 : 28, lineHeight: 1.2 }}>Working 2</h1>
          <p style={{ margin: 0, color: T.textDim, fontSize: 14 }}>Every open option — what it's worth now, and how it's doing.</p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {acctLabel && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8, border: `1px solid ${T.border}`, background: T.surface, color: T.textDim, borderRadius: 7, padding: "7px 12px", fontSize: 12, fontFamily: T.fontChart }}>
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: status.source === "schwab" ? T.success : T.textMuted }} />Schwab account {acctLabel}
            </span>
          )}
          <span style={{ fontSize: 11, fontFamily: T.fontChart, fontWeight: 700, color: status.source === "schwab" ? T.success : T.textDim }}>
            {status.loading ? "◌ updating" : status.source === "schwab" ? `● live${status.at ? ` · ${clockTime(status.at)}` : ""}` : "● Yahoo · delayed"}
          </span>
        </div>
      </header>

      {rows.length > 0 && <TradePulse T={T} rows={rows} desk={desk} isMobile={isMobile} />}

      <section style={{ overflow: "hidden", borderRadius: 14, border: `1px solid ${T.border}`, background: T.surface }} aria-label="Open options">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8, padding: desk ? "15px 24px" : "12px 14px", borderBottom: `1px solid ${T.border}` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <h2 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontSize: 16, fontWeight: 700 }}>Open options</h2>
            <span style={{ background: T.accentDim, color: T.accent, borderRadius: 5, padding: "2px 9px", fontSize: 12, fontWeight: 700, fontFamily: T.fontChart }}>{rows.length}</span>
          </div>
          <p style={{ margin: 0, color: T.textMuted, fontSize: 12 }}>Tap a row for the full trade detail.</p>
        </div>

        {desk && (
          <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 16, alignItems: "center", background: T.card, padding: "11px 24px", color: T.textMuted, fontSize: 10, fontWeight: 700, letterSpacing: 1.3, fontFamily: T.fontChart }}>
            {["POSITION", "STRATEGY", "EXPIRATION", "P&L AT A GLANCE", "CURRENT VALUE", ""].map((h, i) => <span key={i}>{h}</span>)}
          </div>
        )}

        {loading ? (
          <div style={{ padding: 24, color: T.textDim }}>Loading positions…</div>
        ) : rows.length === 0 ? (
          <div style={{ padding: "48px 20px", textAlign: "center" }}>
            <div style={{ fontSize: 40, marginBottom: 12 }}>🧩</div>
            <div style={{ color: T.text, fontFamily: T.fontDisplay, fontSize: 16, marginBottom: 6 }}>No working options yet</div>
            <div style={{ color: T.textDim, fontSize: 13 }}>Add options from the <b>Working</b> tab — they appear here too.</div>
          </div>
        ) : (
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {rows.map((r) => (
              <PositionRow key={r.p.id} T={T} r={r} desk={desk} isMobile={isMobile}
                open={open === r.p.id} toggle={() => setOpen((cur) => (cur === r.p.id ? null : r.p.id))}
                onUpdate={updateLive} onClose={closePosition} onScaleOut={scaleOut} />
            ))}
          </ul>
        )}
      </section>

      <footer style={{ display: "grid", gap: 4, color: T.textMuted, fontSize: 12 }}>
        <p style={{ margin: 0, color: T.textDim }}><b style={{ color: T.accent, letterSpacing: 1, fontSize: 10, marginRight: 6 }}>READING THE BAR</b>Losses extend left of entry; gains extend right. Bars share one ±100% scale.</p>
        <p style={{ margin: 0 }}>Multi-leg strategies show each leg tagged with its strategy. Combine/manage strategies in the Working tab.</p>
      </footer>
    </div>
  );
}

// ── Trade pulse ────────────────────────────────────────────────────────────────
function TradePulse({ T, rows, desk, isMobile }) {
  const values = rows.map((r) => r.c.pl);
  const sum = (list) => list.reduce((a, v) => a + v, 0);
  const gainers = values.filter((v) => v > 0);
  const losers = values.filter((v) => v < 0);
  const totalValue = sum(rows.map((r) => r.c.value));
  const totals = [
    ["NET OPEN P&L", signed(sum(values)), sum(values) >= 0 ? T.success : T.danger],
    ["GROSS GAINS", signed(sum(gainers)), T.success],
    ["GROSS LOSSES", signed(sum(losers)), T.danger],
    ["TOTAL VALUE", money0(totalValue), T.text],
  ];
  const tile = { display: "grid", gap: 3, background: T.card, border: `1px solid ${T.border}`, borderRadius: 8, padding: "8px 12px", minWidth: 0 };
  return (
    <section style={{ display: "grid", gap: desk ? 16 : 13, borderRadius: 14, border: `1px solid ${T.border}`, background: T.surface, padding: desk ? "18px" : "14px 13px" }} aria-label="Trade pulse">
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <h2 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontWeight: 800, fontSize: desk ? 21 : 19 }}>Trade pulse</h2>
        <span style={{ background: T.accentDim, color: T.accent, borderRadius: 5, padding: "4px 8px", fontSize: 11, fontWeight: 700, letterSpacing: 1, fontFamily: T.fontChart }}>OPEN P&L</span>
      </div>
      <dl style={{ margin: 0, display: "grid", gridTemplateColumns: desk ? "repeat(4,1fr)" : "repeat(2,1fr)", gap: 7 }}>
        {totals.map(([title, value, color]) => (
          <div key={title} style={tile}>
            <dt style={{ color: T.textMuted, fontSize: 11, fontWeight: 700, letterSpacing: 1, fontFamily: T.fontChart, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</dt>
            <dd style={{ margin: 0, color, fontSize: desk ? 20 : 18, fontWeight: 800, fontFamily: T.fontChart, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{value}</dd>
          </div>
        ))}
      </dl>
      <div style={{ display: "grid", gap: 10, gridTemplateColumns: desk ? "minmax(0,1fr) minmax(220px,30%)" : "1fr" }}>
        <PnlByTrade T={T} rows={rows} />
        <ProfitDonut T={T} gainers={gainers.length} losers={losers.length} total={values.length} desk={desk} isMobile={isMobile} />
      </div>
    </section>
  );
}

function PnlByTrade({ T, rows }) {
  const [ref, w] = useMeasure();
  const vals = rows.map((r) => r.c.pl);
  if (!vals.length) return <div style={{ borderRadius: 8, background: T.card, border: `1px solid ${T.border}`, padding: 12, color: T.textDim, fontSize: 12 }}>No priced trades yet.</div>;
  const W = w || 600, H = 112, padB = 20;
  let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const padAmt = (hi - lo) * 0.12 || 100; lo -= padAmt; hi += padAmt;
  const span = hi - lo || 1;
  const x = (v) => ((v - lo) / span) * 100;
  const zeroPct = ((0 - lo) / span) * 100;
  const ticks = [lo, 0, hi];
  return (
    <section style={{ borderRadius: 8, background: T.card, border: `1px solid ${T.border}`, padding: "9px 10px", minWidth: 0 }} aria-label="P&L by trade">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <h3 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontSize: 15, fontWeight: 700 }}>P&L by trade</h3>
        <p style={{ margin: 0, color: T.textMuted, fontSize: 11 }}>Open P&L</p>
      </div>
      <div ref={ref} style={{ position: "relative", height: H, margin: "6px 12px 0" }}>
        <div aria-hidden style={{ position: "absolute", top: 40, height: 8, width: "100%", borderRadius: 4, background: `linear-gradient(to right, ${T.danger}66 ${zeroPct}%, ${T.success}66 ${zeroPct}%)` }} />
        {ticks.map((v, i) => (
          <div key={i} style={{ position: "absolute", top: 0, bottom: 0, left: `${x(v)}%` }}>
            <span aria-hidden style={{ position: "absolute", top: 38, height: Math.abs(v) < 1e-6 ? 13 : 11, width: 1, background: Math.abs(v) < 1e-6 ? T.text : T.textMuted }} />
            <span style={{ position: "absolute", top: 92, whiteSpace: "nowrap", fontSize: 10, color: T.textMuted, fontFamily: T.fontChart, transform: i === 0 ? "none" : i === ticks.length - 1 ? "translateX(-100%)" : "translateX(-50%)" }}>{v < 0 ? "−" : v > 0 ? "+" : ""}{money0(v)}</span>
          </div>
        ))}
        {rows.map((r, idx) => {
          const v = r.c.pl; const neg = v < 0; const lower = idx % 2 === 1;
          return (
            <div key={r.p.id} style={{ position: "absolute", top: 0, bottom: 0, left: `${x(v)}%` }}>
              <span aria-hidden style={{ position: "absolute", height: 16, width: 1, top: lower ? 44 : 28, background: neg ? T.danger : T.success }} />
              <span aria-hidden style={{ position: "absolute", top: 39, left: -4, width: 8, height: 8, borderRadius: "50%", background: neg ? T.danger : T.success }} />
              <div style={{ position: "absolute", whiteSpace: "nowrap", fontSize: 11, top: lower ? 63 : 1, ...(neg ? { left: 0 } : { right: 0, textAlign: "right" }) }}>
                <div style={{ color: T.text, fontWeight: 700, fontFamily: T.fontChart }}>{r.p.sym}</div>
                <div style={{ color: neg ? T.danger : T.success, fontFamily: T.fontChart }}>{signed(v)}</div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ProfitDonut({ T, gainers, losers, total, desk, isMobile }) {
  const size = isMobile ? 84 : desk ? 96 : 90;
  const r = size / 2 - 6, cx = size / 2, circ = 2 * Math.PI * r;
  const pctWin = total ? (gainers / total) * 100 : 0;
  return (
    <section style={{ display: "flex", flexDirection: desk ? "column" : "row", alignItems: "center", justifyContent: "center", gap: desk ? 6 : 12, borderRadius: 8, background: T.card, border: `1px solid ${T.border}`, padding: "9px 10px" }} aria-label="Profitable trade share">
      <div style={{ position: "relative", display: "grid", placeItems: "center", flexShrink: 0 }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: "rotate(-90deg)" }} aria-hidden>
          <circle cx={cx} cy={cx} r={r} fill="none" stroke={T.border} strokeWidth={8} />
          <circle cx={cx} cy={cx} r={r} fill="none" stroke={T.success} strokeWidth={8} strokeLinecap="round" strokeDasharray={`${(pctWin / 100) * circ} ${circ}`} />
        </svg>
        <span style={{ position: "absolute", color: T.text, fontWeight: 800, fontSize: desk ? 22 : 20, fontFamily: T.fontChart }}>{pctWin.toFixed(0)}%</span>
      </div>
      <div style={{ display: "grid", gap: 2, textAlign: desk ? "center" : "left" }}>
        <h3 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontSize: 15, fontWeight: 700 }}>Profitable trades</h3>
        <p style={{ margin: 0, display: "flex", gap: 8, justifyContent: desk ? "center" : "flex-start", fontSize: 12, fontFamily: T.fontChart }}>
          <span style={{ color: T.success }}>{gainers} up</span><span style={{ color: T.danger }}>{losers} down</span>
        </p>
        <p style={{ margin: 0, color: T.textMuted, fontSize: 11 }}>Of {total} open</p>
      </div>
    </section>
  );
}

// simple width measure (for the P&L scale)
function useMeasure() {
  const [el, setEl] = useState(null);
  const [w, setW] = useState(0);
  const ref = (node) => setEl(node);
  useMemo(() => { if (!el) return; const read = () => setW(el.clientWidth || 0); read(); const ro = new ResizeObserver(read); ro.observe(el); return () => ro.disconnect(); }, [el]);
  return [ref, w];
}

// ── Collapsed row ──────────────────────────────────────────────────────────────
function PositionRow({ T, r, desk, isMobile, open, toggle, onUpdate, onClose, onScaleOut }) {
  const { p, c, mny, dte, type } = r;
  const under = Number(p.liveUnderlying) || Number(p.fillUnderlying) || 0; // underlying (stock) price
  const plCol = c.pl >= 0 ? T.success : T.danger;
  const plPct = c.plPct;
  const PnlBar = (
    <div style={{ display: "grid", gap: 4, minWidth: 0 }}>
      <div style={{ position: "relative", height: 12 }}>
        <span style={{ position: "absolute", left: 0, right: 0, top: 3, height: 6, borderRadius: 999, background: T.border }} />
        {c.pl < 0 && <span style={{ position: "absolute", right: "50%", top: 3, height: 6, borderRadius: 999, background: T.danger, width: `${clamp(-plPct, 0, 100) / 2}%` }} />}
        {c.pl > 0 && <span style={{ position: "absolute", left: "50%", top: 3, height: 6, borderRadius: 999, background: T.success, width: `${clamp(plPct, 0, 100) / 2}%` }} />}
        <span style={{ position: "absolute", top: 0, left: "50%", height: 12, width: 2, transform: "translateX(-50%)", borderRadius: 2, background: T.textMuted }} />
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 6, fontSize: 11, fontFamily: T.fontChart }}>
        <span style={{ color: T.textDim }}>{c.long ? "paid" : "credit"} {money0(c.cost)}</span>
        <span style={{ color: plCol }}>{signed(c.pl)} ({plPct >= 0 ? "+" : ""}{plPct.toFixed(1)}%)</span>
      </div>
    </div>
  );
  const rowBtn = {
    width: "100%", cursor: "pointer", textAlign: "left", border: "none",
    background: open ? T.cardHover : "transparent", color: T.text,
    padding: desk ? "14px 24px" : "10px 14px",
    display: "grid", gap: desk ? 16 : 10,
    gridTemplateColumns: desk ? COLS : "minmax(0,1fr) auto 28px",
    alignItems: desk ? "center" : "start",
  };
  return (
    <li style={{ borderTop: `1px solid ${T.border}` }}>
      <button type="button" onClick={toggle} aria-expanded={open} style={rowBtn}>
        <div style={{ gridColumn: desk ? "auto" : "1 / 2", display: "grid", gap: 3, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span style={{ width: 9, height: 9, borderRadius: "50%", background: mny.itm ? T.accent : T.border, flexShrink: 0 }} />
            <span style={{ color: T.text, fontFamily: T.fontDisplay, fontSize: 17, fontWeight: 700 }}>{p.sym}</span>
            {under > 0 && <span style={{ color: T.textDim, fontSize: 13, fontFamily: T.fontChart }} title={`${p.sym} underlying price now`}>· {money(under)}</span>}
            <span style={{ color: T.textDim, fontSize: 13, fontFamily: T.fontChart }}>{optType(p)}</span>
          </div>
          <div style={{ color: T.textDim, fontSize: 12 }}>{c.qty}× · {money(p.strike)} · <span style={{ color: c.long ? T.success : T.danger, fontWeight: 700 }}>{c.long ? "LONG" : "SHORT"}</span></div>
          <div style={{ color: T.textMuted, fontSize: 11 }}>{money(c.fill)}/sh entry → {money(c.live)}/sh</div>
        </div>
        <div style={{ gridColumn: desk ? "auto" : "1 / 2", display: "grid", justifyItems: "start", gap: 3 }}>
          <span style={{ background: T.accentDim, color: T.accent, borderRadius: 5, padding: "4px 9px", fontSize: 12, fontWeight: 600, fontFamily: T.fontChart }}>{type}</span>
          <span style={{ color: mny.itm ? T.accent : T.textDim, fontSize: 11, fontFamily: T.fontChart }}>{mny.label}</span>
        </div>
        <div style={{ display: desk ? "grid" : "none", gap: 3 }}>
          <span style={{ color: T.text, fontSize: 13, fontFamily: T.fontChart }}>{expFmt(p.expiry)} <span style={{ color: T.textMuted }}>({dte ?? "—"}d)</span></span>
          <span style={{ color: T.textDim, fontSize: 12 }}>{money(p.strike)} strike</span>
        </div>
        <div style={{ gridColumn: desk ? "auto" : "1 / 4", minWidth: 0 }}>{PnlBar}</div>
        <div style={{ gridColumn: desk ? "auto" : "2 / 3", gridRow: desk ? "auto" : "1", justifySelf: desk ? "start" : "end", textAlign: desk ? "left" : "right", display: "grid", gap: 2 }}
          title={`Current value = ${money(c.live)}/sh × 100 × ${c.qty}. Open P&L ${signed(c.pl)}.`}>
          <span style={{ color: T.text, fontSize: 19, fontWeight: 800, fontFamily: T.fontChart }}>{money0(c.value)}</span>
          <span style={{ color: plCol, fontSize: 11, fontFamily: T.fontChart }}>{signed(c.pl)} open</span>
        </div>
        <span style={{ gridColumn: desk ? "auto" : "3 / 4", gridRow: desk ? "auto" : "1", justifySelf: "center", alignSelf: "center", color: T.textDim, transform: open ? "rotate(180deg)" : "none", transition: "transform .15s" }}>▾</span>
      </button>
      {open && <TradeDetails T={T} r={r} desk={desk} onUpdate={onUpdate} onClose={onClose} onScaleOut={onScaleOut} />}
    </li>
  );
}

// ── Expanded trade details ────────────────────────────────────────────────────
function TradeDetails({ T, r, desk, onUpdate, onClose, onScaleOut }) {
  const { p, c, mny, dte, fr, type } = r;
  const [exit, setExit] = useState(String(c.live ?? c.fill ?? ""));
  const long = c.long;
  const n = c.qty;
  // Exit-target line on the chart: a % (long: +X% sell / short: buy back keeping X%)
  // or an actual option price. Editable + remembered per position.
  const [exitNum, setExitNum] = useState(String(p.exitPct ?? 50));
  const [exitMode, setExitMode] = useState(p.exitMode === "price" ? "price" : "pct");
  const exitN = Number(exitNum) || 0;
  const exitTarget = c.fill > 0 ? (
    exitMode === "pct"
      ? (long ? { value: c.fill * (1 + exitN / 100), label: `+${exitN}%`, dir: "up" } : { value: c.fill * (1 - exitN / 100), label: `Buy back ${exitN}%`, dir: "down" })
      : { value: exitN, label: `Exit @ ${money(exitN)}`, dir: exitN >= c.fill ? "up" : "down" }
  ) : undefined;
  const openedTxt = Number.isFinite(p.openedAtMs)
    ? `opened ${new Date(p.openedAtMs).toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "2-digit" })} (held ${Math.max(0, Math.round((Date.now() - p.openedAtMs) / 86400000))} days)`
    : "entry date not set";
  const story = `${p.sym} · ${n} ${type} ${openedTxt} · ${n} contract${n === 1 ? "" : "s"} ${long ? "bought" : "sold"} at ${money(c.fill)}/share · now ${money(c.live)}/share`;
  const panel = { borderRadius: 8, border: `1px solid ${T.border}`, background: T.surface };
  const lbl = { color: T.textMuted, fontSize: 10, fontWeight: 700, letterSpacing: 1, fontFamily: T.fontChart };
  const closeVerb = long ? "Sell to close" : "Buy to close";
  const chartTargets = long && fr.applicable ? [] : [];

  const levels = [
    [long ? "PAID" : "CREDIT", money(c.cost)],
    ["CURRENT VALUE", money(c.value)],
    ["OPEN P&L", signed(c.pl), c.pl >= 0 ? T.success : T.danger],
    ["BREAKEVEN", c.breakeven != null ? money(c.breakeven) : "—"],
    ["STATUS", `${mny.label}${dte != null ? ` · ${dte}d` : ""}`, mny.itm ? T.accent : T.text],
  ];

  return (
    <div style={{ background: T.card, padding: desk ? "18px 24px" : "14px 14px", display: "grid", gap: desk ? 16 : 13, borderTop: `1px solid ${T.border}` }}>
      <div style={{ display: "grid", gap: 3, gridTemplateColumns: desk ? "minmax(0,1fr) auto" : "1fr" }}>
        <h3 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontSize: 18, fontWeight: 700 }}>Trade details</h3>
        <p style={{ margin: 0, color: T.textDim, fontSize: 12, justifySelf: desk ? "end" : "start" }}>{p.sym} · {money(p.strike)} {optType(p).toLowerCase()} · {expFmt(p.expiry)} ({dte ?? "—"} days)</p>
        <p style={{ margin: 0, gridColumn: desk ? "1 / -1" : "auto", color: T.textMuted, fontSize: 13, lineHeight: 1.5 }}>{story}</p>
      </div>

      {/* Levels strip */}
      <dl style={{ margin: 0, display: "grid", gridTemplateColumns: desk ? "repeat(5,minmax(0,1fr))" : "repeat(2,minmax(0,1fr))", gap: 10, background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: desk ? "11px 15px" : "10px 12px" }}>
        {levels.map(([k, v, col]) => (
          <div key={k} style={{ display: "grid", gap: 3, minWidth: 0 }}>
            <dt style={lbl}>{k}</dt>
            <dd style={{ margin: 0, color: col || T.text, fontSize: 15, fontWeight: 700, fontFamily: T.fontChart }}>{v}</dd>
          </div>
        ))}
      </dl>

      {/* Free-roll plan (long, ≥2 contracts) */}
      {fr.applicable && !fr.freeRunning && (
        <div style={{ ...panel, padding: "12px 14px", display: "grid", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 6 }}>
            <h4 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontSize: 15, fontWeight: 600 }}>Free-roll plan</h4>
            <span style={{ color: fr.ready ? T.success : T.textDim, fontSize: 12, fontFamily: T.fontChart }}>{fr.ready ? "Ready" : `${Math.round(fr.progressPct)}% there`}</span>
          </div>
          <p style={{ margin: 0, color: T.textDim, fontSize: 12.5, lineHeight: 1.5, fontFamily: T.fontChart }}>
            Sell {fr.sellQty} at {fr.freeRollPrice != null ? money(fr.freeRollPrice) : "—"} to recover your cost — the other {fr.keepQty} run free. Now {money(c.live)}; selling {fr.sellQty} brings in {money(fr.proceedsNow)} ({Math.round(fr.recoverPct)}% of cost).
          </p>
          <button onClick={() => onScaleOut(p.id, fr.sellQty, Number(c.live) || 0)} style={{ ...btn(T), width: "auto", justifySelf: "start", padding: "8px 14px" }}>Sell {fr.sellQty} now</button>
        </div>
      )}
      {fr.freeRunning && (
        <div style={{ ...panel, padding: "10px 14px", color: T.success, fontSize: 12.5, fontFamily: T.fontChart }}>✓ Running free — your cost is fully recovered; these {n} contract{n === 1 ? "" : "s"} are house money.</div>
      )}

      {/* Exit-target control — drives the gold line on the chart */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ color: T.textMuted, fontSize: 10, fontWeight: 700, letterSpacing: 1, fontFamily: T.fontChart }}>EXIT TARGET</span>
        <input value={exitNum} onChange={(e) => setExitNum(e.target.value)} onBlur={() => onUpdate(p.id, { exitPct: Number(exitNum) || 0 })}
          style={{ width: 80, minHeight: 34, padding: "0 10px", border: `1px solid ${T.border}`, borderRadius: 8, background: T.inputBg || T.card, color: T.text, fontFamily: T.fontChart, fontSize: 13 }} />
        <div style={{ display: "inline-flex", border: `1px solid ${T.border}`, borderRadius: 8, overflow: "hidden" }}>
          {[{ id: "pct", lbl: "%" }, { id: "price", lbl: "$" }].map((m) => (
            <button key={m.id} onClick={() => { setExitMode(m.id); onUpdate(p.id, { exitMode: m.id }); }}
              style={{ padding: "7px 12px", border: "none", cursor: "pointer", background: exitMode === m.id ? T.accent : "transparent", color: exitMode === m.id ? "#0A0A0A" : T.textDim, fontFamily: T.fontChart, fontSize: 12, fontWeight: 700 }}>{m.lbl}</button>
          ))}
        </div>
        <span style={{ color: T.textDim, fontSize: 11, fontFamily: T.fontChart }}>
          {exitMode === "pct" ? (long ? `sell at ${money(c.fill * (1 + exitN / 100))}/sh — +${exitN}%` : `buy back at ${money(c.fill * (1 - exitN / 100))}/sh — keep ${exitN}%`) : `exit price ${money(exitN)}/sh`}
        </span>
      </div>

      {/* Price chart */}
      <div style={{ ...panel, padding: desk ? 12 : 8 }}>
        <OptionPositionChart symbol={p.sym} strike={p.strike} breakeven={c.breakeven} currentUnderlying={p.liveUnderlying} entryUnderlying={p.fillUnderlying} expiry={p.expiry} openedAtMs={p.openedAtMs} type={optType(p)} targetLevels={chartTargets} entryOption={c.fill} currentOption={c.live} iv={(Number(p.iv) || 30) / 100} exitTarget={exitTarget} onSetEntry={(ms) => onUpdate(p.id, { openedAtMs: ms })} />
      </div>

      {/* Editable live marks */}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <label style={{ fontSize: 11, color: T.textDim, fontFamily: T.fontChart }}>Live option price<br />
          <input defaultValue={p.livePrice ?? p.fillPrice} onBlur={(e) => onUpdate(p.id, { livePrice: Number(e.target.value) || 0 })} style={inp(T)} /></label>
        <label style={{ fontSize: 11, color: T.textDim, fontFamily: T.fontChart }}>Underlying now<br />
          <input defaultValue={p.liveUnderlying ?? ""} placeholder="—" onBlur={(e) => onUpdate(p.id, { liveUnderlying: Number(e.target.value) || null })} style={inp(T)} /></label>
      </div>

      {/* Exit paths */}
      <section style={{ display: "grid", gap: 7 }}>
        <h4 style={{ ...lbl, color: T.accent, margin: 0 }}>CLOSE THIS OPTION</h4>
        <div style={{ display: "grid", gridTemplateColumns: desk ? "repeat(3,1fr)" : "1fr", gap: 10 }}>
          <div style={{ ...panel, padding: 12 }}>
            <div style={{ color: T.text, fontSize: 13, fontWeight: 600, marginBottom: 6 }}>{closeVerb}</div>
            <input value={exit} onChange={(e) => setExit(e.target.value)} placeholder="price / sh" style={{ ...inp(T), width: "100%", boxSizing: "border-box" }} />
            <button onClick={() => onClose(p.id, "sold", { exitPrice: Number(exit) || 0 })} style={btn(T)}>Record {closeVerb.toLowerCase()}</button>
          </div>
          <div style={{ ...panel, padding: 12 }}>
            <div style={{ color: T.text, fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Expired worthless</div>
            <div style={{ color: T.textDim, fontSize: 12, marginBottom: 8 }}>{long ? "Lose the premium paid." : "Keep the full premium."}</div>
            <button onClick={() => onClose(p.id, "expired")} style={btn(T)}>Mark expired</button>
          </div>
          <div style={{ ...panel, padding: 12 }}>
            <div style={{ color: T.text, fontSize: 13, fontWeight: 600, marginBottom: 6 }}>{long ? "Exercised" : "Assigned"}</div>
            <div style={{ color: T.textDim, fontSize: 12, marginBottom: 8 }}>Settled into shares at the strike.</div>
            <button onClick={() => onClose(p.id, "exercised", { exitPrice: Number(exit) || 0 })} style={btn(T)}>Mark {long ? "exercised" : "assigned"}</button>
          </div>
        </div>
      </section>
    </div>
  );
}

const btn = (T) => ({ marginTop: 8, width: "100%", padding: "8px 10px", borderRadius: 6, border: `1px solid ${T.border}`, background: T.card, color: T.text, fontFamily: T.fontChart, fontSize: 12, cursor: "pointer" });
const inp = (T) => ({ width: 120, minHeight: 36, padding: "0 10px", border: `1px solid ${T.border}`, borderRadius: 8, background: T.inputBg || T.card, color: T.text, fontFamily: T.fontChart, fontSize: 13 });
