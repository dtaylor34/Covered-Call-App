// ─── src/components/WorkingPositionsTab2.jsx ─────────────────────────────────
// "Working 2" — a redesigned Working Covered Calls view (ported from the
// NewWorking2 Figma mockup) fed by the SAME live data as WorkingPositionsTab:
//   • usePositions()  — Firestore positions + lots
//   • useLivePortfolio() — live Schwab/Yahoo stock + call marks (with quote times)
//   • coveredCallMath (positionCalcs / stoplight / gtcFillEstimate)
//   • WorkingPositionChart — the real price/buy-back chart
// Styled with the app's dark theme (useTheme → T), not a second color system, and
// responsive across Desktop / Tablet / Mobile via the theme's windowWidth.
//
// The existing Working tab is untouched; this is an alternative layout over the
// same data, so edits/closes here write through the same hooks.

import { useState, useMemo } from "react";
import { useTheme } from "../contexts/ThemeContext";
import { usePositions } from "../hooks/usePositions";
import { useLivePortfolio } from "../hooks/useLivePortfolio";
import { useBrokerConnection } from "../hooks/useBrokerConnection";
import { positionCalcs, stoplight, gtcFillEstimate } from "../lib/coveredCallMath";
import WorkingPositionChart from "./WorkingPositionChart";

// ── Formatting ───────────────────────────────────────────────────────────────
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (v) => currency.format(v || 0);
const money0 = (v) => "$" + Math.round(Math.abs(v || 0)).toLocaleString("en-US");
const signed = (v) => (Math.abs(v || 0) < 0.005 ? money(0) : `${v < 0 ? "−" : "+"}${money(Math.abs(v))}`);
const pct1 = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}%`;
const MON3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const expMs = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(iso + "T00:00:00").getTime() : null);
const expFmt = (iso) => { const [y, m, d] = String(iso || "").split("-").map(Number); return y ? `${MON3[(m || 1) - 1]} ${d}, ${y}` : "—"; };
const daysLeft = (iso) => { const ms = expMs(iso); return ms == null ? null : Math.max(0, Math.round((ms - Date.now()) / 86400000)); };
const clockTime = (ms) => (Number.isFinite(ms) ? new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "");

// Shared GTC "working at the broker" check (mirrors WorkingPositionsTab).
const GTC_ACTIVE = ["WORKING", "QUEUED", "ACCEPTED", "PENDING_ACTIVATION", "OPEN", "AWAITING_PARENT_ORDER"];
const gtcWorking = (p) => GTC_ACTIVE.includes(String(p?.gtcStatus || "").toUpperCase());

// ── Per-position derived model (the single source the layout reads) ───────────
function deriveRow(p, live) {
  const merged = { ...p, ...(live[p.id] || {}) };
  const c = positionCalcs(merged);
  const iv = (merged.iv || 25) / 100;
  const dte = daysLeft(merged.expiry);
  const light = stoplight({ liveStock: merged.liveStock, strike: merged.strike, daysToExpiry: dte ?? 0, iv, breakeven: c.breakeven });
  const fill = gtcFillEstimate({ S: merged.liveStock, strike: merged.strike, daysLeft: dte ?? 0, iv, gtc: merged.gtc ?? 0.1, fillCall: merged.fillCall, contracts: merged.contracts || 1, liveCall: merged.liveCall });
  const n = c.contracts;
  const net = c.hasCostBasis ? c.close : null;          // "If closed now" P&L
  const calledGain = c.hasCostBasis ? (merged.strike - merged.fillStock) * c.shares + c.premium : null;
  return { p: merged, c, iv, dte, light, fill, n, net, calledGain, gainStock: c.stockPL, callNet: c.kept };
}

// ── Root ──────────────────────────────────────────────────────────────────────
export default function WorkingPositionsTab2() {
  const { T, isMobile, isDesktop, windowWidth } = useTheme();
  const desk = windowWidth >= 1024;              // desktop grid vs. stacked (tablet/mobile)
  const { positions, lots, loading, updateLive, closePosition } = usePositions();
  const { live, status } = useLivePortfolio(positions);
  const { activeConnection, accounts } = useBrokerConnection();
  const schwabConnected = activeConnection?.status === "connected";
  const [open, setOpen] = useState(null); // open position id

  const rows = useMemo(
    () => positions.map((p) => deriveRow(p, live)).sort((a, b) => (a.dte ?? 1e9) - (b.dte ?? 1e9)),
    [positions, live],
  );

  const acctLabel = useMemo(() => {
    const a = (accounts || [])[0];
    const tag = a?.accountId ? String(a.accountId).slice(-4) : null;
    return a?.label ? `${a.label} ··${tag}` : tag ? `··${tag}` : null;
  }, [accounts]);

  const stale = status.source === "schwab" && status.quoteMs && (Date.now() - status.quoteMs) > 5 * 60 * 1000;
  const page = { maxWidth: 1440, margin: "0 auto", display: "grid", gap: desk ? 24 : 16, alignContent: "start" };

  return (
    <div role="region" aria-label="Working covered calls — new layout" style={{ ...page, fontVariantNumeric: "tabular-nums" }}>
      {/* Header */}
      <header style={{ display: "flex", flexDirection: desk ? "row" : "column", alignItems: desk ? "center" : "flex-start", justifyContent: "space-between", gap: 10 }}>
        <div style={{ display: "grid", gap: 4 }}>
          <h1 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontWeight: 800, fontSize: desk ? 34 : 28, lineHeight: 1.2 }}>Working 2</h1>
          <p style={{ margin: 0, color: T.textDim, fontSize: 14 }}>See what each trade is worth if closed now.</p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {acctLabel && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8, border: `1px solid ${T.border}`, background: T.surface, color: T.textDim, borderRadius: 7, padding: "7px 12px", fontSize: 12, fontFamily: T.fontMono }}>
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: schwabConnected ? T.success : T.textMuted }} />Schwab account {acctLabel}
            </span>
          )}
          <span title={status.quoteMs ? `Quote as of ${clockTime(status.quoteMs)}` : undefined} style={{ fontSize: 11, fontFamily: T.fontMono, fontWeight: 700, color: stale ? T.warn : status.source === "schwab" ? T.success : T.textDim }}>
            {status.loading ? "◌ updating" : stale ? `⚠ stale · ${clockTime(status.quoteMs)}` : status.source === "schwab" ? `● live${status.quoteMs ? ` · ${clockTime(status.quoteMs)}` : ""}` : "● Yahoo · delayed"}
          </span>
        </div>
      </header>

      {rows.length > 0 && <TradePulse T={T} rows={rows} desk={desk} isMobile={isMobile} />}

      {/* Open positions */}
      <section style={{ overflow: "hidden", borderRadius: 14, border: `1px solid ${T.border}`, background: T.surface }} aria-label="Open positions">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8, padding: desk ? "15px 24px" : "12px 14px", borderBottom: `1px solid ${T.border}` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <h2 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontSize: 16, fontWeight: 700 }}>Open positions</h2>
            <span style={{ background: T.accentDim, color: T.accent, borderRadius: 5, padding: "2px 9px", fontSize: 12, fontWeight: 700, fontFamily: T.fontMono }}>{rows.length}</span>
          </div>
          <p style={{ margin: 0, color: T.textMuted, fontSize: 12 }}>Tap a row for the full trade detail.</p>
        </div>

        {/* Desktop column header */}
        {desk && (
          <div style={{ display: "grid", gridTemplateColumns: COLS, gap: 16, alignItems: "center", background: T.card, padding: "11px 24px", color: T.textMuted, fontSize: 10, fontWeight: 700, letterSpacing: 1.3, fontFamily: T.fontMono }}>
            {["POSITION", "STRATEGY", "EXPIRATION", "P&L AT A GLANCE", "PREMIUM KEPT", ""].map((h, i) => <span key={i}>{h}</span>)}
          </div>
        )}

        {loading ? (
          <div style={{ padding: 24, color: T.textDim }}>Loading positions…</div>
        ) : rows.length === 0 ? (
          <div style={{ padding: "48px 20px", textAlign: "center" }}>
            <div style={{ fontSize: 40, marginBottom: 12 }}>🗂️</div>
            <div style={{ color: T.text, fontFamily: T.fontDisplay, fontSize: 16, marginBottom: 6 }}>No working calls yet</div>
            <div style={{ color: T.textDim, fontSize: 13 }}>Add covered calls from the <b>Working</b> tab — they appear here too.</div>
          </div>
        ) : (
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {rows.map((r) => (
              <PositionRow key={r.p.id} T={T} r={r} desk={desk} isMobile={isMobile}
                open={open === r.p.id} toggle={() => setOpen((cur) => (cur === r.p.id ? null : r.p.id))}
                lots={lots} onUpdateLive={updateLive} onClose={closePosition} />
            ))}
          </ul>
        )}
      </section>

      <footer style={{ display: "grid", gap: 4, color: T.textMuted, fontSize: 12 }}>
        <p style={{ margin: 0, color: T.textDim }}><b style={{ color: T.accent, letterSpacing: 1, fontSize: 10, marginRight: 6 }}>READING THE BAR</b>Losses extend left of $0; gains extend right. Bars share one scale across all trades.</p>
        <p style={{ margin: 0 }}>Live marks from Schwab when connected, else Yahoo (15-min delayed). Same data as the Working tab.</p>
      </footer>
    </div>
  );
}

const COLS = "minmax(0,170fr) minmax(0,150fr) minmax(0,150fr) minmax(0,280fr) minmax(0,160fr) 28px";

// ── Trade pulse — portfolio summary + P&L-by-trade scale + % donut ────────────
function TradePulse({ T, rows, desk, isMobile }) {
  const values = rows.map((r) => r.net).filter((v) => v != null);
  const sum = (list) => list.reduce((a, v) => a + v, 0);
  const gainers = values.filter((v) => v > 0);
  const losers = values.filter((v) => v < 0);
  const totals = [
    ["NET IF CLOSED", signed(sum(values)), sum(values) >= 0 ? T.success : T.danger],
    ["GROSS GAINS", signed(sum(gainers)), T.success],
    ["GROSS LOSSES", signed(sum(losers)), T.danger],
    ["OPEN TRADES", `${rows.length} total`, T.accent],
  ];
  const tile = { display: "grid", gap: 3, background: T.card, border: `1px solid ${T.border}`, borderRadius: 8, padding: "8px 12px", minWidth: 0 };
  return (
    <section style={{ display: "grid", gap: desk ? 16 : 13, borderRadius: 14, border: `1px solid ${T.border}`, background: T.surface, padding: desk ? "18px" : "14px 13px" }} aria-label="Trade pulse">
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <h2 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontWeight: 800, fontSize: desk ? 21 : 19 }}>Trade pulse</h2>
        <span style={{ background: T.accentDim, color: T.accent, borderRadius: 5, padding: "4px 8px", fontSize: 11, fontWeight: 700, letterSpacing: 1, fontFamily: T.fontMono }}>IF CLOSED NOW</span>
      </div>
      <dl style={{ margin: 0, display: "grid", gridTemplateColumns: desk ? "repeat(4,1fr)" : "repeat(2,1fr)", gap: 7 }}>
        {totals.map(([title, value, color]) => (
          <div key={title} style={tile}>
            <dt style={{ color: T.textMuted, fontSize: 11, fontWeight: 700, letterSpacing: 1, fontFamily: T.fontMono, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{title}</dt>
            <dd style={{ margin: 0, color, fontSize: desk ? 20 : 18, fontWeight: 800, fontFamily: T.fontMono, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{value}</dd>
          </div>
        ))}
      </dl>
      <div style={{ display: "grid", gap: 10, gridTemplateColumns: desk ? "minmax(0,1fr) minmax(220px,30%)" : "1fr" }}>
        <PnlByTrade T={T} rows={rows} desk={desk} />
        <ProfitDonut T={T} gainers={gainers.length} losers={losers.length} total={values.length} desk={desk} isMobile={isMobile} />
      </div>
    </section>
  );
}

// Horizontal P&L scale — one marker per trade, auto-scaled to the data range.
function PnlByTrade({ T, rows, desk }) {
  const vals = rows.map((r) => r.net).filter((v) => v != null);
  if (!vals.length) return <div style={{ borderRadius: 8, background: T.card, border: `1px solid ${T.border}`, padding: 12, color: T.textDim, fontSize: 12 }}>No priced trades yet.</div>;
  let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const padAmt = (hi - lo) * 0.12 || 100; lo -= padAmt; hi += padAmt;
  const span = hi - lo || 1;
  const x = (v) => `${((v - lo) / span) * 100}%`;
  // Nice-ish ticks: lo, 0, hi and the two midpoints.
  const ticks = [lo, (lo + 0) / 2, 0, hi / 2, hi].filter((v, i, a) => a.indexOf(v) === i);
  const zeroPct = ((0 - lo) / span) * 100;
  return (
    <section style={{ borderRadius: 8, background: T.card, border: `1px solid ${T.border}`, padding: "9px 10px", minWidth: 0 }} aria-label="P&L by trade">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <h3 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontSize: 15, fontWeight: 700 }}>P&L by trade</h3>
        <p style={{ margin: 0, color: T.textMuted, fontSize: 11 }}>If closed now</p>
      </div>
      <div style={{ position: "relative", height: 112, margin: "6px 12px 0" }}>
        {/* track: red left of zero, green right */}
        <div aria-hidden style={{ position: "absolute", top: 40, height: 8, width: "100%", borderRadius: 4, background: `linear-gradient(to right, ${T.danger}66 ${zeroPct}%, ${T.success}66 ${zeroPct}%)` }} />
        {ticks.map((v, i) => (
          <div key={i} style={{ position: "absolute", top: 0, bottom: 0, left: x(v) }}>
            <span aria-hidden style={{ position: "absolute", top: 38, height: Math.abs(v) < 1e-6 ? 13 : 11, width: 1, background: Math.abs(v) < 1e-6 ? T.text : T.textMuted }} />
            <span style={{ position: "absolute", top: 92, whiteSpace: "nowrap", fontSize: 10, color: T.textMuted, fontFamily: T.fontMono, transform: i === 0 ? "none" : i === ticks.length - 1 ? "translateX(-100%)" : "translateX(-50%)" }}>{money0(v) === "$0" ? "$0" : (v < 0 ? "−" : "+") + money0(v)}</span>
          </div>
        ))}
        {rows.map((r, idx) => {
          if (r.net == null) return null;
          const neg = r.net < 0;
          const lower = idx % 2 === 1; // stagger labels so they don't collide
          return (
            <div key={r.p.id} style={{ position: "absolute", top: 0, bottom: 0, left: x(r.net) }}>
              <span aria-hidden style={{ position: "absolute", height: 16, width: 1, top: lower ? 44 : 28, background: neg ? T.danger : T.success }} />
              <span aria-hidden style={{ position: "absolute", top: 39, left: -4, width: 8, height: 8, borderRadius: "50%", background: neg ? T.danger : T.success }} />
              <div style={{ position: "absolute", whiteSpace: "nowrap", fontSize: 11, top: lower ? 63 : 1, ...(neg ? { left: 0, textAlign: "left" } : { right: 0, textAlign: "right" }) }}>
                <div style={{ color: T.text, fontWeight: 700, fontFamily: T.fontMono }}>{r.p.sym} ${r.p.strike}</div>
                <div style={{ color: neg ? T.danger : T.success, fontFamily: T.fontMono }}>{signed(r.net)}</div>
              </div>
            </div>
          );
        })}
      </div>
      {rows.some((r) => r.net == null) && (
        <p style={{ margin: "6px 0 0", color: T.textMuted, fontSize: 11 }}>{rows.filter((r) => r.net == null).map((r) => `${r.p.sym} $${r.p.strike}`).join(", ")} · P&L unavailable (no share cost basis)</p>
      )}
    </section>
  );
}

// % of priced trades that are profitable — SVG donut (no image asset needed).
function ProfitDonut({ T, gainers, losers, total, desk, isMobile }) {
  const size = isMobile ? 84 : desk ? 96 : 90;
  const r = size / 2 - 6, cx = size / 2, circ = 2 * Math.PI * r;
  const pctWin = total ? (gainers / total) * 100 : 0;
  return (
    <section style={{ display: "flex", flexDirection: desk ? "column" : "row", alignItems: "center", justifyContent: "center", gap: desk ? 6 : 12, borderRadius: 8, background: T.card, border: `1px solid ${T.border}`, padding: "9px 10px" }} aria-label="Profitable trade share">
      <div style={{ position: "relative", display: "grid", placeItems: "center", flexShrink: 0 }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: "rotate(-90deg)" }} aria-hidden>
          <circle cx={cx} cy={cx} r={r} fill="none" stroke={T.border} strokeWidth={8} />
          <circle cx={cx} cy={cx} r={r} fill="none" stroke={T.success} strokeWidth={8} strokeLinecap="round"
            strokeDasharray={`${(pctWin / 100) * circ} ${circ}`} />
        </svg>
        <span style={{ position: "absolute", color: T.text, fontWeight: 800, fontSize: desk ? 22 : 20, fontFamily: T.fontMono }}>{pctWin.toFixed(0)}%</span>
      </div>
      <div style={{ display: "grid", gap: 2, textAlign: desk ? "center" : "left" }}>
        <h3 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontSize: 15, fontWeight: 700 }}>Profitable trades</h3>
        <p style={{ margin: 0, display: "flex", gap: 8, justifyContent: desk ? "center" : "flex-start", fontSize: 12, fontFamily: T.fontMono }}>
          <span style={{ color: T.success }}>{gainers} up</span><span style={{ color: T.danger }}>{losers} down</span>
        </p>
        <p style={{ margin: 0, color: T.textMuted, fontSize: 11 }}>Of {total} trades with P&L</p>
      </div>
    </section>
  );
}

// ── Collapsed position row ────────────────────────────────────────────────────
function PositionRow({ T, r, desk, isMobile, open, toggle, lots, onUpdateLive, onClose }) {
  const { p, c, dte, light, net, gainStock, callNet } = r;
  const tone = net == null ? T.textMuted : net < 0 ? T.danger : T.success;
  const DOT = { g: T.success, y: T.warn, r: T.danger };
  const cellLabel = { color: T.textDim, fontSize: 12 };

  const PnlBar = (
    <div style={{ display: "grid", gap: 4, minWidth: 0 }}>
      <div style={{ position: "relative", height: 12 }}>
        <span style={{ position: "absolute", left: 0, right: 0, top: 3, height: 6, borderRadius: 999, background: T.border }} />
        {callNet < 0 && <span style={{ position: "absolute", right: "50%", top: 3, height: 6, borderRadius: 999, background: T.danger, width: `${Math.min(50, Math.abs(callNet) / 40)}%` }} />}
        {gainStock > 0 && <span style={{ position: "absolute", left: "50%", top: 3, height: 6, borderRadius: 999, background: T.success, width: `${Math.min(50, gainStock / 40)}%` }} />}
        <span style={{ position: "absolute", top: 0, left: "50%", height: 12, width: 2, transform: "translateX(-50%)", borderRadius: 2, background: T.textMuted }} />
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 6, fontSize: 11, fontFamily: T.fontMono }}>
        {c.hasCostBasis
          ? <span style={{ color: callNet >= 0 ? T.success : T.danger }}>{signed(callNet)} call</span>
          : <span style={{ color: T.textMuted }}>Net only — add cost basis</span>}
        {c.hasCostBasis && <span style={{ color: gainStock >= 0 ? T.success : T.danger }}>{signed(gainStock)} stock</span>}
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
        {/* Position */}
        <div style={{ gridColumn: desk ? "auto" : "1 / 2", display: "grid", gap: 3, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span style={{ width: 9, height: 9, borderRadius: "50%", background: DOT[light.key], flexShrink: 0 }} />
            <span style={{ color: T.text, fontFamily: T.fontDisplay, fontSize: 17, fontWeight: 700 }}>{p.sym}</span>
            {p.liveStock > 0 && <span style={{ color: T.textDim, fontSize: 13, fontFamily: T.fontMono }}>· {money(p.liveStock)}</span>}
          </div>
          <div style={{ ...cellLabel }}>{(p.contracts || 1) * 100} shares · −{p.contracts || 1} call · {money(p.fillCall)}</div>
          <div style={{ color: T.textMuted, fontSize: 11 }}>{p.fillStock > 0 ? `Stock entry ${money(p.fillStock)}` : "No share cost basis"}</div>
        </div>

        {/* Strategy */}
        <div style={{ gridColumn: desk ? "auto" : "1 / 2", display: "grid", justifyItems: "start", gap: 3 }}>
          <span style={{ background: T.accentDim, color: T.accent, borderRadius: 5, padding: "4px 9px", fontSize: 12, fontWeight: 600, fontFamily: T.fontMono }}>Covered Call</span>
          {c.itm && <span style={{ color: T.warn, fontSize: 11, fontFamily: T.fontMono }}>ITM · above ${p.strike}</span>}
        </div>

        {/* Expiration (hidden on mobile stacked unless desk) */}
        <div style={{ display: desk ? "grid" : "none", gap: 3 }}>
          <span style={{ color: T.text, fontSize: 13, fontFamily: T.fontMono }}>{expFmt(p.expiry)} <span style={{ color: T.textMuted }}>({dte ?? "—"}d)</span></span>
          <span style={{ color: T.textDim, fontSize: 12 }}>${p.strike} strike</span>
        </div>

        {/* P&L at a glance */}
        <div style={{ gridColumn: desk ? "auto" : "1 / 4", minWidth: 0 }}>{PnlBar}</div>

        {/* Premium kept now (how much of the premium you'd walk away with if you
            closed here) + current share value underneath. */}
        <div title={`Premium kept if you closed now = premium received (${money(c.premium)}) − cost to close (${money(c.buyback)}). Below: current value of the ${c.shares} shares.`}
          style={{ gridColumn: desk ? "auto" : "2 / 3", gridRow: desk ? "auto" : "1", justifySelf: desk ? "start" : "end", textAlign: desk ? "left" : "right", display: "grid", gap: 2 }}>
          <span style={{ color: c.kept >= 0 ? T.success : T.danger, fontSize: 19, fontWeight: 800, fontFamily: T.fontMono }}>{signed(c.kept)}</span>
          <span style={{ color: T.textDim, fontSize: 11, fontFamily: T.fontMono }}>{c.marketValue > 0 ? `${money(c.marketValue)} shares` : "premium kept"}</span>
        </div>

        {/* Chevron */}
        <span style={{ gridColumn: desk ? "auto" : "3 / 4", gridRow: desk ? "auto" : "1", justifySelf: "center", alignSelf: "center", color: T.textDim, transform: open ? "rotate(180deg)" : "none", transition: "transform .15s" }}>▾</span>
      </button>
      {open && <TradeDetails T={T} r={r} desk={desk} isMobile={isMobile} lots={lots} onUpdateLive={onUpdateLive} onClose={onClose} />}
    </li>
  );
}

// ── Expanded trade details ────────────────────────────────────────────────────
function TradeDetails({ T, r, desk, isMobile, lots, onUpdateLive, onClose }) {
  const { p, c, dte, light, fill, calledGain } = r;
  const [bb, setBb] = useState(String((c.effLiveCall > 0 ? c.effLiveCall : (p.gtc ?? 0.1)).toFixed(2)));
  // Exit-target line on the chart: a % of premium (buy back to keep that %), or an
  // actual buy-back price. Editable + remembered per position.
  const [exitNum, setExitNum] = useState(String(p.exitPct ?? 50));
  const [exitMode, setExitMode] = useState(p.exitMode === "price" ? "price" : "pct");
  const exitN = Number(exitNum) || 0;
  const exitTarget = p.fillCall > 0 ? (
    exitMode === "pct"
      ? { value: p.fillCall * (1 - exitN / 100), label: `Buy back ${exitN}%`, dir: "down" }
      : { value: exitN, label: `Exit @ ${money(exitN)}`, dir: exitN <= p.fillCall ? "down" : "up" }
  ) : undefined;
  const itm = c.itm;
  const isExpDay = dte === 0;
  const n = c.contracts;
  const contract = `${p.sym} · $${p.strike} call · ${expFmt(p.expiry)} (${dte ?? "—"} days)`;
  // Plain-English "how you got into this position" line (from real position data).
  const openedTxt = Number.isFinite(p.openedAtMs)
    ? `opened ${new Date(p.openedAtMs).toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: "2-digit" })} (held ${Math.max(0, Math.round((Date.now() - p.openedAtMs) / 86400000))} days)`
    : "entry date not set";
  const story = `${p.sym} · ${n} Covered Call${n === 1 ? "" : "s"} ${openedTxt}`
    + (c.hasCostBasis ? ` · ${c.shares} shares bought at ${money(p.fillStock)} each` : "")
    + ` · ${n} call${n === 1 ? "" : "s"} sold at ${money(p.fillCall)}/share`
    + ` · Call now: ${(Number(p.liveCall) > 0 || c.effLiveCall > 0) ? money(c.effLiveCall) : "—"}`;

  const panel = { borderRadius: 8, border: `1px solid ${T.border}`, background: T.surface };
  const lbl = { color: T.textMuted, fontSize: 10, fontWeight: 700, letterSpacing: 1, fontFamily: T.fontMono };

  const levels = [
    ["NET COST BASIS", c.hasCostBasis ? money(c.basis) : "—"],
    ["STOCK BREAKEVEN", c.hasCostBasis ? money(c.breakeven) : "—"],
    ["STOCK MARK", p.liveStock > 0 ? money(p.liveStock) : "—"],
    ["MAX PROFIT", c.hasCostBasis ? signed(c.maxProfit) : "—", T.success, "If assigned"],
    ["EXIT NOW", c.hasCostBasis ? signed(c.close) : "—", c.close >= 0 ? T.success : T.danger, `At ${money(c.effLiveCall)} call mark`],
    ["BUY-TO-CLOSE LIMIT", money(p.gtc ?? 0.1), null, "Limit only · fill not assured", true],
  ];

  const drivers = c.hasCostBasis ? [
    ["Stock · " + c.shares + " shares", `${money(p.fillStock)} paid → ${money(p.liveStock)} mark`, c.stockPL],
    [`Short call · ${c.contracts} contract${c.contracts === 1 ? "" : "s"}`, `${money(c.premium)} premium · ${money(c.buyback)} to close`, c.kept],
    ["Net if closed now", "", c.close],
  ] : [];

  return (
    <div id={`w2-details-${p.id}`} style={{ background: T.card, padding: desk ? "18px 24px" : "14px 14px", display: "grid", gap: desk ? 16 : 13, borderTop: `1px solid ${T.border}` }}>
      <div style={{ display: "grid", gap: 3, gridTemplateColumns: desk ? "minmax(0,1fr) auto" : "1fr" }}>
        <h3 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontSize: 18, fontWeight: 700 }}>Trade details</h3>
        <p style={{ margin: 0, color: T.textDim, fontSize: 12, justifySelf: desk ? "end" : "start" }}>{contract}</p>
        {/* How you got into this position */}
        <p style={{ margin: 0, gridColumn: desk ? "1 / -1" : "auto", color: T.textMuted, fontSize: 13, lineHeight: 1.5 }}>{story}</p>
      </div>

      {/* Expiration-day / assignment framing */}
      {isExpDay && itm && (
        <div style={{ ...panel, borderColor: `${T.warn}66`, background: T.warnDim, padding: "10px 14px", color: T.text, fontSize: 12.5, lineHeight: 1.5 }}>
          ⏳ <b>Expires today · in the money by {money(Math.max(0, p.liveStock - p.strike))}/sh.</b> Buy the call back before 4:00 pm ET to keep the shares, or let them be called away at ${p.strike}.
        </div>
      )}

      {/* Two headline exit outcomes */}
      {c.hasCostBasis && (
        <section style={{ display: "grid", gap: 10, gridTemplateColumns: desk ? "1fr 1fr" : "1fr" }}>
          <div style={{ ...panel, borderColor: `${T.success}55`, background: T.successDim, padding: "11px 14px", display: "grid", gap: 4 }}>
            <p style={{ ...lbl, color: T.success, margin: 0 }}>HOLD FOR EXPIRATION</p>
            <p style={{ margin: 0, color: T.success, fontSize: 17, fontWeight: 700, fontFamily: T.fontMono }}>{signed(c.maxProfit)} max profit if assigned</p>
            <p style={{ margin: 0, color: T.textDim, fontSize: 12 }}>Sell {c.shares} shares at ${p.strike}. No buy-back cost.</p>
          </div>
          <div style={{ ...panel, padding: "11px 14px", display: "grid", gap: 4 }}>
            <p style={{ ...lbl, color: T.warn, margin: 0 }}>BUY BACK TO KEEP SHARES</p>
            <p style={{ margin: 0, color: T.text, fontSize: 17, fontWeight: 700, fontFamily: T.fontMono }}>{money(c.buyback)} to close the call</p>
            <p style={{ margin: 0, color: T.textDim, fontSize: 12 }}>Pay {money(c.effLiveCall)}/sh at the mark. Your {c.shares} shares stay invested.</p>
          </div>
        </section>
      )}

      {/* What's driving P&L + working buy-back order */}
      <div style={{ display: "grid", gap: 12, gridTemplateColumns: desk ? "1.08fr 1fr" : "1fr" }}>
        {c.hasCostBasis && (
          <section style={{ ...panel, padding: "13px 16px", display: "grid", gap: 9 }}>
            <h4 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontSize: 15, fontWeight: 600 }}>What's driving P&L</h4>
            <dl style={{ margin: 0, display: "grid", gap: 9 }}>
              {drivers.map(([title, note, amount], i) => (
                <div key={title} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, ...(i === drivers.length - 1 ? { borderTop: `1px solid ${T.border}`, paddingTop: 8 } : {}) }}>
                  <dt style={{ color: T.text, fontSize: 13 }}>{title}{note && <span style={{ display: "block", color: T.textDim, fontSize: 12 }}>{note}</span>}</dt>
                  <dd style={{ margin: 0, color: amount >= 0 ? T.success : T.danger, fontWeight: 700, fontSize: 15, fontFamily: T.fontMono, flexShrink: 0 }}>{signed(amount)}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        <section style={{ ...panel, padding: "13px 16px", display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <h4 style={{ margin: 0, color: T.text, fontFamily: T.fontDisplay, fontSize: 15, fontWeight: 600 }}>Working buy-back order</h4>
            <span style={{ background: light.key === "r" ? T.dangerDim : light.key === "y" ? T.warnDim : T.successDim, color: light.key === "r" ? T.danger : light.key === "y" ? T.warn : T.success, borderRadius: 5, padding: "3px 8px", fontSize: 11, fontWeight: 700, fontFamily: T.fontMono }}>{light.label} · {Math.round(light.delta * 100)}%</span>
          </div>
          <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, maxWidth: 280 }}>
            {[["GTC LIMIT", money(p.gtc ?? 0.1), gtcWorking(p) ? p.gtcStatus : null], ["CALL MARK", money(c.effLiveCall), p.callQuoteMs ? clockTime(p.callQuoteMs) : null]].map(([k, v, sub]) => (
              <div key={k} style={{ display: "grid", gap: 3 }}>
                <dt style={lbl}>{k}</dt>
                <dd style={{ margin: 0, color: T.text, fontSize: 18, fontWeight: 700, fontFamily: T.fontMono }}>{v}</dd>
                {sub && <dd style={{ margin: 0, color: T.textDim, fontSize: 11 }}>{sub}</dd>}
              </div>
            ))}
          </dl>
          {itm && Number(p.gtc) > 0 && Number(p.gtc) < c.intrinsic && (
            <p style={{ margin: 0, background: T.warnDim, color: T.warn, borderRadius: 5, padding: "6px 9px", fontSize: 11, lineHeight: 1.45 }}>The call is in the money. The {money(p.gtc)} limit is below its {money(c.intrinsic)}/sh intrinsic value — it can't fill.</p>
          )}
        </section>
      </div>

      {/* Levels strip */}
      <dl style={{ margin: 0, display: "grid", gridTemplateColumns: desk ? "repeat(5,minmax(0,1fr)) 1.25fr" : "repeat(2,minmax(0,1fr))", gap: 10, background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, padding: desk ? "11px 15px" : "10px 12px" }}>
        {levels.map(([title, value, color, note, boxed]) => (
          <div key={title} style={{ display: "grid", gap: 3, minWidth: 0, ...(boxed ? { border: `1px solid ${T.border}`, borderRadius: 6, background: T.card, padding: "7px 10px" } : {}) }}>
            <dt style={{ ...lbl, color: boxed ? T.accent : T.textMuted }}>{title}</dt>
            <dd style={{ margin: 0, color: color || T.text, fontSize: 15, fontWeight: 700, fontFamily: T.fontMono }}>{value}</dd>
            {note && <dd style={{ margin: 0, color: T.textDim, fontSize: 11 }}>{note}</dd>}
          </div>
        ))}
      </dl>

      {/* Exit-target control — drives the gold line on the chart */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ color: T.textMuted, fontSize: 10, fontWeight: 700, letterSpacing: 1, fontFamily: T.fontMono }}>EXIT TARGET</span>
        <input value={exitNum} onChange={(e) => setExitNum(e.target.value)} onBlur={() => onUpdateLive(p.id, { exitPct: Number(exitNum) || 0 })}
          style={{ width: 80, minHeight: 34, padding: "0 10px", border: `1px solid ${T.border}`, borderRadius: 8, background: T.inputBg || T.card, color: T.text, fontFamily: T.fontMono, fontSize: 13 }} />
        <div style={{ display: "inline-flex", border: `1px solid ${T.border}`, borderRadius: 8, overflow: "hidden" }}>
          {[{ id: "pct", lbl: "%" }, { id: "price", lbl: "$" }].map((m) => (
            <button key={m.id} onClick={() => { setExitMode(m.id); onUpdateLive(p.id, { exitMode: m.id }); }}
              style={{ padding: "7px 12px", border: "none", cursor: "pointer", background: exitMode === m.id ? T.accent : "transparent", color: exitMode === m.id ? "#0A0A0A" : T.textDim, fontFamily: T.fontMono, fontSize: 12, fontWeight: 700 }}>{m.lbl}</button>
          ))}
        </div>
        <span style={{ color: T.textDim, fontSize: 11, fontFamily: T.fontMono }}>
          {exitMode === "pct" ? `buy back at ${money(p.fillCall * (1 - exitN / 100))}/sh — keep ${exitN}% of premium` : `buy-back price ${money(exitN)}/sh`}
        </span>
      </div>

      {/* Price / buy-back history chart (real) */}
      <div style={{ ...panel, padding: desk ? 12 : 8 }}>
        <WorkingPositionChart
          symbol={p.sym} strike={p.strike} breakeven={c.breakeven}
          currentPrice={p.liveStock} entryStock={p.fillStock} expiry={p.expiry}
          openedAtMs={p.openedAtMs} gtc={p.gtc ?? 0.1} keeps={fill.gtcKeep}
          contracts={p.contracts || 1} entryCall={p.fillCall} currentCall={p.liveCall}
          iv={(p.iv || 25) / 100} daysToExpiry={dte}
          exitTarget={exitTarget}
          onSetEntry={(ms) => onUpdateLive(p.id, { openedAtMs: ms })}
        />
      </div>

      {/* Exit actions — same writes as the Working tab */}
      <section style={{ display: "grid", gap: 7 }}>
        <h4 style={{ ...lbl, color: T.accent, margin: 0 }}>EXIT THIS COVERED CALL</h4>
        <div style={{ display: "grid", gridTemplateColumns: desk ? "repeat(3,1fr)" : "1fr", gap: 10 }}>
          <div style={{ ...panel, padding: 12 }}>
            <div style={{ color: T.text, fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Buy back</div>
            <input value={bb} onChange={(e) => setBb(e.target.value)} style={{ width: "100%", boxSizing: "border-box", minHeight: 36, padding: "0 10px", border: `1px solid ${T.border}`, borderRadius: 8, background: T.inputBg || T.card, color: T.text, fontFamily: T.fontMono, fontSize: 13 }} />
            <div style={{ color: (c.premium - Number(bb) * c.shares) >= 0 ? T.success : T.danger, fontSize: 11, fontFamily: T.fontMono, marginTop: 6 }}>Net on call {signed(c.premium - (Number(bb) || 0) * c.shares)}</div>
            <button onClick={() => onClose(p.id, "bought", { buyback: Number(bb) || 0 })} style={btn(T)}>Record buy back</button>
          </div>
          <div style={{ ...panel, padding: 12, opacity: isExpDay && itm ? 0.6 : 1 }}>
            <div style={{ color: T.text, fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Expired</div>
            <div style={{ color: isExpDay && itm ? T.warn : T.textDim, fontSize: 12, marginBottom: 8, lineHeight: 1.4 }}>{isExpDay && itm ? "⚠ ITM at expiry — it won't expire worthless." : `Keeps all ${money(c.premium)} premium.`}</div>
            <button onClick={() => onClose(p.id, "expired")} disabled={isExpDay && itm} style={{ ...btn(T), cursor: isExpDay && itm ? "not-allowed" : "pointer" }}>Mark expired</button>
          </div>
          <div style={{ ...panel, padding: 12 }}>
            <div style={{ color: T.text, fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Called away</div>
            <div style={{ color: T.textDim, fontSize: 12, marginBottom: 8, lineHeight: 1.4 }}>Sells {c.shares} shares at ${p.strike}.{calledGain != null ? ` Realized gain ${signed(calledGain)}.` : ""}</div>
            <button onClick={() => onClose(p.id, "called")} style={btn(T)}>Mark called</button>
          </div>
        </div>
      </section>
    </div>
  );
}

const btn = (T) => ({ marginTop: 8, width: "100%", padding: "8px 10px", borderRadius: 6, border: `1px solid ${T.border}`, background: T.card, color: T.text, fontFamily: T.fontMono, fontSize: 12, cursor: "pointer" });
