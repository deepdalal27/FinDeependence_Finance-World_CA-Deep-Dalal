/* FinDeependence · subscription predictor (v2, category-aware)
   Learns from past IPOs (site/history.json) how many times each category (QIB, sHNI, bHNI, Retail) gets subscribed.

   1. Before the issue opens — model per segment (Mainboard / SME) and category c, on a log scale (weighted ridge OLS):
        ln(times_c) = b0 + b1·ln(₹ Cr offered to c) + b2·g + b3·g² + b4·ln(attention share) + b5·mood_c + b6·portion_c + b7·anchor
      ₹ Cr offered to c = issue size × c's share of the issue (ex-anchor, as subscription is counted). A QIB book that is 55% of
      the issue needs far more money to fill than one that is 30%, so the same demand gives a lower "times".
      g = unlisted price premium (GMP) % of the upper price band. Attention share = the IPO's share of investor attention among
      IPOs open on the same days in its segment (overlap-weighted, attractiveness exp(λ·g)). mood_c = how heavily category c
      was subscribed in the segment's IPOs of the previous 30 days.
   2. During the issue — once Day 1 / Day 2 category subscription is known (day-wise history), the final figure is forecast
      from it: ln(final_c) = a + b·ln(day_c) + c·ln(day_total) + d·g + e·ln(₹ Cr offered to c), per days left to close.
   3. Listing gain calibration: actual listing gain vs the unlisted price premium at close (per segment), with its spread.
   4. Allotment odds: SEBI lottery — chance = winners ÷ applications; applications ≈ times ÷ (avg application ÷ unit),
      the ratio measured on past IPOs' application-wise data. Averaged over the forecast's lognormal spread.
   5. advise(): Kostak vs Subject-to vs applying yourself, for N accounts per category, from 1–4. */
(function (root) {
  var CATS = ['qib', 'shni', 'bhni', 'rii'];
  var LABEL = { qib: 'QIB', shni: 'sHNI', bhni: 'bHNI', rii: 'Retail', nii: 'NII', total: 'Total' };
  var Z = { p10: -1.2816, p25: -0.6745, p75: 0.6745, p90: 1.2816 };
  var SEGS = ['Mainboard', 'SME'];
  // Typical shares of the issue EXCLUDING the anchor book, as seen in past IPOs (subscription is counted ex-anchor).
  // Mainboard 50/15/35 with a 60% anchor -> 30/20/50; loss-making 75/15/10 -> 55/25/20. SME 30/20/50 is the norm.
  var PRESETS = {
    Mainboard: [{ id: 'm35', label: 'QIB 50 · NII 15 · Retail 35 (anchor 60% of QIB)', qib: 0.5, nii: 0.15, rii: 0.35, anchor: 0.6 },
      { id: 'm10', label: 'QIB 75 · NII 15 · Retail 10 (loss-making, Reg 6(2))', qib: 0.75, nii: 0.15, rii: 0.10, anchor: 0.6 },
      { id: 'm35n', label: 'QIB 50 · NII 15 · Retail 35 (no anchor)', qib: 0.5, nii: 0.15, rii: 0.35, anchor: 0 }],
    SME: [{ id: 's35', label: 'QIB 50 · NII 15 · Retail 35 (anchor 60% of QIB)', qib: 0.5, nii: 0.15, rii: 0.35, anchor: 0.6 },
      { id: 's35n', label: 'QIB 30 · NII 20 · Retail 50 (no anchor)', qib: 0.3, nii: 0.2, rii: 0.5, anchor: 0 },
      { id: 's0', label: 'No QIB · NII 50 · Retail 50', qib: 0, nii: 0.5, rii: 0.5, anchor: 0 }]
  };
  var SH_OF_NII = 1 / 3; // sHNI = 1/3 of NII, bHNI = 2/3 (SEBI ICDR)

  function days(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 864e5); }
  function addDays(d, n) { var t = new Date(Date.parse(d) + n * 864e5); return t.toISOString().slice(0, 10); }
  function median(a) { if (!a.length) return null; var s = a.slice().sort(function (x, y) { return x - y; }); var m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
  function wquant(vals, wts, q) {
    var a = vals.map(function (v, i) { return [v, wts ? wts[i] : 1]; }).filter(function (p) { return p[0] != null && !isNaN(p[0]) && p[1] > 0; }).sort(function (x, y) { return x[0] - y[0]; });
    if (!a.length) return null;
    var tot = a.reduce(function (t, p) { return t + p[1]; }, 0), acc = 0;
    for (var i = 0; i < a.length; i++) { acc += a[i][1]; if (acc >= q * tot) return (acc - a[i][1] === q * tot && i > 0) ? (a[i][0] + a[i - 1][0]) / 2 : a[i][0]; }
    return a[a.length - 1][0];
  }
  function addWeights(rows, halfLifeDays) {
    var hl = halfLifeDays > 0 ? halfLifeDays : 0, latest = rows.reduce(function (m, r) { return r.close > m ? r.close : m; }, '0000');
    rows.forEach(function (r) { r.w = hl ? Math.pow(0.5, Math.max(0, days(r.close, latest)) / hl) : 1; });
    return rows;
  }
  function quant(a, q) { if (!a.length) return null; var s = a.slice().sort(function (x, y) { return x - y; }); var i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); }

  // Unlisted price premium (₹) during the issue: latest on or before the closing date; else the last before listing.
  function gmpDuring(x) {
    var s = (x.gmpSeries || []).filter(function (p) { return p.gmp != null; });
    if (x.closeDate && s.length) {
      var before = s.filter(function (p) { return p.date <= x.closeDate; });
      if (before.length) return before[before.length - 1].gmp;
    }
    if (x.gmpFinal != null) return x.gmpFinal;
    return s.length ? s[s.length - 1].gmp : null;
  }
  function gmpAt(x, date) {
    var s = (x.gmpSeries || []).filter(function (p) { return p.gmp != null && p.date <= date; });
    return s.length ? s[s.length - 1].gmp : null;
  }

  /* Category shares of the issue (ex-anchor fractions that sum to 1). Sources, in order: shares offered per category
     (history), an explicit split {qib, nii, rii, anchor} as printed in the RHP (anchor = share of the QIB book), else the
     segment's usual split. */
  function portions(x, seg) {
    var o = x.offered || {}, d = PRESETS[seg || 'Mainboard'][0];
    var nii = o.nii || ((o.shni || 0) + (o.bhni || 0)) || null, tot = o.total || null;
    var p = null, sh = SH_OF_NII;
    if (tot && o.qib != null && nii && o.rii) {
      p = { qib: o.qib / tot, nii: nii / tot, rii: o.rii / tot, known: 'offered' };
      if (o.shni && o.bhni) sh = o.shni / (o.shni + o.bhni);
    } else {
      var s = x.split && x.split.rii != null ? x.split : d;
      var q = (+s.qib || 0) * (1 - (+s.anchor || 0)), n = +s.nii || 0, r = +s.rii || 0, t = q + n + r || 1;
      p = { qib: q / t, nii: n / t, rii: r / t, known: x.split && x.split.rii != null ? 'entered' : 'typical' };
    }
    return { qib: p.qib, shni: p.nii * sh, bhni: p.nii * (1 - sh), rii: p.rii, nii: p.nii, known: p.known };
  }

  // Day-wise subscription (history: [{day, qib, shni, bhni, rii, nii, total}]) normalised so sHNI/bHNI exist when only NII is given
  function dayRows(x) {
    var d = (x.days || []).filter(function (r) { return r && r.total != null; }).sort(function (a, b) { return a.day - b.day; });
    return d.length ? d : null;
  }

  // today (optional): leave out IPOs still open on or after this date that have not listed — their figures are not final
  function dataset(history, today) {
    var out = [];
    (history.ipos || []).forEach(function (x) {
      if (!x.price || !x.sizeCr || !x.closeDate) return;
      if (today && x.closeDate >= today && x.listingPrice == null && x.listingGainPct == null) return;
      var g = gmpDuring(x);
      var open = x.openDate && x.openDate <= x.closeDate && days(x.openDate, x.closeDate) <= 10 ? x.openDate : addDays(x.closeDate, -2);
      var ok = function (v) { return v != null && isFinite(v) && v >= 0 && v <= 3000 && (!(x.total > 0) || v <= x.total * 40 + 5) ? v : null; };
      var seg = x.exchange === 'Mainboard' || x.seg === 'Mainboard' ? 'Mainboard' : 'SME';
      var p = portions(x, seg), cr = {};
      CATS.forEach(function (c) { cr[c] = Math.max(0.05, x.sizeCr * p[c]); });
      var r = { id: x.igId, name: x.name, seg: seg, exchange: x.exchange, sizeCr: x.sizeCr, price: x.price,
        gmp: g, g: g == null ? null : g / x.price, open: open, close: x.closeDate, listingGainPct: x.listingGainPct,
        qib: p.qib > 0.001 ? ok(x.qib) : null, shni: ok(x.shni), bhni: ok(x.bhni), rii: ok(x.rii), nii: ok(x.nii), total: x.total > 0 && x.total <= 3000 ? x.total : null,
        year: x.closeDate.slice(0, 4), portion: p, cr: cr, anchor: x.anchor ? 1 : 0, days: dayRows(x), src: x };
      out.push(r);
    });
    return out;
  }

  // Attention share among IPOs whose windows overlap (same segment). overlap weight = shared days / own days.
  function shares(rows, lambda) {
    rows.forEach(function (r) {
      var own = Math.max(1, days(r.open, r.close) + 1), wSelf = Math.exp(lambda * Math.max(-0.2, r.g || 0)), tot = wSelf, rivals = [];
      rows.forEach(function (o) {
        if (o === r || o.seg !== r.seg) return;
        var s = r.open > o.open ? r.open : o.open, e = r.close < o.close ? r.close : o.close;
        var ov = days(s, e) + 1; if (ov <= 0) return;
        tot += Math.exp(lambda * Math.max(-0.2, o.g || 0)) * Math.min(1, ov / own); rivals.push({ name: o.name, g: o.g, overlap: ov, sizeCr: o.sizeCr });
      });
      r.share = wSelf / tot; r.rivals = rivals;
    });
    return rows;
  }
  function shareFor(g, rivals, lambda, ownDays) {
    var wSelf = Math.exp(lambda * Math.max(-0.2, g || 0)), tot = wSelf;
    (rivals || []).forEach(function (o) { tot += Math.exp(lambda * Math.max(-0.2, o.g || 0)) * Math.min(1, (o.overlap || ownDays) / ownDays); });
    return wSelf / tot;
  }

  // Category mood: mean ln(times_c) of same-segment IPOs that closed in the 30 days before `date`, minus the long-run mean
  function heatFor(rows, seg, date, excludeId, cat) {
    cat = cat || 'total';
    var from = addDays(date, -30), v = [], sw = 0, swx = 0;
    rows.forEach(function (o) {
      var t = o[cat]; if (o.seg !== seg || !(t > 0)) return;
      var w = o.w == null ? 1 : o.w; sw += w; swx += w * Math.log(t);
      if (o.id !== excludeId && o.close < date && o.close >= from) v.push(Math.log(t));
    });
    if (!v.length || !sw) return 0;
    return v.reduce(function (a, b) { return a + b; }, 0) / v.length - swx / sw;
  }
  function addHeat(rows) { rows.forEach(function (r) { r.heat = {}; CATS.concat(['total']).forEach(function (c) { r.heat[c] = heatFor(rows, r.seg, r.open, r.id, c); }); }); return rows; }

  function features(r, c) {
    var g = Math.max(-0.3, Math.min(1.5, r.g || 0)), cc = c === 'total' ? null : c;
    var lnCr = Math.log(Math.max(0.05, cc ? r.cr[cc] : r.sizeCr)), port = cc ? r.portion[cc] : 1;
    var h = r.heat && typeof r.heat === 'object' ? r.heat[c] || 0 : (r.heat || 0);
    return [1, lnCr, g, g * g, Math.log(Math.max(0.02, r.share == null ? 1 : r.share)), h, port, r.anchor || 0];
  }
  var FEAT = ['Intercept', 'ln(₹ Cr offered to the category)', 'Unlisted price premium %', 'Premium % squared', 'ln(attention share)', 'Category mood (last 30 days)', 'Category share of the issue', 'Anchor book'];
  var CLASH = 4, CLASH_PRIOR = 0.5;

  function ols(X, y, ridge, prior, w) {
    var p = X[0].length, A = [], i, j, k;
    for (i = 0; i < p; i++) { A.push(new Array(p + 1).fill(0)); }
    X.forEach(function (row, n) { var wn = w ? w[n] : 1; for (i = 0; i < p; i++) { for (j = 0; j < p; j++) A[i][j] += wn * row[i] * row[j]; A[i][p] += wn * row[i] * y[n]; } });
    for (i = 1; i < p; i++) A[i][i] += ridge;
    Object.keys(prior || {}).forEach(function (ix) { var pr = prior[ix]; A[ix][ix] += pr[1]; A[ix][p] += pr[1] * pr[0]; });
    for (i = 0; i < p; i++) {
      var piv = i; for (k = i + 1; k < p; k++) if (Math.abs(A[k][i]) > Math.abs(A[piv][i])) piv = k;
      var t = A[i]; A[i] = A[piv]; A[piv] = t;
      var d = A[i][i] || 1e-12;
      for (j = i; j <= p; j++) A[i][j] /= d;
      for (k = 0; k < p; k++) if (k !== i) { var f = A[k][i]; for (j = i; j <= p; j++) A[k][j] -= f * A[i][j]; }
    }
    return A.map(function (r) { return r[p]; });
  }
  function dot(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }
  function effWeights(use) {
    var w0 = use.map(function (r) { return r.w == null ? 1 : r.w; }), sw = w0.reduce(function (a, v) { return a + v; }, 0), sw2 = w0.reduce(function (a, v) { return a + v * v; }, 0);
    var nEff = sw2 ? sw * sw / sw2 : use.length; return { nEff: nEff, w: w0.map(function (v) { return v * nEff / sw; }) };
  }
  function fitStats(X, y, b, w, nEff) {
    var res = y.map(function (v, i) { return v - dot(b, X[i]); });
    var sse = res.reduce(function (s, e, i) { return s + w[i] * e * e; }, 0);
    var mean = y.reduce(function (s, v, i) { return s + w[i] * v; }, 0) / nEff;
    var sst = y.reduce(function (s, v, i) { return s + w[i] * (v - mean) * (v - mean); }, 0);
    return { sigma: Math.sqrt(sse / Math.max(1, nEff - b.length)), r2: sst ? 1 - sse / sst : 0 };
  }

  function fitCat(rows, cat, ridge) {
    var use = rows.filter(function (r) { return r[cat] != null && r[cat] > 0 && r.g != null; });
    if (use.length < 15) return null;
    var X = use.map(function (r) { return features(r, cat); }), y = use.map(function (r) { return Math.log(Math.max(0.05, r[cat])); });
    var ew = effWeights(use), w = ew.w, nEff = ew.nEff;
    var prior = {}; prior[CLASH] = [CLASH_PRIOR, Math.max(8, nEff * 0.15)];
    var b = ols(X, y, ridge, prior, w);
    if (b[CLASH] < 0) { // a smaller share of attention cannot raise subscription
      X = X.map(function (row) { var c = row.slice(); c[CLASH] = 0; return c; });
      b = ols(X, y, ridge, null, w); b[CLASH] = 0;
    }
    var s = fitStats(X, y, b, w, nEff);
    return { cat: cat, beta: b, sigma: s.sigma, n: use.length, nEff: nEff, r2: s.r2 };
  }
  function cvError(rows, cat, ridge) {
    var use = rows.filter(function (r) { return r[cat] != null && r[cat] > 0 && r.g != null; });
    if (use.length < 20) return Infinity;
    var err = 0, cnt = 0;
    for (var f = 0; f < 5; f++) {
      var tr = use.filter(function (_, i) { return i % 5 !== f; }), te = use.filter(function (_, i) { return i % 5 === f; });
      var m = fitCat(tr, cat, ridge); if (!m) continue;
      te.forEach(function (r) { var e = Math.log(Math.max(0.05, r[cat])) - dot(m.beta, features(r, cat)), wr = r.w == null ? 1 : r.w; err += wr * e * e; cnt += wr; });
    }
    return cnt ? err / cnt : Infinity;
  }

  /* In-issue model. Subscription is heavily back-loaded (most money, and nearly all QIB money, comes on the last day),
     so the figure seen on day 1 / day 2 is blended with the pre-issue forecast rather than used alone:
        ln(final_c) = a + b·ln(day_c + 0.05) + c·mu_pre_c      (per segment, category and days left: 1, or 2 for 2+)
     mu_pre is an out-of-fold pre-issue forecast, so the blend learns how much to trust each. The blend is used only
     where 5-fold cross-validation shows it beats the pre-issue forecast on the same IPOs (re-decided at every training). */
  function liveFeatures(obs, preMu) { return [1, Math.log(Math.max(0.01, obs) + 0.05), preMu]; }
  function obsFor(d, cat) { return d[cat] != null ? d[cat] : (cat === 'shni' || cat === 'bhni') && d.nii != null ? d.nii : null; }
  // Out-of-fold pre-issue forecasts for the rows that have day-wise data
  function addPreMu(segRows, cat, ridge) {
    var use = segRows.filter(function (r) { return r[cat] != null && r[cat] > 0 && r.g != null; });
    if (!use.some(function (r) { return r.days; }) || use.length < 20) return;
    for (var f = 0; f < 5; f++) {
      var tr = use.filter(function (_, i) { return i % 5 !== f; }), te = use.filter(function (r, i) { return i % 5 === f && r.days; });
      if (!te.length) continue;
      var m = fitCat(tr, cat, ridge); if (!m) continue;
      te.forEach(function (r) { (r.preMu = r.preMu || {})[cat] = dot(m.beta, features(r, cat)); });
    }
  }
  function liveRows(segRows, cat, left) {
    var out = [];
    segRows.forEach(function (r) {
      var d = r.days; if (!d || d.length < 2 || !(r[cat] > 0) || !r.preMu || r.preMu[cat] == null) return;
      var k = d.length - 1 - left; if (k < 0) return;
      var o = obsFor(d[k], cat); if (o == null) return;
      out.push({ x: liveFeatures(o, r.preMu[cat]), y: Math.log(Math.max(0.05, r[cat])), pre: r.preMu[cat], w: r.w == null ? 1 : r.w });
    });
    return out;
  }
  function fitLive(segRows, cat, left) {
    var D = liveRows(segRows, cat, left); if (D.length < 30) return null;
    // 5-fold validation: blend vs the pre-issue forecast on the same IPOs
    var eB = 0, eP = 0;
    for (var f = 0; f < 5; f++) {
      var tr = D.filter(function (_, i) { return i % 5 !== f; }), te = D.filter(function (_, i) { return i % 5 === f; });
      var bf = ols(tr.map(function (v) { return v.x; }), tr.map(function (v) { return v.y; }), 0.3, null, null);
      te.forEach(function (v) { eB += Math.pow(dot(bf, v.x) - v.y, 2); eP += Math.pow(v.pre - v.y, 2); });
    }
    var b = ols(D.map(function (v) { return v.x; }), D.map(function (v) { return v.y; }), 0.3, null, null);
    var sse = D.reduce(function (s2, v) { return s2 + Math.pow(dot(b, v.x) - v.y, 2); }, 0);
    return { cat: cat, left: left, beta: b, sigma: Math.sqrt(eB / D.length), n: D.length, cvBlend: Math.sqrt(eB / D.length), cvPre: Math.sqrt(eP / D.length), use: eB < eP * 0.9, fitSigma: Math.sqrt(sse / Math.max(1, D.length - 3)) };
  }

  /* How much the premium moves from the day before the issue opens to the close (fraction of price), per segment.
     Measured where the history has both; defaults from the 34 IPOs seen so far when too few. */
  var DRIFT_DEFAULT = { Mainboard: { mean: -0.009, sd: 0.045 }, SME: { mean: 0, sd: 0.083 } };
  function fitDrift(rows, seg) {
    var v = rows.filter(function (r) { return r.seg === seg && r.g != null && r.src && r.open; }).map(function (r) {
      var go = gmpAt(r.src, addDays(r.open, -1)); return go == null ? null : r.g - go / r.price; }).filter(function (d) { return d != null && Math.abs(d) < 1; });
    if (v.length < 30) return Object.assign({ n: v.length, measured: false }, DRIFT_DEFAULT[seg]);
    var lo = quant(v, 0.1), hi = quant(v, 0.9);
    return { mean: median(v), sd: (hi - lo) / 2.563, n: v.length, measured: true };
  }

  /* Listing gain vs the unlisted price premium at close: lg = a + b·g (+ normal error), per segment */
  function fitListing(rows, seg) {
    var use = rows.filter(function (r) { return r.seg === seg && r.g != null && r.listingGainPct != null && Math.abs(r.listingGainPct) < 400; });
    if (use.length < 15) return { a: 0, b: 1, sigma: 0.15, n: use.length };
    var X = use.map(function (r) { return [1, Math.max(-0.3, Math.min(1.5, r.g))]; }), y = use.map(function (r) { return r.listingGainPct / 100; });
    var ew = effWeights(use), b = ols(X, y, 0.01, null, ew.w), s = fitStats(X, y, b, ew.w, ew.nEff);
    return { a: b[0], b: b[1], sigma: s.sigma, n: use.length, r2: s.r2 };
  }

  /* Average application ÷ allotment unit, measured on past IPOs with application-wise data (median ratio of
     times-by-shares to times-by-applications). Defaults from exchange data when too few. */
  var FAC_DEFAULT = { Mainboard: { rii: 1.3, shni: 1.05, bhni: 5 }, SME: { rii: 1, shni: 1.05, bhni: 5 } };
  function measureFactors(history) {
    var out = {};
    SEGS.forEach(function (sg) {
      out[sg] = {};
      ['rii', 'shni', 'bhni'].forEach(function (c) {
        var v = (history.ipos || []).filter(function (x) { return (x.seg || (x.exchange === 'Mainboard' ? 'Mainboard' : 'SME')) === sg && x.apps && x.apps[c] && x.apps[c].reserved > 0 && x.apps[c].applied > x.apps[c].reserved && x[c] > 1.5; })
          .map(function (x) { return x[c] / (x.apps[c].applied / x.apps[c].reserved); }).filter(function (r) { return r > 0.5 && r < 30; });
        out[sg][c] = v.length >= 10 ? { f: median(v), n: v.length } : { f: FAC_DEFAULT[sg][c], n: 0 };
      });
    });
    return out;
  }

  function train(history, opts) {
    opts = opts || {};
    var halfLife = opts.halfLifeDays == null ? 180 : opts.halfLifeDays;
    var rows = addHeat(addWeights(dataset(history, opts.today), halfLife)), ridge = opts.ridge == null ? 0.5 : opts.ridge;
    var lambdas = [1, 2, 3, 5], best = { lambda: 3, err: Infinity }, cvs = {};
    var bySeg = {}; SEGS.forEach(function (sg) { bySeg[sg] = rows.filter(function (r) { return r.seg === sg; }); });
    lambdas.forEach(function (l) {
      shares(rows, l);
      var e = 0; SEGS.forEach(function (sg) { CATS.forEach(function (c) { var v = cvError(bySeg[sg], c, ridge); if (isFinite(v)) e += v; }); });
      cvs[l] = e; if (e < best.err) best = { lambda: l, err: e };
    });
    shares(rows, best.lambda);
    var models = {}, live = {}, listing = {};
    SEGS.forEach(function (sg) {
      models[sg] = {}; live[sg] = {};
      CATS.concat(['total']).forEach(function (c) { models[sg][c] = fitCat(bySeg[sg], c, ridge); addPreMu(bySeg[sg], c, ridge); live[sg][c] = { 1: fitLive(bySeg[sg], c, 1), 2: fitLive(bySeg[sg], c, 2) }; });
      listing[sg] = fitListing(rows, sg); listing[sg].drift = fitDrift(rows, sg);
    });
    return { version: 2, halfLifeDays: halfLife, rows: rows, lambda: best.lambda, cv: cvs, models: models, live: live, listing: listing, factors: measureFactors(history),
      features: FEAT, nDays: rows.filter(function (r) { return r.days && r.days.length >= 2; }).length, trainedAt: new Date().toISOString() };
  }

  /* Forecast for an IPO: {seg, sizeCr, g, rivals:[{g, overlap}], ownDays, open, offered | split:{qib,nii,rii,anchor}, anchor,
     live: {day, daysTotal, qib, shni, bhni, rii, nii, total} (subscription so far, optional)} */
  function forecast(model, x) {
    var own = x.ownDays || 3, seg = x.seg === 'SME' ? 'SME' : 'Mainboard';
    var p = portions(x, seg), cr = {};
    CATS.forEach(function (c) { cr[c] = Math.max(0.05, (x.sizeCr || 1) * p[c]); });
    var share = shareFor(x.g, x.rivals, model.lambda, own), date = x.open || new Date().toISOString().slice(0, 10), heat = {};
    CATS.concat(['total']).forEach(function (c) { heat[c] = heatFor(model.rows, seg, date, null, c); });
    var r = { seg: seg, sizeCr: x.sizeCr, g: x.g, share: share, heat: heat, portion: p, cr: cr, anchor: x.anchor == null ? (p.qib > 0.2 && seg === 'Mainboard' ? 1 : 0) : (x.anchor ? 1 : 0) };
    var out = { share: share, heat: heat.total, portion: p, cr: cr, cats: {}, mode: 'pre-issue' };
    var lv = x.live && x.live.total != null ? x.live : null, left = lv ? Math.max(0, (lv.daysTotal || own) - (lv.day || 1)) : null;
    CATS.concat(['total']).forEach(function (c) {
      if (c === 'qib' && p.qib < 0.001) return;
      var m = (model.models[seg] || {})[c]; if (!m) return;
      var mu = dot(m.beta, features(r, c)), s = m.sigma, basis = 'pre-issue model', floor = 0;
      if (x.advance && !lv) { // the premium can still move before the close: widen by its effect on demand
        var dr = ((model.listing || {})[seg] || {}).drift || DRIFT_DEFAULT[seg], slope = m.beta[2] + 2 * m.beta[3] * Math.max(-0.3, Math.min(1.5, x.g || 0));
        s = Math.sqrt(s * s + Math.pow(slope * dr.sd, 2)); mu += slope * dr.mean; basis = 'before the issue opens';
      }
      if (lv) {
        var obs = lv[c] != null ? lv[c] : (c === 'shni' || c === 'bhni') ? lv.nii : null;
        if (obs != null) {
          floor = Math.max(0, obs); // bids already in cannot be withdrawn: the final figure is at least this
          if (left === 0) { mu = Math.log(Math.max(0.01, obs)); s = 0.03; basis = 'final day figure'; }
          else {
            var lm = ((model.live[seg] || {})[c] || {})[left >= 2 ? 2 : 1];
            if (lm && lm.use) { mu = dot(lm.beta, liveFeatures(obs, mu)); s = lm.sigma; basis = 'day ' + (lv.day || 1) + ' figure + pre-issue model'; }
            else { // day-wise figures have not beaten the pre-issue model here (e.g. QIB, SME): keep it, floored at the bids in
              basis = 'pre-issue model, at least day ' + (lv.day || 1) + "'s bids";
            }
          }
          out.mode = 'live';
        }
      }
      var fl = function (v) { return Math.max(v, floor); };
      out.cats[c] = { median: fl(Math.exp(mu)), p10: fl(Math.exp(mu + Z.p10 * s)), p25: fl(Math.exp(mu + Z.p25 * s)), p75: fl(Math.exp(mu + Z.p75 * s)), p90: fl(Math.exp(mu + Z.p90 * s)), mu: mu, sigma: s, floor: floor, n: m.n, r2: m.r2, basis: basis };
    });
    if (x.rivals && x.rivals.length && !lv) {
      var solo = Object.assign({}, r, { share: 1 });
      out.solo = {}; CATS.forEach(function (c) { var m = (model.models[seg] || {})[c]; if (m && out.cats[c]) out.solo[c] = Math.exp(dot(m.beta, features(solo, c))); });
    }
    return out;
  }

  // Expected allotment chance when times subscribed is lognormal(mu, sigma): E[min(1, f / T)], f = factor for the category
  function expectedChance(mu, sigma, f, floor) {
    var pts = 41, s = 0;
    for (var i = 0; i < pts; i++) {
      var q = (i + 0.5) / pts, z = invNorm(q), T = Math.max(floor || 0, Math.exp(mu + sigma * z));
      s += T <= 1 ? 1 : Math.min(1, f / T);
    }
    return s / pts;
  }
  function normCdf(z) { var t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }
  function invNorm(p) { // Acklam
    var a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239],
      b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155922608],
      c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783],
      d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416], q, r;
    if (p < 0.02425) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    if (p > 1 - 0.02425) { q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }

  // Binomial quantile (number of allotments out of n accounts with chance p)
  function binomQ(n, p, q) {
    if (!n) return 0; if (p >= 1) return n; if (p <= 0) return 0;
    if (n > 400) return Math.max(0, Math.min(n, Math.round(n * p + invNorm(q) * Math.sqrt(n * p * (1 - p)))));
    var pr = Math.pow(1 - p, n), cum = pr;
    for (var k = 0; k < n; k++) { if (cum >= q) return k; pr = pr * (n - k) / (k + 1) * p / (1 - p); cum += pr; }
    return n;
  }

  /* Kostak vs Subject-to vs applying yourself.
     ipo: {seg, price, g, unit: {rii, shni, bhni} (shares a winner gets)}; f: forecast(); acc: {rii, shni, bhni, qibAmount};
     quotes: {rii: {kostak, subject}, …} (₹ per application, optional).
     Listing gain per share = price × (a + b·g) from the segment's listing calibration. */
  function advise(model, ipo, f, acc, quotes) {
    var seg = ipo.seg === 'SME' ? 'SME' : 'Mainboard', L = (model.listing || {})[seg] || { a: 0, b: 1, sigma: 0.15 };
    var g = ipo.g || 0, sd = L.sigma, dr = L.drift || DRIFT_DEFAULT[seg];
    if (ipo.advance) { g = g + dr.mean; sd = Math.sqrt(sd * sd + Math.pow(L.b * dr.sd, 2)); } // decided before the issue opens
    var lg = L.a + L.b * g, gainSh = ipo.price * lg, pLoss = normCdf((0 - lg) / Math.max(0.02, sd));
    var out = { listing: { expectedPct: lg * 100, gainPerShare: gainSh, lowPct: (lg - 1.2816 * sd) * 100, highPct: (lg + 1.2816 * sd) * 100, pLoss: pLoss, n: L.n, advance: !!ipo.advance, drift: dr }, cats: {}, total: { hold: 0, best: 0 } };
    ['rii', 'shni', 'bhni'].forEach(function (c) {
      var q = f.cats[c], unit = ipo.unit && ipo.unit[c], n = Math.max(0, Math.floor(+((acc || {})[c]) || 0));
      if (!q || !unit) return;
      var fac = ((model.factors || {})[seg] || {})[c] || { f: FAC_DEFAULT[seg][c] };
      var p = expectedChance(q.mu, q.sigma, fac.f, q.floor), gainAllot = unit * gainSh;
      var hold = p * gainAllot, qt = (quotes || {})[c] || {};
      var K = qt.kostak === '' || qt.kostak == null ? null : +qt.kostak, S = qt.subject === '' || qt.subject == null ? null : +qt.subject;
      var opts = [{ k: 'HOLD', label: 'Apply yourself', ev: hold }];
      if (K != null && !isNaN(K)) opts.push({ k: 'KOSTAK', label: 'Sell Kostak', ev: K });
      if (S != null && !isNaN(S)) opts.push({ k: 'SUBJECT', label: 'Sell Subject-to', ev: p * S });
      opts.push({ k: 'SKIP', label: 'Skip (expected loss)', ev: 0 });
      opts.sort(function (a, b) { return b.ev - a.ev || (a.k === 'SKIP' ? 1 : -1); });
      var best = opts[0];
      var r = { p: p, times: q.median, timesLo: q.p25, timesHi: q.p75, basis: q.basis, unit: unit, gainIfAllotted: gainAllot, hold: hold,
        fairKostak: hold, fairSubject: gainAllot, kostak: K, subject: S, n: n, best: best, options: opts,
        allot: { expected: n * p, p10: binomQ(n, p, 0.1), p90: binomQ(n, p, 0.9), none: Math.pow(1 - p, n) },
        total: { hold: n * hold, best: n * best.ev, kostak: K != null ? n * K : null, subject: S != null ? n * p * S : null },
        // Subject-to buyers pay only on allotment; their break-even listing gain per share:
        breakEvenSubject: S != null ? S / unit : null };
      out.cats[c] = r; out.total.hold += r.total.hold; out.total.best += r.total.best;
    });
    var qb = f.cats.qib, amt = +((acc || {}).qibAmount) || 0;
    if (qb && amt > 0 && ipo.price) {
      var sh = amt / ipo.price, fill = expectedChance(qb.mu, qb.sigma, 1, qb.floor); // proportionate: allotted = bid ÷ times
      out.qib = { amount: amt, sharesBid: sh, sharesExpected: sh * fill, fill: fill, profit: sh * fill * gainSh, returnPct: amt ? sh * fill * gainSh / amt * 100 : null, times: qb.median };
      out.total.hold += out.qib.profit; out.total.best += out.qib.profit;
    }
    return out;
  }

  // Matrix: issue-size bucket × premium bucket → median times for a category
  var SIZE_B = { Mainboard: [[0, 250, '< ₹250 Cr'], [250, 500, '₹250–500 Cr'], [500, 1000, '₹500–1,000 Cr'], [1000, 3000, '₹1,000–3,000 Cr'], [3000, 1e9, '> ₹3,000 Cr']],
    SME: [[0, 20, '< ₹20 Cr'], [20, 40, '₹20–40 Cr'], [40, 75, '₹40–75 Cr'], [75, 1e9, '> ₹75 Cr']] };
  var GMP_B = [[-1e9, 0.0001, 'Premium ≤ 0%'], [0.0001, 0.1, '0–10%'], [0.1, 0.25, '10–25%'], [0.25, 0.5, '25–50%'], [0.5, 1e9, '> 50%']];
  function matrix(rows, seg, cat) {
    var S = SIZE_B[seg];
    return S.map(function (sb) {
      return { label: sb[2], cells: GMP_B.map(function (gb) {
        var v = rows.filter(function (r) { return r.seg === seg && r.sizeCr >= sb[0] && r.sizeCr < sb[1] && r.g != null && r.g >= gb[0] && r.g < gb[1] && r[cat] != null; });
        var vals = v.map(function (r) { return r[cat]; }), wts = v.map(function (r) { return r.w == null ? 1 : r.w; });
        return { n: v.length, median: wquant(vals, wts, 0.5), p25: wquant(vals, wts, 0.25), p75: wquant(vals, wts, 0.75), plain: median(vals) };
      }) };
    });
  }
  function clashes(rows) {
    var groups = [], seen = {};
    rows.slice().sort(function (a, b) { return a.open.localeCompare(b.open); }).forEach(function (r) {
      if (seen[r.id] || !r.rivals || !r.rivals.length) return;
      var g = [r].concat(rows.filter(function (o) { return o !== r && !seen[o.id] && o.seg === r.seg && r.rivals.some(function (v) { return v.name === o.name; }); }));
      g.forEach(function (o) { seen[o.id] = 1; });
      g.sort(function (a, b) { return (b.g || 0) - (a.g || 0); });
      groups.push(g);
    });
    return groups;
  }
  // Nearest past IPOs of the same type: distance = |ln(₹ offered to the category ratio)| / ln 2 + |premium difference| / 10 points
  function comparables(rows, seg, sizeCr, g, k, cat, portion) {
    cat = cat || 'rii'; var own = sizeCr * (portion && portion[cat] != null ? portion[cat] : 1);
    return rows.filter(function (r) { return r.seg === seg && r.g != null && r.sizeCr && (r[cat] != null); })
      .map(function (r) { var base = portion ? r.cr[cat] : r.sizeCr; return { r: r, d: Math.abs(Math.log(base / Math.max(0.05, own))) / Math.LN2 + Math.abs(r.g - g) / 0.1 }; })
      .sort(function (a, b) { return a.d - b.d; }).slice(0, k || 8).map(function (x) { return x.r; });
  }

  var api = { version: 2, wquant: wquant, addWeights: addWeights, comparables: comparables, FEAT: FEAT, heatFor: heatFor, CATS: CATS, LABEL: LABEL, PRESETS: PRESETS, portions: portions, dataset: dataset, shares: shares, shareFor: shareFor,
    train: train, forecast: forecast, advise: advise, expectedChance: expectedChance, binomQ: binomQ, normCdf: normCdf, matrix: matrix, clashes: clashes, SIZE_B: SIZE_B, GMP_B: GMP_B,
    median: median, quant: quant, gmpDuring: gmpDuring, gmpAt: gmpAt, invNorm: invNorm, measureFactors: measureFactors, fitListing: fitListing };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.FDPredict = api;
})(typeof window !== 'undefined' ? window : globalThis);
