// ─── src/components/OptionsClosedTable.jsx ───────────────────────────────────
// Shared closed-options archive: expandable rows with realized P&L, a lifecycle
// chart, inline edits, and delete. Used by the Options History tab and embedded
// as the "Archive" section on the Options Working tab. Pass the raw `closed`
// array (sorted here, newest first); totals/stats are computed by the parent.

import { useState } from "react";
import { closedOptionPnL, optType, isLong } from "../lib/optionsMath";
import ClosedTradeChart from "./ClosedTradeChart";

const usd = (n, signed) => {
  const a = Math.abs(n || 0);
  const s = "$" + a.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (signed) return a < 0.005 ? "$0.00" : (n > 0 ? "+" : "−") + s;
  return (n < -0.005 ? "−" : "") + s;
};
const MON3 = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const csExp = (iso) => { const [y, m, d] = String(iso || "").split("-").map(Number); return y ? `${d} ${MON3[(m || 1) - 1]} ${String(y).slice(-2)}` : ""; };
const msToDate = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : "");
const dateToMs = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + "T00:00:00").getTime() : null);

const howLabel = (r) => {
  if (r.how === "expired") return "Expired worthless";
  if (r.how === "exercised") return isLong(r) ? "Exercised" : "Assigned";
  return isLong(r) ? "Sold to close" : "Bought to close";
};
const chartReason = (how) => (how === "expired" ? "expired" : how === "exercised" ? "called" : "sold");

const COLS = "150px 90px 70px 100px 130px 130px 26px";

export default function OptionsClosedTable({ T, closed, updateClosed, deleteClosed }) {
  const [open, setOpen] = useState({});
  const font = T.fontMono;
  const rows = [...(closed || [])].sort((a, b) => (b.closedOnMs || 0) - (a.closedOnMs || 0));
  const cell = { fontFamily: font, fontSize: 12.5, color: T.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", paddingRight: 6 };

  return (
    <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: T.r || 10, padding: 0, overflowX: "auto", marginBottom: 16 }}>
      <div style={{ minWidth: 700 }}>
        <div style={{ display: "grid", gridTemplateColumns: COLS, padding: "9px 16px", borderBottom: `1px solid ${T.border}` }}>
          {["Contract", "Side", "Strike", "Closed", "Entry → Exit", "Realized", ""].map((h, i) => (
            <div key={i} style={{ color: T.textDim, fontSize: 9, fontFamily: font, letterSpacing: 0.5, textTransform: "uppercase", fontWeight: 600 }}>{h}</div>
          ))}
        </div>
        {rows.map((r) => {
          const isOpen = !!open[r.id];
          const p = closedOptionPnL(r);
          const long = isLong(r);
          return (
            <div key={r.id} style={{ borderBottom: `1px solid ${T.border}`, background: isOpen ? T.card : "transparent" }}>
              <div onClick={() => setOpen((o) => ({ ...o, [r.id]: !o[r.id] }))} style={{ cursor: "pointer", padding: "10px 16px", display: "grid", gridTemplateColumns: COLS, alignItems: "center" }}>
                <div style={{ ...cell, fontWeight: 700 }}>{r.sym} {optType(r)} {csExp(r.expiry)}</div>
                <div style={{ ...cell, color: long ? T.success : T.danger, fontWeight: 700 }}>{long ? "LONG" : "SHORT"} ×{p.qty}</div>
                <div style={cell}>{usd(r.strike)}</div>
                <div style={{ ...cell, color: T.textDim }}>{r.closedOn}</div>
                <div style={cell}>{p.premiumKnown ? usd(r.fillPrice) : "—"} → {usd(r.exitPrice)}</div>
                <div style={{ ...cell, color: p.pl == null ? T.textDim : p.pl >= 0 ? T.success : T.danger, fontWeight: 700 }}>
                  {p.pl == null ? "add entry" : usd(p.pl, true)}
                  <div style={{ color: T.textDim, fontSize: 10, fontWeight: 400 }}>{howLabel(r)}{p.daysHeld != null ? ` · ${p.daysHeld}d` : ""}</div>
                </div>
                <div style={{ ...cell, textAlign: "right", color: T.textDim, transform: isOpen ? "rotate(180deg)" : "none" }}>▾</div>
              </div>
              {isOpen && <OptionClosedDetail T={T} r={r} p={p} onUpdate={updateClosed} onDelete={deleteClosed} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function OptionClosedDetail({ T, r, p, onUpdate, onDelete }) {
  const font = T.fontMono;
  const [confirmDel, setConfirmDel] = useState(false);
  const box = { textAlign: "center", padding: "10px 8px", borderRadius: 8, background: T.card, border: `1px solid ${T.border}` };
  const lbl = { color: T.textDim, fontSize: 9, fontFamily: font, letterSpacing: 1, textTransform: "uppercase" };
  const val = { fontSize: 16, fontWeight: 700, fontFamily: font, marginTop: 4 };
  const editStyle = { width: 120, minHeight: 36, padding: "0 10px", border: `1px solid ${T.border}`, borderRadius: 8, background: T.inputBg || T.card, color: T.text, fontFamily: font, fontSize: 13 };
  const call = optType(r) === "CALL";
  const breakeven = (Number(r.strike) > 0 && p.premiumKnown) ? (call ? Number(r.strike) + r.fillPrice : Number(r.strike) - r.fillPrice) : null;
  const ghost = { padding: "7px 12px", borderRadius: 6, border: `1px solid ${T.border}`, background: "transparent", color: T.textDim, fontFamily: font, fontSize: 12, cursor: "pointer" };

  return (
    <div style={{ padding: "4px 18px 18px", borderTop: `1px solid ${T.border}` }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(96px, 1fr))", gap: 8, margin: "14px 0" }}>
        <div style={box}><div style={lbl}>{p.long ? "Paid" : "Received"}</div><div style={{ ...val, color: T.text }}>{p.entryVal != null ? usd(Math.abs(p.entryVal)) : "—"}</div></div>
        <div style={box}><div style={lbl}>Exit value</div><div style={{ ...val, color: T.text }}>{usd(p.exitVal)}</div></div>
        <div style={box}><div style={lbl}>Realized</div><div style={{ ...val, color: p.pl == null ? T.textDim : p.pl >= 0 ? T.success : T.danger }}>{p.pl == null ? "—" : usd(p.pl, true)}</div></div>
        <div style={box}><div style={lbl}>Breakeven</div><div style={{ ...val, color: T.warn }}>{breakeven != null ? usd(breakeven) : "—"}</div></div>
        <div style={box}><div style={lbl}>Days held</div><div style={{ ...val, color: T.text }}>{p.daysHeld != null ? p.daysHeld : "—"}</div></div>
      </div>
      {!p.premiumKnown && <div style={{ color: T.warn || T.warning, fontSize: 11, fontFamily: font, marginBottom: 10 }}>Entry price unknown — enter "Entry price / sh" below to compute realized P&L.</div>}

      <ClosedTradeChart
        symbol={r.sym} strike={r.strike} breakeven={breakeven}
        entryStock={r.fillUnderlying} entryMs={r.openedAtMs}
        exitMs={r.closedOnMs} exitStock={r.exitUnderlying} exitReason={chartReason(r.how)}
      />

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 14, alignItems: "flex-end" }}>
        <label style={{ fontSize: 11, color: T.textDim }}>Entry date<br /><input type="date" defaultValue={msToDate(r.openedAtMs)} onChange={(e) => { const ms = dateToMs(e.target.value); if (ms) onUpdate?.(r.id, { openedAtMs: ms }); }} style={editStyle} /></label>
        <label style={{ fontSize: 11, color: T.textDim }}>Exit date<br /><input type="date" defaultValue={msToDate(r.closedOnMs)} onChange={(e) => { const ms = dateToMs(e.target.value); if (ms) onUpdate?.(r.id, { closedOnMs: ms, closedOn: e.target.value }); }} style={editStyle} /></label>
        <label style={{ fontSize: 11, color: T.textDim }}>Outcome<br /><select defaultValue={r.how} onChange={(e) => onUpdate?.(r.id, { how: e.target.value })} style={{ ...editStyle, width: 150 }}><option value="sold">Sold / bought to close</option><option value="expired">Expired worthless</option><option value="exercised">Exercised / assigned</option></select></label>
        <label style={{ fontSize: 11, color: T.textDim }}>Entry price / sh<br /><input defaultValue={r.fillPrice ?? ""} placeholder="—" onBlur={(e) => onUpdate?.(r.id, { fillPrice: e.target.value === "" ? null : (Number(e.target.value) || 0) })} style={editStyle} /></label>
        <label style={{ fontSize: 11, color: T.textDim }}>Exit price / sh<br /><input defaultValue={r.exitPrice ?? ""} onBlur={(e) => onUpdate?.(r.id, { exitPrice: Number(e.target.value) || 0 })} style={editStyle} /></label>
        <div style={{ marginLeft: "auto" }}>
          {confirmDel ? (
            <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <span style={{ color: T.danger, fontSize: 11, fontFamily: font }}>Remove from history?</span>
              <button onClick={() => onDelete?.(r.id)} style={{ ...ghost, color: T.danger, borderColor: T.danger, fontWeight: 700 }}>Delete</button>
              <button onClick={() => setConfirmDel(false)} style={ghost}>Cancel</button>
            </span>
          ) : <button onClick={() => setConfirmDel(true)} style={ghost}>Delete</button>}
        </div>
      </div>
    </div>
  );
}
