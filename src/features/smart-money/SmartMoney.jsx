// SmartMoney.jsx - drop-in views for RivetTrade (React + Firebase v9 modular).
// Reads what functions/smartMoney/index.js writes. Rendered by the "Smart Money"
// product mode in src/views/Dashboard.jsx.
import { useEffect, useMemo, useState } from "react";
import { collection, doc, documentId, getDoc, getDocs, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { db } from "../../firebase"; // existing Firestore instance (src/firebase.js)
import "./SmartMoney.css";

const usd = (n) => {
  const a = Math.abs(n), s = n < 0 ? "-" : n > 0 ? "+" : "";
  return a >= 1e9 ? `${s}$${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(0)}M` : `${s}$${(a / 1e3).toFixed(0)}K`;
};
// Diverging blue (adds) <-> gray <-> red (cuts). Text stays in text ink.
const heat = (v, max) => {
  const t = Math.min(Math.abs(v) / (max || 1), 1);
  const pole = v >= 0 ? "#257de0" : "#d93a2f";
  return `color-mix(in oklab, ${pole} ${Math.round(t * 100)}%, var(--sm-mid))`;
};
const ACTION = { new: "New", add: "Added", trim: "Trimmed", firesale: "Firesale", exit: "Exited", activist: "13D stake", stake: "13G stake", insider: "Form 4" };

export default function SmartMoney({ userPositions = [] }) {
  const [tab, setTab] = useState("moves");
  return (
    <div className="sm">
      <nav className="sm-tabs">
        {[["moves", "Fund moves"], ["rotation", "Rotation heatmap"], ["flow", "Today's flow"], ["mine", "My positions"]].map(([k, l]) => (
          <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>
        ))}
      </nav>
      {tab === "moves" && <FundMoves />}
      {tab === "rotation" && <Rotation />}
      {tab === "flow" && <FlowHeatmap />}
      {tab === "mine" && <MyPositionSignals positions={userPositions} />}
    </div>
  );
}

function FundMoves() {
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState("all");
  useEffect(() => onSnapshot(query(collection(db, "fundEvents"), orderBy("filedAt", "desc"), limit(300)),
    (s) => setRows(s.docs.map((d) => ({ id: d.id, ...d.data() })))), []);
  const shown = filter === "all" ? rows : rows.filter((r) => r.action === filter);
  return (
    <section>
      <div className="sm-chips">
        {["all", "new", "add", "trim", "firesale", "exit", "activist"].map((a) => (
          <button key={a} aria-pressed={filter === a} onClick={() => setFilter(a)}>{a === "all" ? "All" : ACTION[a]}</button>
        ))}
      </div>
      <table className="sm-table">
        <thead><tr><th>Fund</th><th>Ticker</th><th>Action</th><th className="num">Est. $ moved</th><th className="num">% of fund</th><th>Filed</th><th>Form</th></tr></thead>
        <tbody>{shown.map((r) => (
          <tr key={r.id}>
            <td>{r.fund}</td><td><b>{r.ticker || "n/a"}</b>{r.putCall && <small> {r.putCall}s</small>}</td>
            <td><span className={`sm-act sm-${r.action}`}>{ACTION[r.action]}</span></td>
            <td className="num">{r.deltaUSD != null ? usd(r.deltaUSD) : "n/a"}</td>
            <td className="num">{r.weight != null ? `${(r.weight * 100).toFixed(1)}%` : "n/a"}</td>
            <td>{r.filedAt}</td><td><a href={r.url} target="_blank" rel="noreferrer">{r.form}</a></td>
          </tr>))}
        </tbody>
      </table>
    </section>
  );
}

function Rotation() {
  const [cells, setCells] = useState([]);
  useEffect(() => { (async () => {
    const s = await getDocs(query(collection(db, "rotation"), orderBy(documentId(), "desc"), limit(1)));
    setCells(s.docs[0]?.data().cells || []);
  })(); }, []);
  const funds = [...new Set(cells.map((c) => c.fund))];
  const sectors = [...new Set(cells.map((c) => c.sector))].sort();
  const max = Math.max(...cells.map((c) => Math.abs(c.deltaUSD)), 1);
  const get = (f, s) => cells.find((c) => c.fund === f && c.sector === s)?.deltaUSD || 0;
  return (
    <div className="sm-grid" style={{ gridTemplateColumns: `minmax(120px,auto) repeat(${sectors.length}, minmax(56px,1fr))` }}>
      <span />{sectors.map((s) => <span key={s} className="sm-colh">{s}</span>)}
      {funds.map((f) => [<span key={f} className="sm-rowh">{f}</span>,
        ...sectors.map((s) => { const v = get(f, s); return (
          <span key={f + s} className="sm-cell" style={{ background: heat(v, max) }} title={`${f} · ${s}: ${usd(v)}`}>{v ? usd(v) : ""}</span>); })])}
    </div>
  );
}

function FlowHeatmap() {
  const [rows, setRows] = useState([]);
  const [pick, setPick] = useState(null);
  const day = new Date().toISOString().slice(0, 10);
  useEffect(() => onSnapshot(collection(db, `flow/${day}/tickers`), (s) => setRows(s.docs.map((d) => d.data()))), [day]);
  const bySector = useMemo(() => rows.reduce((m, r) => ((m[r.sector] ??= []).push(r), m), {}), [rows]);
  const max = Math.max(...rows.map((r) => Math.abs(r.netPrem)), 1);
  const total = rows.reduce((s, r) => s + r.callPrem + r.putPrem, 0) || 1;
  return (
    <section className="sm-flow">
      <div className="sm-tiles">
        {Object.entries(bySector).map(([sec, list]) => (
          <div key={sec} className="sm-sector"><h4>{sec}</h4>
            <div className="sm-tilerow">{list.sort((a, b) => b.callPrem + b.putPrem - a.callPrem - a.putPrem).map((r) => (
              <button key={r.ticker} className="sm-tile" onClick={() => setPick(r)}
                style={{ flexGrow: (r.callPrem + r.putPrem) / total * 100, background: heat(r.netPrem, max) }}>
                <b>{r.ticker}</b><small>{usd(r.netPrem)}</small>
              </button>))}
            </div>
          </div>))}
      </div>
      {pick && <aside className="sm-detail"><h3>{pick.ticker} unusual contracts</h3>
        <table className="sm-table"><thead><tr><th>Contract</th><th className="num">Vol</th><th className="num">OI</th><th className="num">Vol/OI</th><th className="num">Premium</th><th>Fill</th></tr></thead>
          <tbody>{pick.unusual.map((c) => (
            <tr key={c.symbol}><td>{c.exp} {c.strike}{c.side[0]}</td><td className="num">{c.volume.toLocaleString()}</td>
              <td className="num">{c.openInterest.toLocaleString()}</td><td className="num">{c.volOI}x</td><td className="num">{usd(c.premium)}</td><td>{c.aggressor}</td></tr>))}
          </tbody></table></aside>}
    </section>
  );
}

function MyPositionSignals({ positions }) {
  const [events, setEvents] = useState([]);
  const [flow, setFlow] = useState({});
  const tickers = [...new Set(positions.map((p) => p.underlying))];
  useEffect(() => { (async () => {
    const day = new Date().toISOString().slice(0, 10);
    const ev = await getDocs(query(collection(db, "fundEvents"), orderBy("filedAt", "desc"), limit(500)));
    setEvents(ev.docs.map((d) => d.data()).filter((e) => tickers.includes(e.ticker)));
    const f = {};
    for (const t of tickers) { const s = await getDoc(doc(db, `flow/${day}/tickers/${t}`)); if (s.exists()) f[t] = s.data(); }
    setFlow(f);
  })(); }, [tickers.join()]);
  return (
    <table className="sm-table">
      <thead><tr><th>Underlying</th><th>Fund activity</th><th className="num">Put/Call</th><th className="num">Net premium</th><th>Signal</th></tr></thead>
      <tbody>{tickers.map((t) => {
        const ev = events.filter((e) => e.ticker === t);
        const cuts = ev.filter((e) => ["trim", "firesale", "exit"].includes(e.action)).length;
        const f = flow[t];
        const caution = cuts >= 2 || (f && f.pcRatio > 1.5);
        return (<tr key={t}><td><b>{t}</b></td><td>{ev.length ? ev.slice(0, 3).map((e) => `${e.fund}: ${ACTION[e.action]}`).join(" · ") : "None filed"}</td>
          <td className="num">{f?.pcRatio ?? "n/a"}</td><td className="num">{f ? usd(f.netPrem) : "n/a"}</td>
          <td>{caution ? "⚠ Review before writing calls" : "No flags"}</td></tr>);
      })}</tbody>
    </table>
  );
}
