// holdingsStore.js — persist a fund's parsed 13F positions under
// smartMoney/meta/holdings/{cik}_{period}. Large filers (e.g. Citadel, ~10k
// positions) exceed Firestore's 1 MiB/doc limit when stored raw, so we gzip the
// JSON and store base64. Reads handle both the gzipped form and the legacy raw
// `positions` array written before this change.
const zlib = require("zlib");

// Fields needed downstream: diffHoldings keys on cusip+putCall and compares
// value/shares; event output carries the issuer name. Keep just those.
function slim(positions) {
  return (positions || []).map((p) => ({ cusip: p.cusip, issuer: p.issuer, putCall: p.putCall, value: p.value, shares: p.shares }));
}

function readHoldings(data) {
  if (!data) return [];
  if (data.gz) {
    try { return JSON.parse(zlib.gunzipSync(Buffer.from(data.gz, "base64")).toString()); }
    catch { return []; }
  }
  return data.positions || []; // legacy uncompressed docs
}

// Returns true if stored, false if it couldn't fit even gzipped (baseline skipped).
async function saveHoldings(db, cik, period, positions) {
  const pos = slim(positions);
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(pos))).toString("base64");
  if (gz.length > 1000000) {
    console.warn(`holdings ${cik}_${period}: ${gz.length}b gzipped still over 1 MiB — baseline skipped`);
    return false;
  }
  await db.doc(`smartMoney/meta/holdings/${cik}_${period}`).set({ cik, period, count: pos.length, gz });
  return true;
}

module.exports = { readHoldings, saveHoldings };
