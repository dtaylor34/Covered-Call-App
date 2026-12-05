// smartMoney/index.js - scheduled jobs. Wired into functions/index.js via:
//   const smartMoney = require("./smartMoney/index.js");
//   exports.edgarDaily = smartMoney.edgarDaily; (+ edgarQuarterly, flowIntraday)
//
// CommonJS module (functions/ is CommonJS).
//
// Firestore layout (all read-only for clients):
//   smartMoney/config                          { watchlist:[{cik,name}], scanTickers:[], ownerUid }
//   smartMoney/meta/filings/{accession}        seen-filing ledger (dedupe)
//   smartMoney/meta/holdings/{cik}_{period}    parsed 13F positions per quarter
//   fundEvents/{id}                            { fund, cik, ticker, action, deltaUSD, weight, form, filedAt, source }
//   rotation/{period}                          { cells:[{fund, sector, deltaUSD}] }   -> fund x sector heatmap
//   flow/{yyyy-mm-dd}/tickers/{ticker}         scanTicker() output                     -> daily flow heatmap
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { initializeApp, getApps } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { recentFilings, load13FHoldings, diffHoldings, cusipsToTickers, resolveFiling, FORMS } = require("./edgar.js");
const { scanTicker, movers } = require("./schwabFlow.js");
const { SECTOR } = require("./sectors.js");
const { readHoldings, saveHoldings } = require("./holdingsStore.js");
// The Schwab OAuth decrypt key — flowIntraday binds it so ensureFreshToken() can
// read process.env.SCHWAB_ENC_KEY when it refreshes the token in schedule context.
const { SCHWAB_ENC_KEY } = require("../schwab")._internal;

if (!getApps().length) initializeApp();
const db = getFirestore();
// OpenFIGI key is OPTIONAL (CUSIP -> ticker lookup; works without it, just slower).
// Read from the environment so a missing key never blocks deploy. To enable, set
// OPENFIGI_KEY as a bound secret/env on edgarDaily (free at openfigi.com).
const openfigiKey = () => process.env.OPENFIGI_KEY || undefined;

const cfg = async () => (await db.doc("smartMoney/config").get()).data();

/** Weekdays 6:15pm PT: new 13D/G stakes and Form 4s from watched funds (the fastest named signal). */
const edgarDaily = onSchedule({ schedule: "15 18 * * 1-5", timeZone: "America/Los_Angeles", timeoutSeconds: 300, memory: "1GiB" }, async () => {
  const { watchlist } = await cfg();
  for (const f of watchlist) {
    const filings = await recentFilings(f.cik, [...FORMS.stakes, ...FORMS.insider, ...FORMS.holdings]);
    for (const fl of filings.slice(0, 20)) {
      const seen = db.doc(`smartMoney/meta/filings/${fl.accession}`);
      if ((await seen.get()).exists) continue;
      await seen.set({ ...fl, fund: f.name, seenAt: FieldValue.serverTimestamp() });
      if (FORMS.holdings.includes(fl.form)) { await process13F(f, fl); continue; }
      // 13D/G + Form 4: resolve the subject company and keep only filings where the
      // FUND is the actor (filer / reporting owner) — a fund's feed also contains
      // filings where it is merely the subject (e.g. directors trading its stock).
      const r = await resolveFiling(fl, f.cik);
      if (!r.actor) continue;
      await db.collection("fundEvents").add({
        fund: f.name, cik: fl.cik, ticker: r.ticker || null, issuer: r.subjectName || null,
        action: fl.form.includes("13D") ? "activist" : fl.form.startsWith("4") ? "insider" : "stake",
        form: fl.form, filedAt: fl.filedAt, url: fl.url, source: "SEC EDGAR",
      });
    }
  }
});

/** Same job on the quarterly 13F deadline window, catching late filers. */
const edgarQuarterly = onSchedule({ schedule: "30 19 10-20 2,5,8,11 *", timeZone: "America/Los_Angeles" }, async () => {
  // edgarDaily already processes new 13F-HR filings; this re-runs the rotation rollup once they land.
  const snap = await db.collection("fundEvents").where("form", "in", FORMS.holdings).get();
  const byPeriod = {};
  snap.forEach((d) => {
    const e = d.data();
    const cellKey = `${e.fund}|${SECTOR[e.ticker] || "Other"}`;
    ((byPeriod[e.period] ??= {})[cellKey] ??= 0);
    byPeriod[e.period][cellKey] += e.deltaUSD || 0;
  });
  for (const [period, cells] of Object.entries(byPeriod)) {
    await db.doc(`rotation/${period}`).set({
      cells: Object.entries(cells).map(([k, v]) => { const [fund, sector] = k.split("|"); return { fund, sector, deltaUSD: v }; }),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
});

async function process13F(fund, filing) {
  const curr = await load13FHoldings(filing.cik, filing.accession);
  // Previous quarter's holdings, if we stored them.
  const prevSnap = await db.collection("smartMoney/meta/holdings").where("cik", "==", filing.cik)
    .where("period", "<", filing.periodOfReport).orderBy("period", "desc").limit(1).get();
  const prev = prevSnap.empty ? [] : readHoldings(prevSnap.docs[0].data());
  await saveHoldings(db, filing.cik, filing.periodOfReport, curr); // gzipped; fits large filers
  if (!prev.length) return; // first quarter seen: baseline only

  const events = diffHoldings(prev, curr).filter((e) => e.action !== "hold");
  const tickers = await cusipsToTickers([...new Set(events.map((e) => e.cusip))], openfigiKey());
  const batch = db.batch();
  for (const e of events.slice(0, 200)) {
    batch.set(db.collection("fundEvents").doc(), {
      fund: fund.name, cik: filing.cik, ticker: tickers[e.cusip] || e.issuer, issuer: e.issuer, putCall: e.putCall,
      action: e.action, deltaUSD: e.deltaUSD, pctChg: e.pctChg, weight: e.weight, value: e.value,
      form: filing.form, period: filing.periodOfReport, filedAt: filing.filedAt, url: filing.url, source: "SEC EDGAR 13F",
    });
  }
  await batch.commit();
}

/** Every 30 min in market hours: scan watch tickers + today's top movers with your Schwab token. */
const flowIntraday = onSchedule({ schedule: "*/30 6-13 * * 1-5", timeZone: "America/Los_Angeles", secrets: [SCHWAB_ENC_KEY] }, async () => {
  const { scanTickers = [], ownerUid } = await cfg();
  const top = (await movers(ownerUid, "$SPX", "VOLUME")).slice(0, 10).map((m) => m.ticker);
  const day = new Date().toISOString().slice(0, 10);
  for (const t of [...new Set([...scanTickers, ...top])]) {
    try {
      const r = await scanTicker(t, ownerUid);
      await db.doc(`flow/${day}/tickers/${t}`).set({ ...r, sector: SECTOR[t] || "Other", updatedAt: FieldValue.serverTimestamp() });
    } catch (err) { console.warn(t, err.message); }
  }
});

module.exports = { edgarDaily, edgarQuarterly, flowIntraday };
