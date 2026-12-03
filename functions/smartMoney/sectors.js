// sectors.js - starter ticker -> sector map for heatmap grouping.
// Extend as needed, or look up SIC codes from https://data.sec.gov/submissions/CIK##########.json (sicDescription).
const SECTOR = {
  AAPL: "Tech", MSFT: "Tech", NVDA: "Semis", AMD: "Semis", AVGO: "Semis", TSM: "Semis", MU: "Semis", INTC: "Semis",
  GOOGL: "Comm", META: "Comm", NFLX: "Comm", DIS: "Comm",
  AMZN: "Consumer", TSLA: "Consumer", HD: "Consumer", NKE: "Consumer", COST: "Consumer", WMT: "Consumer",
  JPM: "Financials", BAC: "Financials", GS: "Financials", V: "Financials", MA: "Financials", C: "Financials",
  UNH: "Health", LLY: "Health", JNJ: "Health", PFE: "Health", ABBV: "Health", MRK: "Health",
  XOM: "Energy", CVX: "Energy", OXY: "Energy", SLB: "Energy",
  CAT: "Industrials", GE: "Industrials", BA: "Industrials", UBER: "Industrials",
  CRM: "Software", ORCL: "Software", PLTR: "Software", NOW: "Software", ADBE: "Software",
  SPY: "Index", QQQ: "Index", IWM: "Index",
};

module.exports = { SECTOR };
