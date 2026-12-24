// node --test gmp-live.test.js   (the loader every desk uses: apps/_universe/gmp-live.js)
const test = require('node:test');
const assert = require('node:assert');
const G = require('../_universe/gmp-live.js');
const M = require('../deal-desk/site/js/merge.js');

const E = (o) => ({ low: o.gmp, high: o.gmp, n: 1, at: '2026-12-24T10:16:12Z', by: {}, used: [], hist: [{ t: '2026-12-24 10:16', g: o.gmp }], ...o });
const live = {
  updated: '2026-12-24T10:16:12Z',
  sources: [{ id: 'a', name: 'Tracker A', url: 'https://a.example' }, { id: 'b', name: 'Tracker B', url: 'https://b.example' }],
  ipos: [
    E({ name: 'Krishna Buildspace', price: 136, gmp: 3.5, low: 2, high: 10, n: 2, by: { a: 2, b: 10, c: 0 }, used: ['a', 'b'], pct: 2.57, open: '2026-12-22', close: '2026-12-24', board: 'Mainboard' }),
    E({ name: 'Carlsberg India', price: 425, gmp: 103, final: true, at: '2026-12-23T12:00:00Z', hist: [{ t: '2026-12-23 12:00', g: 103 }] }),
  ],
};

test('finds an IPO under the names the feeds use', () => {
  assert.equal(G.find(live, 'Krishna Buildspace Ltd (Tentative date , lot & price)', 136).gmp, 3.5);
  assert.equal(G.find(live, 'Krishna Buildspace & Infra Ltd', 136).gmp, 3.5);
  assert.equal(G.find(live, 'Krishna Buildspace & Infra Ltd', 60), null); // another company: the price band differs
  assert.equal(G.find(live, 'Krish', 136), null); // too short to be sure
  assert.equal(G.find(null, 'Krishna Buildspace', 136), null);
});

test('note and trackers behind a figure', () => {
  assert.equal(G.note(live.ipos[0]), '2 trackers, ₹2 to ₹10 · 24 Dec, 3:46 pm');
  assert.equal(G.note(live.ipos[1]), '1 tracker · last before listing');
  assert.deepEqual(G.sources(live, live.ipos[0]).map((s) => [s.name, s.gmp]), [['Tracker B', 10], ['Tracker A', 2]]);
});

test('Deal Desk: the live figure replaces an old one, history continues, a later sync cannot undo it', () => {
  const list = [
    { name: 'Krishna Buildspace', priceHigh: 136, gmp: 27, gmpHistory: [{ t: '2026-12-16 14:13', g: 27 }], src: { gmp: 'investorgain' } },
    { name: 'Nobody Quotes This', priceHigh: 50, gmp: 8, listingDate: '2099-01-01', gmpHistory: [{ t: '2026-12-16 14:13', g: 8 }] },
    { name: 'Already Listed', priceHigh: 50, gmp: 9, listingDate: '2026-12-01' },
  ];
  assert.equal(G.deal(live, list), 2);
  assert.equal(list[0].gmp, 3.5);
  assert.deepEqual(list[0].gmpHistory.map((h) => h.g), [27, 3.5]);
  assert.deepEqual([list[1].gmp, list[1].gmpHistory.length, list[2].gmp], [null, 1, 9]);
  assert.equal(G.deal(live, list), 0);
  assert.equal(list[0].gmpHistory.length, 2);
  M.upsert(list, { name: 'Krishna Buildspace', gmp: 27, source: 'investorgain' }, '2026-12-25T00:00:00Z');
  assert.equal(list[0].gmp, 3.5);
  M.upsert(list, { name: 'Krishna Buildspace', gmp: 12, source: 'app' }, '2026-12-25T00:00:00Z'); // typed in by the user
  assert.equal(list[0].gmp, 12);
  assert.equal(G.deal(null, list), 0);
});

test('IPO Tracker rows: only IPOs that still trade in the grey market', () => {
  const r = G.rows(live);
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].gmp, r[0].estPrice, r[0].dates], [3.5, 139.5, '22 Dec - 24 Dec']);
  assert.deepEqual(G.rows(null), []);
});

test('past IPOs get their GMP from our own record, so the Predictor keeps learning', () => {
  const past = [
    { name: 'Carlsberg India', price: 425, listingDate: '2026-12-24', gmpSeries: [{ date: '2026-12-16', gmp: 90, tag: '' }] },
    { name: 'Old One', price: 100, listingDate: '2026-10-01' },
  ];
  const feed = [{ name: 'Carlsberg India Ltd', priceHigh: 425, gmpHistory: [{ t: '2026-12-16 14:13', g: 90 }, { t: '2026-12-22 09:00', g: 99 }, { t: '2026-12-22 15:00', g: 101 }, { t: '2026-12-23 12:00', g: 103 }, { t: '2026-12-24 05:00', g: 140 }] }];
  assert.equal(G.past(past, feed), 1);
  assert.deepEqual(past[0].gmpSeries.map((p) => p.gmp), [90, 101, 103]); // last reading of each day, none from listing day
  assert.equal(past[0].gmpFinal, 103);
  assert.equal(past[1].gmpFinal, undefined);
});

test('a stalled or missing repository copy falls back to the copy on the site', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const real = globalThis.fetch, asked = [];
  t.after(() => { globalThis.fetch = real; });
  const stall = (u, o) => new Promise((_, no) => o.signal.addEventListener('abort', () => no(new Error('aborted'))));
  const ok = () => Promise.resolve({ ok: true, json: () => Promise.resolve(live) });
  globalThis.fetch = (u, o) => { asked.push(u.split('?')[0]); return asked.length === 1 ? stall(u, o) : ok(); };
  const got = G.load('../gmp/gmp-live.json');
  t.mock.timers.tick(6000);
  assert.equal(await got, live);
  assert.equal(asked[1], '../gmp/gmp-live.json');
  globalThis.fetch = () => Promise.resolve({ ok: false, status: 404 });
  assert.equal(await G.load('x.json'), null);
});
