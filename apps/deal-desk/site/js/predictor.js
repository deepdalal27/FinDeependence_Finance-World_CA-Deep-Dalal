/* FinDeependence IPO Deal Desk · Predictor tab: category-aware subscription forecast, deal planner (Kostak / Subject-to /
   apply yourself) for your accounts, a plan across every live IPO, plus past data, matrix and methodology. */
(function () {
  var FD = window.FD, C = FD.C, P = window.FDPredict;
  var NK = (window.FDMerge && window.FDMerge.nameKey) || function (s) { return String(s || '').toLowerCase(); };
  var CATS = P.CATS, LBL = P.LABEL, APP = ['rii', 'shni', 'bhni'];
  var CAT_MAP = { rii: 'RETAIL', shni: 'SHNI', bhni: 'BHNI' };
  var st = { ipo: '', seg: 'Mainboard', size: 500, price: 200, gmp: 30, lot: '', open: '', close: '', rivals: [],
    split: { mode: 'preset', preset: 'm35', qib: 50, nii: 15, rii: 35, anchor: 60 }, offered: null,
    live: { on: false, day: 1, daysTotal: 3, qib: '', shni: '', bhni: '', rii: '', total: '' },
    mSeg: 'Mainboard', mCat: 'rii', tYear: '', tSeg: '', q: '', sort: 'close', dir: -1 };

  // Planner settings live inside the existing saved state (no new storage key)
  function planner() {
    var s = FD.state.settings; s.planner = s.planner || {};
    var p = s.planner; p.acc = p.acc || { rii: 10, shni: 2, bhni: 1, qibAmount: 0 }; p.quotes = p.quotes || {}; p.split = p.split || {};
    return p;
  }

  FD.history = { ipos: [] };
  FD.loadHistory = function () {
    return fetch('https://raw.githubusercontent.com/deepdalal27/FinDeependence_Finance-World_CA-Deep-Dalal/main/apps/deal-desk/site/history.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .catch(function () { return fetch('history.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.json(); }); })
      .catch(function () { return { ipos: [] }; })
      .then(function (h) {
        FD.history = h || { ipos: [] };
        FD.model = (FD.history.ipos || []).length >= 20 ? P.train(FD.history, { halfLifeDays: (FD.state && FD.state.settings.recencyMonths != null ? +FD.state.settings.recencyMonths : 6) * 30.4, today: FD.today() }) : null;
        FD.invalidate(); return FD.model;
      });
  };

  /* ---------- data for one IPO ---------- */
  var segOf = function (i) { return i.type === 'SME' ? 'SME' : 'Mainboard'; };
  function dayDiff(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 864e5); }
  // The IPO's record in the history file (holds the offer split and, while open, live category subscription)
  function histFor(ipo) {
    var k = NK(ipo.name), seg = segOf(ipo);
    return (FD.history.ipos || []).find(function (h) {
      var hs = h.seg || (h.exchange === 'Mainboard' ? 'Mainboard' : 'SME');
      if (hs !== seg) return false;
      if (ipo.ippId && h.ippId === ipo.ippId) return true;
      return NK(h.name) === k && (!ipo.closeDate || !h.closeDate || Math.abs(dayDiff(h.closeDate, ipo.closeDate)) <= 7);
    }) || null;
  }
  // Offer split: entered by you > shares offered per category (data) > reservation table (data) > typical for the segment
  function splitFor(ipo, h) {
    var saved = planner().split[ipo.id];
    if (saved) return { split: saved, src: 'entered' };
    if (h && h.offered && h.offered.total && h.offered.rii) return { offered: h.offered, src: 'offer document data' };
    var px = C.price(ipo) || (h && h.price), size = ipo.issueSizeCr || ipo.sizeCr || (h && h.sizeCr), r = h && h.reserved;
    if (r && r.qib && r.qib.shares && px && size) {
      var tot = size * 1e7 / px, anc = (r.anchor && r.anchor.shares) || 0, nii = ((r.bnii && r.bnii.shares) || 0) + ((r.snii && r.snii.shares) || 0);
      var rii = tot - r.qib.shares - nii - ((h.emp && 0) || 0);
      if (nii > 0 && rii > 0) {
        var off = { qib: r.qib.shares - anc, nii: nii, shni: (r.snii && r.snii.shares) || nii / 3, bhni: (r.bnii && r.bnii.shares) || nii * 2 / 3, rii: rii };
        off.total = off.qib + off.nii + off.rii; return { offered: off, src: 'reservation data' };
      }
    }
    return { split: null, src: 'typical ' + segOf(ipo) + ' split' };
  }
  // Subscription so far for an open IPO: the IPO list's figures, else the history file's live figures
  function liveFor(ipo, h) {
    var t = FD.today(); if (!ipo.openDate || t < ipo.openDate) return null;
    var close = ipo.closeDate || ipo.openDate, total = Math.max(1, dayDiff(ipo.openDate, close) + 1), day = Math.min(total, dayDiff(ipo.openDate, t) + 1);
    var s = ipo.sub || {}, out = { day: day, daysTotal: total };
    var put = function (k, v) { if (v != null && !isNaN(v)) out[k] = +v; };
    put('qib', s.qib && s.qib.times); put('shni', s.snii && s.snii.times); put('bhni', s.bnii && s.bnii.times); put('rii', s.retail && s.retail.times); put('nii', s.nii && s.nii.times); put('total', s.total && s.total.times != null ? s.total.times : ipo.subTotal);
    if (h && h.closeDate && h.closeDate >= t && h.total != null) { ['qib', 'shni', 'bhni', 'rii', 'nii', 'total'].forEach(function (k) { if (out[k] == null && h[k] != null) out[k] = h[k]; }); }
    if (out.total == null) return null;
    if (t > close) out.day = total; // closed: final figures
    return out;
  }
  function rivalsFor(ipo) {
    var seg = segOf(ipo), open = ipo.openDate, close = ipo.closeDate || ipo.openDate;
    return FD.ipos().filter(function (o) { return o.id !== ipo.id && segOf(o) === seg && o.openDate && o.openDate <= close && (o.closeDate || o.openDate) >= open; })
      .map(function (o) { var s = o.openDate > open ? o.openDate : open, e = (o.closeDate || o.openDate) < close ? (o.closeDate || o.openDate) : close; return { name: o.name, g: o.gmp != null && C.price(o) ? o.gmp / C.price(o) : 0, overlap: dayDiff(s, e) + 1, sizeCr: o.issueSizeCr || o.sizeCr }; });
  }
  function unitsFor(ipo) { var u = {}; APP.forEach(function (c) { u[c] = C.unitShares(ipo, CAT_MAP[c]) || null; }); return u; }

  // Forecast for an IPO from the live list (also feeds the odds on the IPOs tab)
  FD.forecastIpo = function (ipo) {
    if (!FD.model || !ipo || !C.price(ipo)) return null;
    var size = ipo.issueSizeCr || ipo.sizeCr; if (!size || !ipo.openDate) return null;
    var close = ipo.closeDate || ipo.openDate, own = Math.max(1, dayDiff(ipo.openDate, close) + 1), h = histFor(ipo), sp = splitFor(ipo, h), rivals = rivalsFor(ipo);
    var lv = liveFor(ipo, h), adv = !lv && FD.today() < ipo.openDate;
    var f = P.forecast(FD.model, { seg: segOf(ipo), sizeCr: size, g: ipo.gmp != null ? ipo.gmp / C.price(ipo) : 0, rivals: rivals, ownDays: own, open: ipo.openDate,
      offered: sp.offered, split: sp.split, anchor: h ? h.anchor : undefined, live: lv, advance: adv });
    f.advance = adv;
    f.rivals = rivals; f.splitSrc = sp.src; return f;
  };

  function sync(ipoId) {
    var i = FD.ipo(ipoId); if (!i) return;
    st.seg = segOf(i); st.price = C.price(i) || st.price; st.gmp = i.gmp != null ? i.gmp : ''; st.lot = i.lotSize || '';
    st.size = i.issueSizeCr || i.sizeCr || st.size; st.open = i.openDate || ''; st.close = i.closeDate || '';
    st.rivals = rivalsFor(i).map(function (r) { return { name: r.name, gp: +(r.g * 100).toFixed(1), overlap: r.overlap }; });
    var h = histFor(i), sp = splitFor(i, h);
    if (sp.offered) { st.offered = sp.offered; st.split = Object.assign({}, st.split, { mode: 'data', src: sp.src }); }
    else if (sp.split) { st.offered = null; st.split = { mode: 'custom', qib: +(sp.split.qib * 100).toFixed(2), nii: +(sp.split.nii * 100).toFixed(2), rii: +(sp.split.rii * 100).toFixed(2), anchor: +((sp.split.anchor || 0) * 100).toFixed(2) }; }
    else { st.offered = null; var pr = P.PRESETS[st.seg][0]; st.split = { mode: 'preset', preset: pr.id, qib: pr.qib * 100, nii: pr.nii * 100, rii: pr.rii * 100, anchor: pr.anchor * 100 }; }
    var lv = liveFor(i, h);
    st.live = lv ? { on: true, day: lv.day, daysTotal: lv.daysTotal, qib: num(lv.qib), shni: num(lv.shni), bhni: num(lv.bhni), rii: num(lv.rii), total: num(lv.total) } : { on: false, day: 1, daysTotal: Math.max(1, dayDiff(st.open || FD.today(), st.close || st.open || FD.today()) + 1), qib: '', shni: '', bhni: '', rii: '', total: '' };
  }
  function num(v) { return v == null ? '' : v; }
  function curSplit() {
    if (st.split.mode === 'data' && st.offered) return { offered: st.offered };
    return { split: { qib: (+st.split.qib || 0) / 100, nii: (+st.split.nii || 0) / 100, rii: (+st.split.rii || 0) / 100, anchor: (+st.split.anchor || 0) / 100 } };
  }
  function curLive() {
    if (!st.live.on || st.live.total === '' || st.live.total == null) return null;
    var o = { day: +st.live.day || 1, daysTotal: +st.live.daysTotal || 3 };
    ['qib', 'shni', 'bhni', 'rii', 'total'].forEach(function (k) { if (st.live[k] !== '' && st.live[k] != null && !isNaN(+st.live[k])) o[k] = +st.live[k]; });
    return o;
  }
  function curIpoLike() { return { type: st.seg, priceHigh: +st.price, lotSize: +st.lot || null }; }

  /* ---------- rendering ---------- */
  FD.renderPredict = function () {
    var el = document.getElementById('v-predict');
    var h = FD.history, m = FD.model;
    if (!m) { el.innerHTML = '<div class="panel empty-state"><h3>Loading past IPO data…</h3></div>'; if (!(h.ipos || []).length) FD.loadHistory().then(function () { if (FD.model) FD.renderPredict(); }); return; }
    var rows = m.rows, withCats = rows.filter(function (r) { return r.rii != null; }), pl = planner();
    var nMain = withCats.filter(function (r) { return r.seg === 'Mainboard'; }).length, nSme = withCats.length - nMain;
    var ownDays = st.open && st.close ? Math.max(1, dayDiff(st.open, st.close) + 1) : 3;
    var g = (+st.gmp || 0) / (+st.price || 1);
    var rivals = st.rivals.map(function (r) { return { g: (+r.gp || 0) / 100, overlap: +r.overlap || ownDays }; });
    var sp = curSplit(), lv = curLive();
    var advance = !lv && !!st.open && FD.today() < st.open;
    var f = P.forecast(m, Object.assign({ seg: st.seg, sizeCr: +st.size || 1, g: g, rivals: rivals, ownDays: ownDays, open: st.open || undefined, live: lv, advance: advance }, sp));
    var unit = unitsFor(curIpoLike()), adv = P.advise(m, { seg: st.seg, price: +st.price || 0, g: g, unit: unit, advance: advance }, f, pl.acc, st.ipo ? pl.quotes[st.ipo] : pl.quotes._manual);
    var live = FD.ipos().filter(function (i) { return i.stage === 'Open' || i.stage === 'Upcoming' || i.stage === 'Closed'; });
    var years = Array.from(new Set(rows.map(function (r) { return r.year; }))).sort();

    var html = '<div class="panel"><div class="panel-head"><div><h2>Subscription forecast</h2>' +
      '<p class="muted" style="margin:4px 0 0">Category by category, from ' + withCats.length + ' past IPOs (' + nMain + ' Mainboard · ' + nSme + ' SME, ' + years.join('–') + ')' + (m.nDays ? ' · ' + m.nDays + ' with day-wise subscription' : '') + '</p></div>' +
      '<label class="dl">Live IPO <select id="pIpo"><option value="">— enter details —</option>' + FD.opts(live.map(function (i) { return [i.id, i.name + (i.type === 'SME' ? ' (SME)' : '')]; }), st.ipo) + '</select></label></div>';

    // ---- inputs ----
    var presets = P.PRESETS[st.seg];
    html += '<div class="calc"><div class="calc-in"><div class="seg big" id="pSeg">' + ['Mainboard', 'SME'].map(function (s) { return '<button data-seg="' + s + '"' + (st.seg === s ? ' class="on"' : '') + '>' + s + '</button>'; }).join('') + '</div>' +
      '<div class="form tight">' + inp('size', 'Issue size (₹ Cr)') + inp('price', 'Upper price band (₹)') + inp('gmp', 'Unlisted price premium (₹)') + inp('lot', 'Lot size (shares)') +
      '<label>Opens <input data-k="open" type="date" value="' + st.open + '"></label><label>Closes <input data-k="close" type="date" value="' + st.close + '"></label></div>' +
      '<details class="blk" open><summary>Category split of the issue <span class="muted">' + (st.split.mode === 'data' ? 'from ' + FD.esc(st.split.src || 'data') : st.split.mode === 'custom' ? 'entered' : 'typical') + '</span></summary><div style="padding:8px 10px;display:flex;flex-direction:column;gap:8px">' +
      '<select id="spMode">' + (st.offered ? '<option value="data"' + (st.split.mode === 'data' ? ' selected' : '') + '>From the offer data (shares offered per category)</option>' : '') +
      presets.map(function (p) { return '<option value="p:' + p.id + '"' + (st.split.mode === 'preset' && st.split.preset === p.id ? ' selected' : '') + '>' + p.label + '</option>'; }).join('') +
      '<option value="custom"' + (st.split.mode === 'custom' ? ' selected' : '') + '>Custom, as in the RHP</option></select>' +
      (st.split.mode === 'data' ? '' : '<div class="form tight">' + spInp('qib', 'QIB %') + spInp('nii', 'NII %') + spInp('rii', 'Retail %') + spInp('anchor', 'Anchor % of QIB') + '</div>') +
      '<span class="muted small">Subscription is counted without the anchor book: ' + ['qib', 'nii', 'rii'].map(function (c) { return LBL[c] + ' ' + Math.round(f.portion[c] * 100) + '%'; }).join(' · ') + ' of the shares bid for.</span></div></details>' +
      '<details class="blk"' + (st.rivals.length ? ' open' : '') + '><summary>Other IPOs open on the same days <span class="muted">' + (st.rivals.length || 'none') + '</span></summary><div style="padding:8px 10px;display:flex;flex-direction:column;gap:6px">' +
      st.rivals.map(function (r, k) { return '<div class="trow"><input class="cell" data-r="' + k + '" data-rk="name" value="' + FD.esc(r.name || '') + '" placeholder="IPO name" style="flex:1;min-width:110px"><label class="tl shni">Premium %<input class="rate" data-r="' + k + '" data-rk="gp" type="number" step="any" value="' + (r.gp == null ? '' : r.gp) + '"></label><button class="mini danger" data-rdel="' + k + '" aria-label="Remove">✕</button></div>'; }).join('') +
      '<button class="mini" id="rAdd" style="align-self:flex-start">+ Add competing IPO</button></div></details>' +
      '<details class="blk"' + (st.live.on ? ' open' : '') + '><summary>Subscription so far (during the issue) <span class="muted">' + (lv ? 'day ' + lv.day + ' of ' + lv.daysTotal : 'not used') + '</span></summary><div style="padding:8px 10px;display:flex;flex-direction:column;gap:8px">' +
      '<label class="row" style="gap:8px"><input type="checkbox" id="lvOn"' + (st.live.on ? ' checked' : '') + '> Use the subscription so far (much more accurate than the pre-issue forecast)</label>' +
      '<div class="form tight">' + lvInp('day', 'Day of issue') + lvInp('daysTotal', 'Days in issue') + lvInp('qib', 'QIB ×') + lvInp('shni', 'sHNI ×') + lvInp('bhni', 'bHNI ×') + lvInp('rii', 'Retail ×') + lvInp('total', 'Total ×') + '</div></div></details></div>';

    // ---- results ----
    var tot = f.cats.total, L = adv.listing;
    var clashCut = f.solo && f.solo.rii && f.cats.rii ? 1 - f.cats.rii.median / f.solo.rii : 0;
    html += '<div class="calc-out"><div class="tiles">' +
      '<div class="fact pos"><small>Expected total subscription</small><b>' + tx(tot && tot.median) + '</b><span class="hint">likely ' + tx(tot && tot.p25) + ' – ' + tx(tot && tot.p75) + (f.mode === 'live' ? ' · from day-wise data' : ' · before the issue') + '</span></div>' +
      '<div class="fact"><small>Unlisted price</small><b>₹' + ((+st.price || 0) + (+st.gmp || 0)) + '</b><span class="hint">' + (st.gmp === '' ? 'no GMP quoted yet, so ₹0 is assumed' : 'premium ₹' + (+st.gmp || 0) + ' = ' + (g * 100).toFixed(1) + '% over ₹' + (+st.price || 0)) + '</span></div>' +
      '<div class="fact"><small>Expected listing' + (L.advance ? ' · deciding in advance' : '') + '</small><b>' + pctS(L.expectedPct) + '</b><span class="hint">80% range ' + pctS(L.lowPct) + ' to ' + pctS(L.highPct) + ' · below issue ' + Math.round(L.pLoss * 100) + '%' + (L.advance ? ' · premium usually moves ' + pctS(L.drift.mean * 100) + ' pts by close (80%: ' + pctS((L.drift.mean - 1.2816 * L.drift.sd) * 100) + ' to ' + pctS((L.drift.mean + 1.2816 * L.drift.sd) * 100) + ')' : '') + '</span></div>' +
      '<div class="fact ' + (clashCut > 0.01 ? 'retail' : '') + '"><small>Date clash</small><b>' + (st.rivals.length ? '−' + Math.round(clashCut * 100) + '%' : 'None') + '</b><span class="hint">' + (st.rivals.length ? st.rivals.length + ' other IPO' + (st.rivals.length > 1 ? 's' : '') + ' open · effect on demand' : 'alone in its window') + '</span></div></div>';
    html += '<div class="tbl"><table class="res fc"><thead><tr><th>Category</th><th class="num">₹ Cr offered</th><th class="num">Expected</th><th class="num">Likely range</th><th class="num">Chance / application</th><th class="num">Gain if allotted</th><th class="num">Fair Kostak</th><th class="num">Fair Subject-to</th></tr></thead><tbody>' +
      CATS.map(function (c) {
        var q = f.cats[c], pill = CAT_MAP[c] ? FD.catPill(CAT_MAP[c]) : '<span class="pill MB">QIB</span>';
        if (!q) return '<tr><td>' + pill + '</td><td class="num muted">' + (f.portion[c] < 0.001 ? '—' : crf(f.cr[c])) + '</td><td colspan="6" class="muted">' + (f.portion[c] < 0.001 ? 'No ' + LBL[c] + ' book in this issue' : 'Not enough past ' + st.seg + ' IPOs with this category yet') + '</td></tr>';
        var row = '<tr><td>' + pill + '<br><span class="muted small">' + FD.esc(q.basis) + '</span></td><td class="num">' + crf(f.cr[c]) + '<br><span class="muted small">' + Math.round(f.portion[c] * 100) + '% of issue</span></td><td class="num"><b>' + tx(q.median) + '</b></td><td class="num muted">' + tx(q.p25) + ' – ' + tx(q.p75) + '</td>';
        if (!CAT_MAP[c]) { var qb = adv.qib; return row + '<td class="num muted">' + (q.median > 1 ? 'proportionate: ~' + Math.round(P.expectedChance(q.mu, q.sigma, 1) * 100) + '% of bid' : 'full') + '</td><td class="num muted small" colspan="3">' + (qb ? FD.fmt(qb.amount) + ' bid → ~' + Math.round(qb.sharesExpected).toLocaleString('en-IN') + ' sh · ' + FD.fmt(Math.round(qb.profit)) : 'QIB amount: see planner') + '</td></tr>'; }
        var a = adv.cats[c];
        if (!a) return row + '<td class="num muted" colspan="4">enter lot size</td></tr>';
        return row + '<td class="num"><b>' + FD.oneIn(a.p) + '</b></td><td class="num">' + FD.fmt(a.gainIfAllotted) + '<br><span class="muted small">' + a.unit + ' sh × ₹' + Math.round(L.gainPerShare) + '</span></td>' +
          '<td class="num"><b>' + FD.fmt(Math.round(a.fairKostak)) + '</b></td><td class="num"><b>' + FD.fmt(Math.round(a.fairSubject)) + '</b></td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="muted small" style="margin:8px 0 0">Fair Kostak = what one application is worth before the lottery (chance × gain if allotted). Fair Subject-to = gain if allotted (paid only on allotment). Gain uses the expected listing price, calibrated on past listings against the unlisted price (' + st.seg + ': listing ≈ ' + pctS(m.listing[st.seg].a * 100) + ' + ' + m.listing[st.seg].b.toFixed(2) + ' × premium). Chance = SEBI lottery, applications from times ÷ the average application size measured on past ' + st.seg + ' IPOs (Retail ' + fac('rii').toFixed(2) + ', sHNI ' + fac('shni').toFixed(2) + ', bHNI ' + fac('bhni').toFixed(2) + ' units), averaged over the likely range.</p></div></div></div>';

    // ---- deal planner for this IPO ----
    var qk = st.ipo || '_manual', quotes = pl.quotes[qk] || {};
    html += '<div class="panel"><div class="panel-head"><div><h2>Deal planner · your accounts</h2><p class="muted" style="margin:4px 0 0">Sell Kostak, sell Subject-to, or apply yourself — for the IPO above. Enter the market quotes you are offered (₹ per application).</p></div></div>' +
      '<div class="form tight" style="margin-bottom:10px">' + accInp('rii', 'Retail accounts') + accInp('shni', 'sHNI accounts') + accInp('bhni', 'bHNI accounts') + accInp('qibAmount', 'QIB amount (₹)') + '</div>' +
      '<div class="tbl"><table class="res"><thead><tr><th>Category</th><th class="num">Kostak quote ₹</th><th class="num">Subject-to quote ₹</th><th class="num">Chance</th><th class="num">Allotments expected</th><th class="num">Apply yourself</th><th class="num">Sell Kostak</th><th class="num">Sell Subject-to</th><th>Best</th></tr></thead><tbody>' +
      APP.map(function (c) {
        var a = adv.cats[c], q = quotes[c] || {};
        var qin = function (k) { return '<input class="rate" data-q="' + c + '" data-qk="' + k + '" type="number" step="any" value="' + (q[k] == null ? '' : q[k]) + '" placeholder="' + (a ? Math.round(k === 'kostak' ? a.fairKostak : a.fairSubject) : '') + '" style="width:92px">'; };
        if (!a) return '<tr><td>' + FD.catPill(CAT_MAP[c]) + '</td><td class="num">' + qin('kostak') + '</td><td class="num">' + qin('subject') + '</td><td colspan="6" class="muted">enter lot size and price</td></tr>';
        var best = a.best, edge = a.options.length > 1 ? best.ev - a.options[1].ev : 0;
        return '<tr><td>' + FD.catPill(CAT_MAP[c]) + '<br><span class="muted small">' + a.n + ' account' + (a.n === 1 ? '' : 's') + '</span></td><td class="num">' + qin('kostak') + '</td><td class="num">' + qin('subject') + '</td>' +
          '<td class="num">' + FD.oneIn(a.p) + '</td><td class="num">' + (a.n ? a.allot.expected.toFixed(1) + '<br><span class="muted small">' + a.allot.p10 + '–' + a.allot.p90 + ' (80%) · none ' + Math.round(a.allot.none * 100) + '%</span>' : '—') + '</td>' +
          '<td class="num">' + FD.fmt(Math.round(a.total.hold)) + '<br><span class="muted small">' + FD.fmt(Math.round(a.hold)) + '/app</span></td>' +
          '<td class="num">' + (a.kostak == null ? '<span class="muted">—</span>' : FD.fmt(Math.round(a.total.kostak)) + '<br><span class="muted small">fixed, no risk</span>') + '</td>' +
          '<td class="num">' + (a.subject == null ? '<span class="muted">—</span>' : FD.fmt(Math.round(a.total.subject)) + '<br><span class="muted small">' + FD.fmt(Math.round(a.p * a.subject)) + '/app expected</span>') + '</td>' +
          '<td><span class="pill ' + (best.k === 'HOLD' ? 'MB' : best.k === 'KOSTAK' ? 'RETAIL' : best.k === 'SKIP' ? 'SME' : 'SHNI') + '">' + best.label + '</span>' + (edge > 0 && a.options.length > 1 ? '<br><span class="muted small">+' + FD.fmt(Math.round(edge * a.n)) + ' vs next</span>' : '') + '</td></tr>';
      }).join('') +
      '<tr class="tot"><td>Total</td><td></td><td></td><td></td><td></td><td class="num">' + FD.fmt(Math.round(adv.total.hold)) + '</td><td></td><td></td><td class="num"><b>' + FD.fmt(Math.round(adv.total.best)) + '</b><br><span class="muted small">best plan, expected</span></td></tr></tbody></table></div>' +
      '<p class="muted small" style="margin:8px 0 0">Kostak is paid whether or not you are allotted, so it removes the lottery and listing risk. Subject-to is paid only on allotment: sell it when the quote is above the gain if allotted (' + (adv.cats.rii ? 'Retail ' + FD.fmt(Math.round(adv.cats.rii.fairSubject)) : '') + '). Applying yourself keeps the full upside and the risk: the listing is below the issue price in about ' + Math.round(L.pLoss * 100) + '% of similar past IPOs. bHNI winners get the minimum HNI lot, so a bigger bid does not raise the chance.</p></div>';

    // ---- all live IPOs ----
    html += planAll(m, pl);

    // ---- comparable IPOs ----
    var comp = P.comparables(withCats, st.seg, +st.size || 1, g, 8, 'rii', f.portion);
    var cw = comp.map(function (r) { return r.w; });
    var med = function (c) { return P.wquant(comp.map(function (r) { return r[c]; }), cw, 0.5); };
    html += '<div class="panel"><div class="panel-head"><div><h2>Most similar past IPOs</h2><p class="muted" style="margin:4px 0 0">' + st.seg + ' IPOs closest in Retail ₹ size and unlisted price premium — what they actually got</p></div></div>' +
      '<div class="tbl"><table class="pt"><thead><tr><th>IPO</th><th>Closed</th><th class="num">Size ₹Cr</th><th class="num">Split Q/N/R</th><th class="num">Premium</th><th class="num">QIB</th><th class="num">sHNI</th><th class="num">bHNI</th><th class="num">Retail</th><th class="num">Total</th><th class="num">Listing</th><th class="num">Retail chance (actual)</th></tr></thead><tbody>' +
      comp.map(function (r) { return rowHtml(r, true); }).join('') +
      '<tr class="tot"><td>Recency-weighted median of these ' + comp.length + '</td><td></td><td class="num">' + Math.round(P.median(comp.map(function (r) { return r.sizeCr; })) || 0).toLocaleString('en-IN') + '</td><td></td><td class="num">' + pc(P.median(comp.map(function (r) { return r.g; }))) + '</td>' +
      ['qib', 'shni', 'bhni', 'rii', 'total'].map(function (c) { return '<td class="num">' + tx(med(c)) + '</td>'; }).join('') + '<td class="num">' + sg(P.median(comp.map(function (r) { return r.listingGainPct; }).filter(function (v) { return v != null; }))) + '</td><td class="num">' + FD.oneIn(P.median(comp.map(function (r) { return actualOdds(r, 'rii'); }).filter(function (v) { return v != null; }))) + '</td></tr></tbody></table></div></div>';

    // ---- matrix ----
    var mx = P.matrix(withCats, st.mSeg, st.mCat);
    var curRow = P.SIZE_B[st.mSeg].findIndex(function (b) { return +st.size >= b[0] && +st.size < b[1]; }), curCol = P.GMP_B.findIndex(function (b) { return g >= b[0] && g < b[1]; });
    html += '<div class="panel"><div class="panel-head"><div><h2>Average subscription by issue size and unlisted price premium</h2><p class="muted" style="margin:4px 0 0">Recency-weighted median times subscribed · number of IPOs below each figure</p></div>' +
      '<div class="row"><span class="seg">' + ['Mainboard', 'SME'].map(function (s) { return '<button data-ms="' + s + '"' + (st.mSeg === s ? ' class="on"' : '') + '>' + s + '</button>'; }).join('') + '</span>' +
      '<span class="seg">' + ['rii', 'shni', 'bhni', 'qib', 'total'].map(function (c) { return '<button data-mc="' + c + '"' + (st.mCat === c ? ' class="on"' : '') + '>' + LBL[c] + '</button>'; }).join('') + '</span></div></div>' +
      '<div class="tbl"><table class="mxt"><thead><tr><th>Issue size \\ Premium</th>' + P.GMP_B.map(function (b) { return '<th>' + b[2] + '</th>'; }).join('') + '</tr></thead><tbody>' +
      mx.map(function (r, ri) { return '<tr><td>' + r.label + '</td>' + r.cells.map(function (c, ci) { var hl = st.mSeg === st.seg && ri === curRow && ci === curCol; return '<td class="' + (hl ? 'hlc' : '') + '" style="' + heat(c.median) + '">' + (c.n ? '<b>' + tx(c.median) + '</b><span class="cnt">' + c.n + '</span>' : '<span class="muted">—</span>') + '</td>'; }).join('') + '</tr>'; }).join('') +
      '</tbody></table></div><p class="muted small" style="margin:8px 0 0">Outlined cell = the IPO in the forecast above.</p></div>';

    // ---- past IPOs ----
    var list = withCats.filter(function (r) { return (!st.tYear || r.year === st.tYear) && (!st.tSeg || r.seg === st.tSeg) && (!st.q || r.name.toLowerCase().indexOf(st.q) >= 0); });
    var key = { close: function (r) { return r.close; }, name: function (r) { return r.name; }, size: function (r) { return r.sizeCr; }, g: function (r) { return r.g == null ? -9 : r.g; }, rii: function (r) { return r.rii || 0; }, shni: function (r) { return r.shni || 0; }, bhni: function (r) { return r.bhni || 0; }, qib: function (r) { return r.qib || 0; }, total: function (r) { return r.total || 0; }, lg: function (r) { return r.listingGainPct == null ? -999 : r.listingGainPct; } }[st.sort];
    list.sort(function (a, b) { var x = key(a), y = key(b); return (x > y ? 1 : x < y ? -1 : 0) * st.dir; });
    var th = function (k, l, num) { return '<th class="sortable' + (num ? ' num' : '') + (st.sort === k ? ' on' : '') + '" data-sort="' + k + '">' + l + '<span class="arr">' + (st.sort === k ? (st.dir > 0 ? '▲' : '▼') : '↕') + '</span></th>'; };
    html += '<div class="panel"><div class="panel-head"><div><h2>Past IPO subscription</h2><p class="muted" style="margin:4px 0 0">Final times subscribed per category · category split (ex-anchor) · unlisted price premium during the issue · listing gain</p></div><div class="row"><input type="search" id="tQ" placeholder="Search IPO" value="' + FD.esc(st.q) + '" style="width:190px"><select id="tYear"><option value="">All years</option>' + FD.opts(years.slice().reverse(), st.tYear) + '</select><select id="tSeg">' + FD.opts([['', 'Mainboard + SME'], ['Mainboard', 'Mainboard'], ['SME', 'SME']], st.tSeg) + '</select><button class="primary" id="tX">Excel</button></div></div>' +
      '<div class="tbl max"><table class="pt" id="histTbl"><thead><tr>' + th('name', 'IPO') + th('close', 'Closed') + th('size', 'Size ₹Cr', 1) + '<th class="num">Split Q/N/R</th>' + th('g', 'Premium', 1) + th('qib', 'QIB', 1) + th('shni', 'sHNI', 1) + th('bhni', 'bHNI', 1) + th('rii', 'Retail', 1) + th('total', 'Total', 1) + th('lg', 'Listing', 1) + '</tr></thead><tbody>' +
      list.map(function (r) { return rowHtml(r); }).join('') + '</tbody></table></div><p class="muted small" style="margin:8px 0 0">' + list.length + ' IPOs</p></div>';

    // ---- methodology ----
    var acc = m.backtest;
    html += '<details class="panel method"><summary><b>Methodology &amp; accuracy</b></summary><div class="method-body">' +
      '<div><h4>Data</h4><ul><li>Category subscription, shares offered per category, applications and winners, lots, listing price and the day-wise table: IPO Premium (ipopremium.in), refreshed daily.</li><li>Unlisted price history: investorgain.com. Premium used = premium on the closing day (else the last before listing).</li>' +
      (h.nseCheck ? '<li>Mainboard category figures replaced with NSE\'s official consolidated bid data for ' + h.nseCheck.matched + ' IPOs.</li>' : '') + '</ul></div>' +
      '<div><h4>Before the issue</h4><ul><li>Per category, on a log scale: the ₹ Cr offered to that category (issue size × its share, ex-anchor), its share of the issue, unlisted price premium, anchor book, that category\'s mood in the last 30 days, and date clashes.</li>' +
      '<li>Why the split matters: a QIB book that is 55% of the issue needs almost twice the money of a 30% book to reach the same times subscribed. Fitted elasticity: ' + ['rii', 'shni', 'bhni', 'qib'].map(function (c) { var q = m.models[st.seg][c]; return q ? LBL[c] + ' ' + q.beta[1].toFixed(2) : ''; }).filter(Boolean).join(', ') + ' (' + st.seg + ').</li>' +
      '<li>Date clash: IPOs open on the same days share investor money, the higher-premium issue taking the larger share; an IPO keeps about (its share)^' + ((m.models[st.seg].rii || {}).beta || [0, 0, 0, 0, 0.5])[4].toFixed(2) + ' of its Retail demand.</li>' +
      '<li>Recent IPOs count more: weight halves every ' + Math.round(m.halfLifeDays / 30.4) + ' months (Data &amp; Settings).</li></ul></div>' +
      '<div><h4>During the issue</h4><ul><li>Subscription is back-loaded: most money, and nearly all QIB money, comes on the last day. From the end of day 2 to the final figure, past Mainboard IPOs grew a median ×3 in Retail, ×6 in sHNI, ×8 in bHNI and ×44 in QIB.</li>' +
      '<li>So the day 1 / day 2 figure is blended with the pre-issue forecast, and only where it has proven better on past IPOs (cross-validated on ' + (m.nDays || 0) + ' IPOs with day-wise data, re-checked at every training): ' + liveSummary(m) + '.</li>' +
      '<li>Elsewhere (QIB, and SME categories where the last-day surge is too erratic) the pre-issue forecast is kept, never below the bids already in.</li></ul></div>' +
      '<div><h4>Accuracy (walk-forward test on the last 150 IPOs)</h4><ul><li>Each IPO forecast using only IPOs that closed before it opened. Typical error before the issue: Retail ×2.1, sHNI ×2.4, bHNI ×2.4, QIB ×2.7 — the old total-size model was ×2.2, ×2.5, ×2.9, ×2.7.</li><li>The likely range shown is the middle 50% of outcomes; the chance and fair Kostak already average over that whole spread.</li></ul></div>' +
      '<div><h4>Chance of allotment (SEBI)</h4><ul><li>Retail: each winner gets one minimum lot by lottery. sHNI (₹2–10 L) and bHNI (above ₹10 L): each winner gets the minimum NII lot by lottery; any balance goes proportionately. QIB: proportionate.</li></ul></div></div></details>';

    el.innerHTML = html;
    wire(el, list);
  };

  // Plan across every Upcoming / Open IPO with your accounts
  function planAll(m, pl) {
    var items = FD.ipos().filter(function (i) { return (i.stage === 'Open' || i.stage === 'Upcoming') && C.price(i) && (i.issueSizeCr || i.sizeCr); }).map(function (i) {
      var f = FD.forecastIpo(i); if (!f) return null;
      var g = i.gmp != null ? i.gmp / C.price(i) : 0, a = P.advise(m, { seg: segOf(i), price: C.price(i), g: g, unit: unitsFor(i), advance: f.advance }, f, pl.acc, pl.quotes[i.id]);
      return { i: i, f: f, a: a, g: g };
    }).filter(Boolean).sort(function (x, y) { return y.a.total.best - x.a.total.best; });
    FD._planAll = items;
    var cell = function (a) { return a ? '<b>' + tx(a.times) + '</b><br><span class="muted small">' + FD.oneIn(a.p) + '</span>' : '<span class="muted">—</span>'; };
    var fair = function (a) { return a ? FD.fmt(Math.round(a.fairKostak)) + ' / ' + FD.fmt(Math.round(a.fairSubject)) : '—'; };
    var acc = pl.acc;
    return '<div class="panel"><div class="panel-head"><div><h2>All live IPOs · best use of your accounts</h2><p class="muted" style="margin:4px 0 0">Every Upcoming and Open IPO, SME and Mainboard, with ' + acc.rii + ' Retail · ' + acc.shni + ' sHNI · ' + acc.bhni + ' bHNI accounts' + (+acc.qibAmount ? ' and ' + FD.fmt(+acc.qibAmount) + ' QIB' : '') + '. Fair values are Kostak / Subject-to per application. Pick an IPO above to enter market quotes for it.</p></div><button class="primary" id="paX">Excel</button></div>' +
      (items.length ? '<div class="tbl max"><table class="pt"><thead><tr><th>IPO</th><th>Dates</th><th class="num">Premium</th><th>Split</th><th class="num">Retail</th><th class="num">sHNI</th><th class="num">bHNI</th><th class="num">QIB</th><th class="num">Fair Retail</th><th class="num">Fair sHNI</th><th class="num">Fair bHNI</th><th class="num">Listing</th><th class="num">Your expected ₹</th><th>Plan</th></tr></thead><tbody>' +
      items.map(function (x) {
        var a = x.a, plan = APP.map(function (c) { var r = a.cats[c]; return r && r.n ? LBL[c] + ': ' + r.best.label : ''; }).filter(Boolean).join('<br>');
        return '<tr><td><a href="#" data-pick="' + x.i.id + '">' + FD.esc(x.i.name) + '</a>' + (x.i.type === 'SME' ? ' <span class="pill SME">SME</span>' : '') + (x.f.rivals.length ? '<br><span class="muted small">clashes with ' + x.f.rivals.length + '</span>' : '') + (x.f.mode === 'live' ? ' <span class="pill OPEN">live</span>' : '') + '</td>' +
          '<td class="nowrap">' + FD.dt(x.i.openDate) + ' – ' + FD.dt(x.i.closeDate) + '</td><td class="num">' + (x.i.gmp == null ? '<span class="muted small">not quoted</span>' : pc(x.g)) + '</td><td class="small">' + Math.round(x.f.portion.qib * 100) + '/' + Math.round(x.f.portion.nii * 100) + '/' + Math.round(x.f.portion.rii * 100) + '<br><span class="muted">' + FD.esc(x.f.splitSrc) + '</span></td>' +
          '<td class="num">' + cell(a.cats.rii) + '</td><td class="num">' + cell(a.cats.shni) + '</td><td class="num">' + cell(a.cats.bhni) + '</td><td class="num">' + tx(x.f.cats.qib && x.f.cats.qib.median) + '</td>' +
          '<td class="num">' + fair(a.cats.rii) + '</td><td class="num">' + fair(a.cats.shni) + '</td><td class="num">' + fair(a.cats.bhni) + '</td>' +
          '<td class="num">' + pctS(a.listing.expectedPct) + '<br><span class="muted small">below issue ' + Math.round(a.listing.pLoss * 100) + '%</span></td><td class="num"><b>' + FD.fmt(Math.round(a.total.best)) + '</b></td><td class="small">' + (plan || '<span class="muted">add accounts</span>') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<p class="muted">No Upcoming or Open IPOs with a price band and issue size yet.</p>') + '</div>';
  }

  // Which categories use day-wise figures, with their cross-validated typical error vs the pre-issue forecast (one day left)
  function liveSummary(m) {
    var out = [];
    ['Mainboard', 'SME'].forEach(function (sg) { ['rii', 'shni', 'bhni', 'total'].forEach(function (c) { var q = ((m.live || {})[sg] || {})[c]; q = q && q[1]; if (q && q.use) out.push(sg + ' ' + LBL[c] + ' ×' + Math.exp(q.cvBlend * 0.6745).toFixed(1) + ' (pre-issue ×' + Math.exp(q.cvPre * 0.6745).toFixed(1) + ')'); }); });
    return out.length ? 'typical error with one day left — ' + out.join(', ') : 'not enough day-wise history yet';
  }
  function fac(c) { return (((FD.model.factors || {})[st.seg] || {})[c] || {}).f || 1; }
  function actualOdds(r, c) { var a = r.src && r.src.apps && r.src.apps[c]; return a && a.reserved > 0 && a.applied > 0 ? Math.min(1, a.reserved / a.applied) : null; }
  function rowHtml(r, odds) {
    var p = r.portion || {};
    return '<tr><td>' + FD.esc(r.name) + (r.seg === 'SME' ? ' <span class="pill SME">SME</span>' : '') + '</td><td class="nowrap">' + FD.dt(r.close) + '</td><td class="num">' + Math.round(r.sizeCr).toLocaleString('en-IN') + '</td><td class="num small">' + (p.known === 'offered' ? Math.round(p.qib * 100) + '/' + Math.round(p.nii * 100) + '/' + Math.round(p.rii * 100) : '<span class="muted">—</span>') + '</td><td class="num">' + pc(r.g) + '</td>' +
      ['qib', 'shni', 'bhni', 'rii', 'total'].map(function (c) { return '<td class="num">' + tx(r[c]) + '</td>'; }).join('') + '<td class="num">' + sg(r.listingGainPct) + '</td>' + (odds === true ? '<td class="num">' + (actualOdds(r, 'rii') == null ? '<span class="muted">—</span>' : FD.oneIn(actualOdds(r, 'rii'))) + '</td>' : '') + '</tr>';
  }
  function pc(g) { return g == null ? '—' : (g * 100).toFixed(0) + '%'; }
  function pctS(v) { return v == null || isNaN(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + '%'; }
  function crf(v) { return v == null ? '—' : '₹' + (v >= 100 ? Math.round(v).toLocaleString('en-IN') : v.toFixed(1)) + ' Cr'; }
  function sg(v) { return v == null ? '—' : '<span class="' + (v >= 0 ? 'pos' : 'neg') + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>'; }
  function tx(v) { if (v == null || isNaN(v)) return '—'; return (v >= 100 ? Math.round(v).toLocaleString('en-IN') : v >= 10 ? v.toFixed(1) : v.toFixed(2)) + '×'; }
  function heat(v) { if (v == null) return ''; var t = Math.max(0, Math.min(1, Math.log10(Math.max(1, v)) / 2.7)); return 'background:color-mix(in srgb, var(--shni) ' + Math.round(6 + t * 34) + '%, transparent)'; }
  function inp(k, label) { return '<label>' + label + ' <input data-k="' + k + '" type="number" step="any" value="' + FD.esc(st[k]) + '"></label>'; }
  function spInp(k, label) { return '<label>' + label + ' <input data-sp="' + k + '" type="number" step="any" value="' + FD.esc(st.split[k]) + '"></label>'; }
  function lvInp(k, label) { return '<label>' + label + ' <input data-lv="' + k + '" type="number" step="any" value="' + FD.esc(st.live[k]) + '"></label>'; }
  function accInp(k, label) { return '<label>' + label + ' <input data-acc="' + k + '" type="number" step="any" min="0" value="' + FD.esc(planner().acc[k]) + '"></label>'; }

  function keepFocus(el, sel, x) { var pos = x.selectionStart; FD.renderPredict(); var n = el.querySelector(sel); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) {} } }
  function wire(el, list) {
    var $ = function (s) { return el.querySelector(s); }, pl = planner();
    $('#pIpo').onchange = function (e) { st.ipo = e.target.value; if (st.ipo) sync(st.ipo); st.mSeg = st.seg; FD.renderPredict(); };
    el.querySelectorAll('[data-seg]').forEach(function (b) { b.onclick = function () { st.seg = b.dataset.seg; st.mSeg = st.seg; if (st.split.mode === 'preset') { var p = P.PRESETS[st.seg][0]; st.split = { mode: 'preset', preset: p.id, qib: p.qib * 100, nii: p.nii * 100, rii: p.rii * 100, anchor: p.anchor * 100 }; } FD.renderPredict(); }; });
    el.querySelectorAll('[data-k]').forEach(function (x) { x.addEventListener(x.type === 'date' ? 'change' : 'input', function () { st[x.dataset.k] = x.value; if (x.type === 'date') FD.renderPredict(); else keepFocus(el, '[data-k="' + x.dataset.k + '"]', x); }); });
    $('#spMode').onchange = function (e) {
      var v = e.target.value;
      if (v === 'data') st.split.mode = 'data';
      else if (v === 'custom') st.split.mode = 'custom';
      else { var p = P.PRESETS[st.seg].find(function (q) { return 'p:' + q.id === v; }); st.split = Object.assign({}, st.split, { mode: 'preset', preset: p.id, qib: p.qib * 100, nii: p.nii * 100, rii: p.rii * 100, anchor: p.anchor * 100 }); }
      saveSplit(); FD.renderPredict();
    };
    el.querySelectorAll('[data-sp]').forEach(function (x) { x.addEventListener('input', function () { st.split[x.dataset.sp] = x.value; st.split.mode = 'custom'; saveSplit(); keepFocus(el, '[data-sp="' + x.dataset.sp + '"]', x); }); });
    $('#lvOn').onchange = function (e) { st.live.on = e.target.checked; FD.renderPredict(); };
    el.querySelectorAll('[data-lv]').forEach(function (x) { x.addEventListener('input', function () { st.live[x.dataset.lv] = x.value; st.live.on = true; keepFocus(el, '[data-lv="' + x.dataset.lv + '"]', x); }); });
    el.querySelectorAll('[data-acc]').forEach(function (x) { x.addEventListener('input', function () { pl.acc[x.dataset.acc] = Math.max(0, +x.value || 0); FD.save(true); keepFocus(el, '[data-acc="' + x.dataset.acc + '"]', x); }); });
    el.querySelectorAll('[data-q]').forEach(function (x) { x.addEventListener('input', function () { var k = st.ipo || '_manual'; var q = pl.quotes[k] = pl.quotes[k] || {}; q[x.dataset.q] = q[x.dataset.q] || {}; q[x.dataset.q][x.dataset.qk] = x.value === '' ? null : +x.value; FD.save(true); keepFocus(el, '[data-q="' + x.dataset.q + '"][data-qk="' + x.dataset.qk + '"]', x); }); });
    el.querySelectorAll('[data-pick]').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); st.ipo = a.dataset.pick; sync(st.ipo); st.mSeg = st.seg; FD.renderPredict(); el.scrollIntoView({ behavior: 'smooth' }); }; });
    $('#rAdd').onclick = function () { st.rivals.push({ name: '', gp: 20, overlap: 3 }); FD.renderPredict(); };
    el.querySelectorAll('[data-r]').forEach(function (x) { x.onchange = function () { st.rivals[+x.dataset.r][x.dataset.rk] = x.value; FD.renderPredict(); }; });
    el.querySelectorAll('[data-rdel]').forEach(function (x) { x.onclick = function () { st.rivals.splice(+x.dataset.rdel, 1); FD.renderPredict(); }; });
    el.querySelectorAll('[data-ms]').forEach(function (b) { b.onclick = function () { st.mSeg = b.dataset.ms; FD.renderPredict(); }; });
    el.querySelectorAll('[data-mc]').forEach(function (b) { b.onclick = function () { st.mCat = b.dataset.mc; FD.renderPredict(); }; });
    el.querySelectorAll('[data-sort]').forEach(function (t) { t.onclick = function () { var k = t.dataset.sort; if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = k === 'name' ? 1 : -1; } FD.renderPredict(); }; });
    $('#tQ').oninput = function (e) { st.q = e.target.value.toLowerCase(); keepFocus(el, '#tQ', e.target); };
    $('#tYear').onchange = function (e) { st.tYear = e.target.value; FD.renderPredict(); };
    $('#tSeg').onchange = function (e) { st.tSeg = e.target.value; FD.renderPredict(); };
    $('#paX').onclick = function () {
      var items = FD._planAll || [];
      FD.excel('FinDeependence-IPO-plan-' + FD.stamp() + '.xlsx', [{ name: 'Live IPO plan', title: 'All live IPOs · forecast, fair Kostak / Subject-to and best use of your accounts',
        cols: [{ h: 'IPO', w: 30 }, { h: 'Type' }, { h: 'Opens', fmt: 'date' }, { h: 'Closes', fmt: 'date' }, { h: 'Premium %', fmt: 'pct' }, { h: 'QIB % (ex-anchor)', fmt: 'pct' }, { h: 'NII %', fmt: 'pct' }, { h: 'Retail %', fmt: 'pct' }, { h: 'Split source', w: 20 },
          { h: 'Retail ×' }, { h: 'sHNI ×' }, { h: 'bHNI ×' }, { h: 'QIB ×' }, { h: 'Retail chance', fmt: 'pct' }, { h: 'sHNI chance', fmt: 'pct' }, { h: 'bHNI chance', fmt: 'pct' },
          { h: 'Fair Kostak Retail', fmt: 'int' }, { h: 'Fair Kostak sHNI', fmt: 'int' }, { h: 'Fair Kostak bHNI', fmt: 'int' }, { h: 'Fair Subject-to Retail', fmt: 'int' }, { h: 'Fair Subject-to sHNI', fmt: 'int' }, { h: 'Fair Subject-to bHNI', fmt: 'int' },
          { h: 'Expected listing %' }, { h: 'Chance listing below issue', fmt: 'pct' }, { h: 'Your expected ₹ (best plan)', fmt: 'int' }, { h: 'Plan', w: 40 }],
        rows: items.map(function (x) { var a = x.a, c = a.cats; var v = function (k, f) { return c[k] ? f(c[k]) : null; };
          return [x.i.name, x.i.type, x.i.openDate, x.i.closeDate, x.g, x.f.portion.qib, x.f.portion.nii, x.f.portion.rii, x.f.splitSrc,
            v('rii', function (r) { return +r.times.toFixed(2); }), v('shni', function (r) { return +r.times.toFixed(2); }), v('bhni', function (r) { return +r.times.toFixed(2); }), x.f.cats.qib ? +x.f.cats.qib.median.toFixed(2) : null,
            v('rii', function (r) { return r.p; }), v('shni', function (r) { return r.p; }), v('bhni', function (r) { return r.p; }),
            v('rii', function (r) { return Math.round(r.fairKostak); }), v('shni', function (r) { return Math.round(r.fairKostak); }), v('bhni', function (r) { return Math.round(r.fairKostak); }),
            v('rii', function (r) { return Math.round(r.fairSubject); }), v('shni', function (r) { return Math.round(r.fairSubject); }), v('bhni', function (r) { return Math.round(r.fairSubject); }),
            +a.listing.expectedPct.toFixed(1), a.listing.pLoss, Math.round(a.total.best), APP.map(function (k) { return c[k] && c[k].n ? LBL[k] + ': ' + c[k].best.label : ''; }).filter(Boolean).join('; ')]; }) }]);
    };
    $('#tX').onclick = function () {
      FD.excel('FinDeependence-past-IPO-subscription-' + FD.stamp() + '.xlsx', [{ name: 'Past IPOs', title: 'Past IPO subscription, category split, unlisted price premium and listing',
        cols: [{ h: 'IPO', w: 30 }, { h: 'Type' }, { h: 'Opened', fmt: 'date' }, { h: 'Closed', fmt: 'date' }, { h: 'Issue size ₹Cr', fmt: 'int' }, { h: 'Price ₹', fmt: 'int' }, { h: 'QIB % (ex-anchor)', fmt: 'pct' }, { h: 'NII %', fmt: 'pct' }, { h: 'Retail %', fmt: 'pct' }, { h: 'Premium ₹', fmt: 'int' }, { h: 'Premium %', fmt: 'pct' }, { h: 'QIB ×' }, { h: 'sHNI ×' }, { h: 'bHNI ×' }, { h: 'Retail ×' }, { h: 'Total ×' }, { h: 'Listing gain %' }, { h: 'Other IPOs open same days', w: 36 }],
        rows: list.map(function (r) { var p = r.portion || {}, k = p.known === 'offered'; return [r.name, r.exchange, r.open, r.close, r.sizeCr, r.price, k ? p.qib : null, k ? p.nii : null, k ? p.rii : null, r.gmp, r.g, r.qib, r.shni, r.bhni, r.rii, r.total, r.listingGainPct, (r.rivals || []).map(function (v) { return v.name; }).join(', ')]; }) },
      { name: 'Size x premium matrix', title: 'Median times subscribed by issue size and unlisted price premium', cols: [{ h: 'Type' }, { h: 'Category' }, { h: 'Issue size', w: 18 }].concat(P.GMP_B.map(function (b) { return { h: b[2] + ' (median ×)' }; })).concat(P.GMP_B.map(function (b) { return { h: b[2] + ' (IPOs)', fmt: 'int' }; })),
        rows: [].concat.apply([], ['Mainboard', 'SME'].map(function (s) { return [].concat.apply([], ['rii', 'shni', 'bhni', 'qib', 'total'].map(function (c) { return P.matrix(FD.model.rows.filter(function (r) { return r.rii != null; }), s, c).map(function (r) { return [s, LBL[c], r.label].concat(r.cells.map(function (x) { return x.median == null ? null : +x.median.toFixed(2); })).concat(r.cells.map(function (x) { return x.n; })); }); })); })) }]);
    };
  }
  function saveSplit() {
    if (!st.ipo) return; var pl = planner();
    if (st.split.mode === 'data') delete pl.split[st.ipo];
    else pl.split[st.ipo] = { qib: (+st.split.qib || 0) / 100, nii: (+st.split.nii || 0) / 100, rii: (+st.split.rii || 0) / 100, anchor: (+st.split.anchor || 0) / 100 };
    FD.save(true); FD.invalidate();
  }
})();
