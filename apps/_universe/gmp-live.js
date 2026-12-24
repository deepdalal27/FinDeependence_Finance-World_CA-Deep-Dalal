/* FinDeependence Universe · one live GMP for every desk.
 * apps/gmp/collect.py reads the public GMP trackers through the day and writes apps/gmp/gmp-live.json: the middle figure per
 * IPO, its range and the trackers behind it. This file loads it and finds an IPO in it. The desks keep their own feeds for
 * dates, prices and subscription. Browser: window.FDGmp. Deal Desk jobs: require(). */
(function (root) {
  var REPO = 'https://raw.githubusercontent.com/deepdalal27/FinDeependence_Finance-World_CA-Deep-Dalal/main/apps/gmp/gmp-live.json';
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // Same rules as key() and same() in apps/gmp/collect.py
  function key(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/\(.*?\)/g, ' ')
      .replace(/\b(ltd|limited|ipo|india|the|company|co|pvt|private|sme|nse|bse|tentative|date)\b/g, '').replace(/[^a-z0-9]/g, '');
  }
  function same(k1, p1, k2, p2) {
    if (!k1 || !k2) return false;
    if (k1 === k2) return true;
    var s = k1.length < k2.length ? k1 : k2, l = s === k1 ? k2 : k1;
    if (s.length < 6 || l.indexOf(s) !== 0) return false;
    return !p1 || !p2 || Math.abs(p1 - p2) <= 0.07 * Math.max(p1, p2);
  }
  function match(list, name, price, nameOf, priceOf) {
    var k = key(name), i;
    for (i = 0; i < list.length; i++) if (k && key(nameOf(list[i])) === k) return list[i];
    for (i = 0; i < list.length; i++) if (same(k, +price || 0, key(nameOf(list[i])), +priceOf(list[i]) || 0)) return list[i];
    return null;
  }
  function find(live, name, price) {
    return live && live.ipos ? match(live.ipos, name, price, function (e) { return e.name; }, function (e) { return e.price; }) : null;
  }

  // The repository copy is the freshest; the copy published with the site is the fallback. Some networks block or stall
  // GitHub's raw host, so it gets 6 seconds.
  function load(local) {
    var urls = [REPO, local], i = 0;
    function next() {
      if (i >= urls.length) return Promise.resolve(null);
      var stop = new AbortController(), timer = setTimeout(function () { stop.abort(); }, 6000);
      return fetch(urls[i++] + '?t=' + Math.floor(Date.now() / 6e4), { cache: 'no-store', signal: stop.signal })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (d) { clearTimeout(timer); return d && d.ipos ? d : next(); }, function () { clearTimeout(timer); return next(); });
    }
    return next();
  }

  // base: [{t, g}] from a desk's own feed, continued by the live readings
  function history(base, e) {
    var h = (e && e.hist) || [], first = h.length ? h[0].t : '9999';
    return (base || []).filter(function (p) { return String(p.t).replace('T', ' ') < first; }).concat(h);
  }

  function rs(v) { return (v < 0 ? '−' : '') + '₹' + Math.abs(v); }
  function when(iso) {
    var d = new Date(new Date(iso).getTime() + 330 * 6e4); // IST
    if (isNaN(d)) return '';
    var h = d.getUTCHours(), m = d.getUTCMinutes();
    return d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ', ' + (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? ' am' : ' pm');
  }
  // "6 trackers, ₹2 to ₹10 · 24 Dec, 3:46 pm"
  function note(e) {
    if (!e) return '';
    return (e.n === 1 ? '1 tracker' : e.n + ' trackers') + (e.low !== e.high ? ', ' + rs(e.low) + ' to ' + rs(e.high) : '') + ' · ' + (e.final ? 'last before listing' : when(e.at));
  }
  // The trackers used for this figure: [{name, url, gmp}], highest first
  function sources(live, e) {
    var by = {}; ((live && live.sources) || []).forEach(function (s) { by[s.id] = s; });
    return ((e && e.used) || []).map(function (id) { return { name: (by[id] || {}).name || id, url: (by[id] || {}).url || '', gmp: e.by[id] }; })
      .sort(function (a, b) { return b.gmp - a.gmp; });
  }

  // Deal Desk records: set gmp, continue gmpHistory, and mark the field so older figures cannot overwrite it. An IPO that
  // no tracker quotes keeps its history but shows no GMP until it lists. Returns how many figures changed.
  function deal(live, ipos) {
    var n = 0, today = new Date(Date.now() + 330 * 6e4).toISOString().slice(0, 10);
    if (!live) return 0;
    (ipos || []).forEach(function (i) {
      var e = find(live, i.name, i.priceHigh), was = i.gmp;
      if (e) { i.gmp = e.gmp; i.gmpHistory = history(i.gmpHistory, e); i.gmpNote = note(e); (i.src = i.src || {}).gmp = 'live'; }
      else if (was != null && !(i.listingDate && i.listingDate <= today)) i.gmp = null;
      if (i.gmp !== was) n++;
    });
    return n;
  }
  // IPO Tracker: the row shape its own GMP page reader returns
  function rows(live) {
    var d = function (x) { return +x.slice(8) + ' ' + MON[+x.slice(5, 7) - 1]; };
    return ((live && live.ipos) || []).filter(function (e) { return !e.final; }).map(function (e) {
      return { name: e.name, gmp: e.gmp, price: e.price, estPrice: e.price ? +(e.price + e.gmp).toFixed(2) : null, gainPct: e.pct, pct: e.pct,
        dates: e.open && e.close ? d(e.open) + ' - ' + d(e.close) : null, board: e.board, statusTxt: 'Open', note: note(e) };
    });
  }
  // Past IPOs (history.json): days and last figure before listing, from the Deal Desk feed's GMP history
  function past(list, feed) {
    var n = 0;
    (list || []).forEach(function (x) {
      if (!x.listingDate || x.listingDate < '2026-12-15') return; // earlier IPOs have their GMP from the history source
      var i = match(feed || [], x.name, x.price, function (e) { return e.name; }, function (e) { return e.priceHigh; });
      var s = (x.gmpSeries || []).slice(), last = s.length ? s[s.length - 1].date : '', day = {};
      ((i && i.gmpHistory) || []).forEach(function (p) { day[p.t.slice(0, 10)] = p.g; });
      Object.keys(day).sort().forEach(function (d) { if (d > last && d < x.listingDate) s.push({ date: d, gmp: day[d], tag: 'live' }); });
      if (!s.length) return;
      if (s.length > (x.gmpSeries || []).length) x.gmpSeries = s;
      if (x.gmpFinal == null) { x.gmpFinal = s[s.length - 1].gmp; n++; }
    });
    return n;
  }

  var api = { key: key, find: find, load: load, history: history, when: when, note: note, sources: sources, deal: deal, rows: rows, past: past };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.FDGmp = api;
})(typeof window !== 'undefined' ? window : globalThis);
