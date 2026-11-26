// ─── src/components/SymbolSearch.jsx ─────────────────────────────────────────
// Reusable two-state symbol combobox: type a ticker to filter PRELOADED_TICKERS,
// or click/focus with an empty field to scan Recent picks. A Material "refresh"
// icon on the right analyzes/loads whatever symbol is in the field.
//
// Recents are shared via the same localStorage key the Selection tab writes to
// (rt_recentSymbols), so both pickers stay in sync.

import { useState, useEffect, useRef } from "react";
import { useTheme } from "../contexts/ThemeContext";
import { PRELOADED_TICKERS } from "../data/tickers";

const RECENT_KEY = "rt_recentSymbols";

export default function SymbolSearch({ symbol, onSelect, popular = [], placeholder = "Type a symbol or browse…" }) {
  const { T } = useTheme();
  const font = T.fontMono;
  const [text, setText] = useState(symbol || "");
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState(() => {
    try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); } catch { return []; }
  });
  const ref = useRef(null);

  useEffect(() => { setText(symbol || ""); }, [symbol]);

  // Record the active symbol into the shared recents list (most-recent-first, max 5).
  useEffect(() => {
    if (!symbol) return;
    setRecent((prev) => {
      const next = [symbol, ...prev.filter((s) => s !== symbol)].slice(0, 5);
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  }, [symbol]);

  useEffect(() => {
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const query = text.trim().toUpperCase();
  const matches = (open && query && query !== symbol)
    ? PRELOADED_TICKERS.filter((t) => t.symbol.startsWith(query) || t.name.toUpperCase().includes(query)).slice(0, 6)
    : [];

  const pick = (sym) => {
    const s = String(sym || "").toUpperCase().trim();
    if (!s) return;
    setText(s); setOpen(false); onSelect?.(s);
  };

  const headerStyle = { padding: "8px 12px", fontSize: 10, color: T.textMuted || T.textDim, textTransform: "uppercase", letterSpacing: "1px", fontFamily: font };
  const rowHover = (on) => (e) => { e.currentTarget.style.background = on ? T.surface : "transparent"; };

  return (
    <div style={{ position: "relative", width: "100%" }} ref={ref}>
      <div style={{ display: "flex", alignItems: "center", background: T.surface, border: `1px solid ${open ? T.accent : T.border}`, borderRadius: 8, padding: "4px 12px" }}>
        <span style={{ color: T.accent, fontWeight: 700, fontSize: 14, fontFamily: font }}>$</span>
        <input
          value={text}
          onChange={(e) => { setText(e.target.value.toUpperCase()); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); pick(query); } }}
          placeholder={placeholder}
          aria-label="Symbol search"
          style={{ background: "transparent", border: "none", color: T.text, padding: "8px 10px", width: "100%", outline: "none", fontFamily: font, fontSize: 14, fontWeight: 600 }}
        />
        <button onClick={() => pick(query || symbol)} title="Analyze symbol" aria-label="Analyze symbol"
          style={{ flexShrink: 0, marginLeft: 8, background: T.accentDim, border: `1px solid ${T.accent}44`, color: T.accent, cursor: "pointer", padding: 0, width: 32, height: 32, borderRadius: 8, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
          <svg xmlns="http://www.w3.org/2000/svg" height="20" width="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 6v3l4-4-4-4v3c-4.42 0-8 3.58-8 8 0 1.57.46 3.03 1.24 4.26L6.7 14.8c-.45-.83-.7-1.79-.7-2.8 0-3.31 2.69-6 6-6zm6.76 1.74L17.3 9.2c.44.84.7 1.79.7 2.8 0 3.31-2.69 6-6 6v-3l-4 4 4 4v-3c4.42 0 8-3.58 8-8 0-1.57-.46-3.03-1.24-4.26z"/></svg>
        </button>
      </div>

      {open && (
        <div style={{ position: "absolute", top: "100%", left: 0, right: 0, background: T.card, border: `1px solid ${T.border}`, borderRadius: 8, marginTop: 4, zIndex: 100, maxHeight: 300, overflowY: "auto", boxShadow: "0 10px 30px #00000044" }}>
          {matches.length > 0 ? (
            <>
              <div style={headerStyle}>Matches</div>
              {matches.map((m) => (
                <div key={m.symbol} onClick={() => pick(m.symbol)} onMouseEnter={rowHover(true)} onMouseLeave={rowHover(false)}
                  style={{ padding: "10px 12px", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: `1px solid ${T.border}22` }}>
                  <span style={{ color: T.text, fontWeight: 700, fontSize: 14 }}>{m.symbol}</span>
                  <span style={{ color: T.textDim, fontSize: 11, fontFamily: font, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 220 }}>{m.name}</span>
                </div>
              ))}
            </>
          ) : query && query !== symbol ? (
            <div onClick={() => pick(query)} onMouseEnter={rowHover(true)} onMouseLeave={rowHover(false)}
              style={{ padding: "12px", cursor: "pointer", color: T.accent, fontSize: 13, display: "flex", alignItems: "center", gap: 8 }}>
              <span>+</span><span>Analyze <strong>{query}</strong></span>
            </div>
          ) : (recent.length > 0 || popular.length > 0) ? (
            <>
              {recent.length > 0 && (
                <>
                  <div style={headerStyle}>Recent</div>
                  {recent.map((sym) => (
                    <div key={`r-${sym}`} onClick={() => pick(sym)}
                      onMouseEnter={(e) => { if (sym !== symbol) e.currentTarget.style.background = T.surface; }}
                      onMouseLeave={(e) => { if (sym !== symbol) e.currentTarget.style.background = "transparent"; }}
                      style={{ padding: "10px 12px", cursor: "pointer", display: "flex", alignItems: "center", gap: 6, background: sym === symbol ? T.accentDim : "transparent" }}>
                      <span style={{ fontSize: 11, opacity: 0.6 }}>🕐</span>
                      <span style={{ color: sym === symbol ? T.accent : T.text, fontWeight: 600 }}>{sym}</span>
                    </div>
                  ))}
                </>
              )}
              {popular.length > 0 && (
                <>
                  <div style={headerStyle}>Popular</div>
                  {popular.map((sym) => (
                    <div key={`p-${sym}`} onClick={() => pick(sym)}
                      onMouseEnter={(e) => { if (sym !== symbol) e.currentTarget.style.background = T.surface; }}
                      onMouseLeave={(e) => { if (sym !== symbol) e.currentTarget.style.background = "transparent"; }}
                      style={{ padding: "10px 12px", cursor: "pointer", display: "flex", alignItems: "center", gap: 6, background: sym === symbol ? T.accentDim : "transparent" }}>
                      <span style={{ fontSize: 11, opacity: 0.6 }}>★</span>
                      <span style={{ color: sym === symbol ? T.accent : T.text, fontWeight: 600 }}>{sym}</span>
                    </div>
                  ))}
                </>
              )}
            </>
          ) : (
            <div style={{ padding: "12px", color: T.textDim, fontSize: 12, fontFamily: font }}>Type a ticker to search…</div>
          )}
        </div>
      )}
    </div>
  );
}
