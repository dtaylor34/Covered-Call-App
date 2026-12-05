// edgar.js - FREE institutional data from SEC EDGAR (no API key).
// SEC rules: send a real User-Agent with contact email, stay <= 10 requests/sec.
// Docs: https://www.sec.gov/search-filings/edgar-application-programming-interfaces
//
// CommonJS module (functions/ is CommonJS). Node 22 provides global fetch.

const UA = "Rivet Studio RivetTrade dtaylor@rivet-studio.com";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function secGet(url, as = "json") {
  await sleep(120); // ~8 req/sec, under the SEC limit
  const res = await fetch(url, { headers: { "User-Agent": UA, "Accept-Encoding": "gzip, deflate" } });
  if (!res.ok) throw new Error(`SEC ${res.status} ${url}`);
  return as === "json" ? res.json() : res.text();
}

const pad = (cik) => String(cik).replace(/\D/g, "").padStart(10, "0");

// Form types we care about. 13D/G were renamed "SCHEDULE 13D/G" in Dec 2024; keep old names for history.
const FORMS = {
  holdings: ["13F-HR", "13F-HR/A"],
  stakes: ["SCHEDULE 13D", "SCHEDULE 13D/A", "SCHEDULE 13G", "SCHEDULE 13G/A", "SC 13D", "SC 13D/A", "SC 13G", "SC 13G/A"],
  insider: ["4", "4/A"],
};

/** Recent filings for one filer (fund). Returns newest first. */
async function recentFilings(cik, forms = [...FORMS.holdings, ...FORMS.stakes, ...FORMS.insider]) {
  const j = await secGet(`https://data.sec.gov/submissions/CIK${pad(cik)}.json`);
  const r = j.filings.recent;
  const out = [];
  for (let i = 0; i < r.form.length; i++) {
    if (!forms.includes(r.form[i])) continue;
    out.push({
      cik: pad(cik),
      filer: j.name,
      form: r.form[i],
      accession: r.accessionNumber[i],
      filedAt: r.filingDate[i],
      periodOfReport: r.reportDate[i] || null,
      primaryDoc: r.primaryDocument[i],
      url: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${r.accessionNumber[i].replace(/-/g, "")}/${r.primaryDocument[i]}`,
    });
  }
  return out;
}

/** Parse a 13F information table into positions. Values are in whole dollars (filings after Jan 2023). */
async function load13FHoldings(cik, accession) {
  const base = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}`;
  const idx = await secGet(`${base}/index.json`);
  const xmlItem = idx.directory.item.find((f) => /\.xml$/i.test(f.name) && !/primary_doc/i.test(f.name));
  if (!xmlItem) throw new Error(`No info table in ${accession}`);
  const xml = await secGet(`${base}/${xmlItem.name}`, "text");

  const tag = (block, name) => {
    const m = block.match(new RegExp(`<(?:\\w+:)?${name}>([^<]*)</(?:\\w+:)?${name}>`, "i"));
    return m ? m[1].trim() : null;
  };
  const rows = xml.split(/<(?:\w+:)?infoTable>/i).slice(1);
  const byKey = new Map();
  for (const b of rows) {
    const cusip = tag(b, "cusip");
    const putCall = tag(b, "putCall"); // "Put" | "Call" | null
    const key = `${cusip}|${putCall || "SH"}`;
    const prev = byKey.get(key) || { cusip, issuer: tag(b, "nameOfIssuer"), putCall, value: 0, shares: 0 };
    prev.value += Number(tag(b, "value") || 0);
    prev.shares += Number(tag(b, "sshPrnamt") || 0);
    byKey.set(key, prev);
  }
  return [...byKey.values()];
}

/**
 * Quarter-over-quarter diff -> actions. "firesale" = fully exited or cut by >= 50%.
 * Uses share counts (not $ value) so price moves don't look like buying/selling.
 */
function diffHoldings(prev, curr, { firesaleCut = 0.5 } = {}) {
  const key = (h) => `${h.cusip}|${h.putCall || "SH"}`;
  const p = new Map(prev.map((h) => [key(h), h]));
  const c = new Map(curr.map((h) => [key(h), h]));
  const total = curr.reduce((s, h) => s + h.value, 0) || 1;
  const events = [];

  for (const [k, h] of c) {
    const old = p.get(k);
    if (!old) { events.push({ ...h, action: "new", shareChg: h.shares, pctChg: null }); continue; }
    const chg = (h.shares - old.shares) / (old.shares || 1);
    if (Math.abs(chg) < 0.02) { events.push({ ...h, action: "hold", shareChg: 0, pctChg: chg }); continue; }
    const action = chg > 0 ? "add" : chg <= -firesaleCut ? "firesale" : "trim";
    events.push({ ...h, action, shareChg: h.shares - old.shares, pctChg: chg });
  }
  for (const [k, old] of p) {
    if (!c.has(k)) events.push({ ...old, value: 0, shares: 0, action: "exit", shareChg: -old.shares, pctChg: -1, priorValue: old.value });
  }
  // Estimated $ moved, priced at current-quarter value per share.
  for (const e of events) {
    const px = e.shares ? e.value / e.shares : (e.priorValue || 0) / (e.shareChg ? -e.shareChg : 1);
    e.deltaUSD = Math.round(e.shareChg * px);
    e.weight = e.value / total;
  }
  return events.sort((a, b) => Math.abs(b.deltaUSD) - Math.abs(a.deltaUSD));
}

/** CUSIP -> ticker via OpenFIGI (free; 25 req/min without a key, 250 with a free key). */
async function cusipsToTickers(cusips, apiKey) {
  const out = {};
  for (let i = 0; i < cusips.length; i += 10) {
    const batch = cusips.slice(i, i + 10);
    const res = await fetch("https://api.openfigi.com/v3/mapping", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(apiKey ? { "X-OPENFIGI-APIKEY": apiKey } : {}) },
      body: JSON.stringify(batch.map((id) => ({ idType: "ID_CUSIP", idValue: id, exchCode: "US" }))),
    });
    const j = await res.json();
    j.forEach((r, n) => { out[batch[n]] = r.data?.[0]?.ticker || null; });
    await sleep(apiKey ? 250 : 2500);
  }
  return out;
}

/**
 * Resolve a 13D/G or Form 4 filing to its SUBJECT company (the stock being
 * reported on) and whether the fund is the ACTOR (filer / reporting owner) vs
 * merely the subject. A fund's submissions list includes both — e.g. a Berkshire
 * director's Form 4 about Berkshire stock is not a Berkshire "move".
 *
 * Returns { actor, ticker, subjectName, subjectCik }. Uses the RAW XML (the
 * primaryDocument points at the XSL-rendered HTML; strip the "xsl.../" prefix).
 * Pre-Dec-2024 SGML 13D/Gs lack this XML → treated as non-actor (skipped).
 */
async function resolveFiling(filing, fundCik) {
  const padf = pad(fundCik);
  const cikN = Number(filing.cik);
  const rawDoc = String(filing.primaryDoc || "").replace(/^xsl[^/]*\//, "");
  if (!rawDoc) return { actor: false };
  let body;
  try { body = await secGet(`https://www.sec.gov/Archives/edgar/data/${cikN}/${filing.accession.replace(/-/g, "")}/${rawDoc}`, "text"); }
  catch { return { actor: false }; }

  if (/^4/.test(filing.form)) {
    const owners = [...body.matchAll(/<rptOwnerCik>\s*(\d+)\s*</gi)].map((m) => pad(m[1]));
    const sym = (body.match(/<issuerTradingSymbol>([^<]*)</i) || [])[1];
    const ticker = sym && sym.trim() && !/^none$/i.test(sym.trim()) ? sym.trim() : null;
    const subjectName = (body.match(/<issuerName>([^<]*)</i) || [])[1]?.trim() || null;
    const subjectCik = (body.match(/<issuerCik>\s*(\d+)/i) || [])[1] || null;
    return { actor: owners.includes(padf), ticker, subjectName, subjectCik };
  }
  // 13D / 13G (modern XML): filer cik vs subject issuerCIK.
  const filer = (body.match(/<filer>[\s\S]*?<cik>\s*(\d+)/i) || [])[1];
  const subjectCik = (body.match(/<issuerCIK>\s*(\d+)/i) || [])[1] || null;
  let subjectName = (body.match(/<issuerName>([^<]*)</i) || [])[1]?.trim() || null;
  const actor = !!filer && pad(filer) === padf && !!subjectCik;
  let ticker = null;
  if (actor && subjectCik) {
    try {
      const sj = await secGet(`https://data.sec.gov/submissions/CIK${pad(subjectCik)}.json`);
      ticker = (sj.tickers && sj.tickers[0]) || null;
      if (!subjectName) subjectName = sj.name || null;
    } catch { /* leave ticker null */ }
  }
  return { actor, ticker, subjectName, subjectCik };
}

/** Market-wide feed of today's 13D/13G filings (anyone, not just your watchlist). Atom feed, newest first. */
async function latestStakeFilings(count = 100) {
  const results = [];
  for (const type of ["SCHEDULE 13D", "SCHEDULE 13G"]) {
    const xml = await secGet(
      `https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=${encodeURIComponent(type)}&count=${count}&output=atom`, "text");
    for (const e of xml.split("<entry>").slice(1)) {
      results.push({
        form: (e.match(/<category[^>]*term="([^"]+)"/) || [])[1],
        title: (e.match(/<title>([^<]+)<\/title>/) || [])[1],
        url: (e.match(/<link[^>]*href="([^"]+)"/) || [])[1],
        updated: (e.match(/<updated>([^<]+)<\/updated>/) || [])[1],
      });
    }
  }
  return results;
}

module.exports = { FORMS, recentFilings, load13FHoldings, diffHoldings, cusipsToTickers, resolveFiling, latestStakeFilings };
