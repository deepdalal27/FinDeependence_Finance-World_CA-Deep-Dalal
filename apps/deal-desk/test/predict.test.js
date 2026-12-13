const test = require('node:test');
const assert = require('node:assert');
const P = require('../site/js/predict.js');

// Synthetic history with a known law: ln(retail) = 1 + 4·g − 0.3·ln(size) + noise-free
function synth() {
  const ipos = []; let id = 1;
  for (let k = 0; k < 120; k++) {
    const size = [100, 300, 800, 2000][k % 4], g = (k % 10) / 20, d = new Date(Date.UTC(2026, 0, 5) + k * 6 * 864e5).toISOString().slice(0, 10);
    const t = Math.exp(1 + 4 * g - 0.3 * Math.log(size));
    ipos.push({ igId: id++, name: 'IPO ' + k, exchange: 'Mainboard', price: 100, sizeCr: size, closeDate: d, openDate: d, gmpFinal: g * 100, qib: t * 2, shni: t, bhni: t * 1.5, rii: t, total: t * 1.4 });
  }
  return { ipos };
}

test('learns the GMP and size effects', () => {
  const m = P.train(synth());
  assert.ok(m.models.Mainboard.rii.r2 > 0.95);
  for (const [size, g] of [[300, 0.3], [800, 0.1], [2000, 0.4]]) {
    const truth = Math.exp(1 + 4 * g - 0.3 * Math.log(size));
    const f = P.forecast(m, { seg: 'Mainboard', sizeCr: size, g, rivals: [], open: '2026-03-01' }).cats.rii.median;
    assert.ok(Math.abs(Math.log(f / truth)) < 0.25, `size ${size} g ${g}: ${f} vs ${truth}`);
  }
});

test('forecast: higher GMP → more subscription; clash with a hotter IPO → less', () => {
  const m = P.train(synth());
  const lo = P.forecast(m, { seg: 'Mainboard', sizeCr: 300, g: 0.1, rivals: [] }).cats.rii.median;
  const hi = P.forecast(m, { seg: 'Mainboard', sizeCr: 300, g: 0.4, rivals: [] }).cats.rii.median;
  assert.ok(hi > lo * 2);
  const share = P.shareFor(0.1, [{ g: 0.5, overlap: 3 }], 3, 3);
  assert.ok(share < 0.5, 'lower-GMP IPO gets the smaller share');
  assert.ok(P.shareFor(0.5, [{ g: 0.1, overlap: 3 }], 3, 3) > 0.5);
});

test('expected chance over a lognormal spread', () => {
  // T always ≈ 10 (tiny sigma) → chance ≈ 1.3/10
  assert.ok(Math.abs(P.expectedChance(Math.log(10), 0.001, 1.3) - 0.13) < 0.005);
  // undersubscribed → certain
  assert.ok(P.expectedChance(Math.log(0.5), 0.001, 1.3) > 0.999);
  assert.ok(Math.abs(P.invNorm(0.975) - 1.96) < 0.001);
});

test('matrix buckets by size and GMP', () => {
  const m = P.train(synth());
  const mx = P.matrix(m.rows, 'Mainboard', 'rii');
  assert.equal(mx.length, 5);
  const n = mx.reduce((s, r) => s + r.cells.reduce((a, c) => a + c.n, 0), 0);
  assert.equal(n, 120);
});

test('recent IPOs weigh more: a regime shift pulls the forecast towards the newer level', () => {
  const ipos = []; let id = 1;
  for (let k = 0; k < 160; k++) {
    const d = new Date(Date.UTC(2025, 0, 6) + k * 4 * 864e5).toISOString().slice(0, 10);
    const t = k < 100 ? 5 : 20; // older IPOs ~5×, the latest 60 ~20×
    ipos.push({ igId: id++, name: 'IPO ' + k, exchange: 'Mainboard', price: 100, sizeCr: 500, closeDate: d, openDate: d, gmpFinal: 10, qib: t, shni: t, bhni: t, rii: t, total: t });
  }
  const eq = P.forecast(P.train({ ipos }, { halfLifeDays: 0 }), { seg: 'Mainboard', sizeCr: 500, g: 0.1, rivals: [], open: '2026-12-01' }).cats.rii.median;
  const rec = P.forecast(P.train({ ipos }, { halfLifeDays: 90 }), { seg: 'Mainboard', sizeCr: 500, g: 0.1, rivals: [], open: '2026-12-01' }).cats.rii.median;
  assert.ok(rec > eq * 1.3, `recency ${rec} vs equal ${eq}`);
  assert.equal(P.wquant([1, 2, 100], [1, 1, 10], 0.5), 100);
  assert.equal(P.wquant([1, 2, 3], null, 0.5), 2);
});

test('category split: offered shares win, RHP split is converted ex-anchor, typical split otherwise', () => {
  const a = P.portions({ offered: { qib: 300, nii: 200, shni: 70, bhni: 130, rii: 500, total: 1000 } }, 'Mainboard');
  assert.equal(a.known, 'offered'); assert.ok(Math.abs(a.qib - 0.3) < 1e-9); assert.ok(Math.abs(a.shni - 0.07) < 1e-9);
  // 75/15/10 with a 60% anchor -> QIB 30, NII 15, Retail 10 of 55 shares bid for
  const b = P.portions({ split: { qib: 0.75, nii: 0.15, rii: 0.10, anchor: 0.6 } }, 'Mainboard');
  assert.ok(Math.abs(b.qib - 30 / 55) < 1e-9 && Math.abs(b.rii - 10 / 55) < 1e-9);
  assert.ok(Math.abs(b.shni + b.bhni - 15 / 55) < 1e-9 && Math.abs(b.bhni / b.shni - 2) < 1e-9);
  const c = P.portions({}, 'SME'); assert.equal(c.known, 'typical'); assert.ok(Math.abs(c.qib + c.nii + c.rii - 1) < 1e-9);
});

test('a bigger rupee book for a category means fewer times subscribed (same demand)', () => {
  const ipos = []; let id = 1;
  for (let k = 0; k < 140; k++) {
    const d = new Date(Date.UTC(2026, 0, 5) + k * 3 * 864e5).toISOString().slice(0, 10);
    const qibShare = k % 2 ? 0.55 : 0.30, size = 500, g = (k % 7) / 20;
    const demand = Math.exp(5 + 3 * g); // ₹ Cr of QIB money
    const qib = demand / (size * qibShare);
    ipos.push({ igId: id++, name: 'IPO ' + k, exchange: 'Mainboard', price: 100, sizeCr: size, closeDate: d, openDate: d, gmpFinal: g * 100,
      offered: { qib: qibShare * 1e6, nii: 0.2e6, rii: (0.8 - qibShare) * 1e6, total: 1e6 }, qib, shni: 10, bhni: 10, rii: 10, total: 10 });
  }
  const m = P.train({ ipos });
  const at = (share) => P.forecast(m, { seg: 'Mainboard', sizeCr: 500, g: 0.15, rivals: [], open: '2026-12-01', offered: { qib: share * 1e6, nii: 0.2e6, rii: (0.8 - share) * 1e6, total: 1e6 } }).cats.qib.median;
  const hi = at(0.30), lo = at(0.55);
  assert.ok(hi / lo > 1.5, `30% book ${hi} vs 55% book ${lo}`);
});

test('live mode: final-day figures are used as they are; earlier days never forecast below what is already in', () => {
  const m = P.train(synth());
  const fin = P.forecast(m, { seg: 'Mainboard', sizeCr: 300, g: 0.1, rivals: [], live: { day: 3, daysTotal: 3, rii: 42, total: 50 } });
  assert.ok(Math.abs(fin.cats.rii.median - 42) < 1e-6); assert.equal(fin.mode, 'live');
  const d1 = P.forecast(m, { seg: 'Mainboard', sizeCr: 300, g: 0.0, rivals: [], live: { day: 1, daysTotal: 3, rii: 500, total: 400 } });
  assert.ok(d1.cats.rii.median >= 500 - 1e-6 && d1.cats.rii.p10 >= 500 - 1e-6, 'never below the bids already in');
});

test('advice: Kostak vs Subject-to vs applying yourself', () => {
  const m = P.train(synth());
  const f = P.forecast(m, { seg: 'Mainboard', sizeCr: 300, g: 0.3, rivals: [] });
  const ipo = { seg: 'Mainboard', price: 100, g: 0.3, unit: { rii: 150, shni: 2100, bhni: 2100 } };
  const base = P.advise(m, ipo, f, { rii: 10 });
  const r = base.cats.rii;
  assert.ok(r.p > 0 && r.p <= 1); assert.ok(Math.abs(r.hold - r.p * r.gainIfAllotted) < 1e-6);
  assert.equal(r.best.k, 'HOLD');
  const hiK = P.advise(m, ipo, f, { rii: 10 }, { rii: { kostak: r.fairKostak * 1.5 } }).cats.rii;
  assert.equal(hiK.best.k, 'KOSTAK'); assert.ok(Math.abs(hiK.total.kostak - 10 * r.fairKostak * 1.5) < 1e-6);
  const hiS = P.advise(m, ipo, f, { rii: 10 }, { rii: { subject: r.fairSubject * 1.4, kostak: r.fairKostak * 0.5 } }).cats.rii;
  assert.equal(hiS.best.k, 'SUBJECT');
  // a negative expected listing gain and no quotes -> skip
  const neg = P.advise(m, Object.assign({}, ipo, { g: -0.2 }), f, { rii: 10 }).cats.rii;
  assert.equal(neg.best.k, 'SKIP'); assert.equal(neg.total.best, 0);
  assert.equal(P.binomQ(10, 0.5, 0.5), 5); assert.equal(P.binomQ(4, 1, 0.1), 4); assert.equal(P.binomQ(10, 0, 0.9), 0);
});

test('deciding in advance: wider listing risk and a wider subscription range than at the close', () => {
  const m = P.train(synth());
  const x = { seg: 'Mainboard', sizeCr: 300, g: 0.2, rivals: [] };
  const now = P.forecast(m, x), early = P.forecast(m, Object.assign({ advance: true }, x));
  assert.ok(early.cats.rii.sigma > now.cats.rii.sigma);
  const ipo = { seg: 'Mainboard', price: 100, g: 0.2, unit: { rii: 150 } };
  const a1 = P.advise(m, ipo, now, { rii: 1 }), a2 = P.advise(m, Object.assign({ advance: true }, ipo), early, { rii: 1 });
  assert.ok(a2.listing.highPct - a2.listing.lowPct > a1.listing.highPct - a1.listing.lowPct);
  assert.ok(a2.listing.pLoss >= a1.listing.pLoss);
});
