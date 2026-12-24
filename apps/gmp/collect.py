"""Live GMP for every desk, read from several public trackers.

GMP (grey market premium) = unlisted price - upper price band. No exchange publishes it, trackers disagree with each
other, and any of them can stop, change layout or freeze. So this job reads every tracker in SOURCES, ignores the ones
that are down, frozen or dated, and publishes one figure per IPO: the weighted median, with the range and the trackers
behind it. All desks show this same figure through apps/_universe/gmp-live.js.

    python collect.py              fetch the trackers and update gmp-live.json (skipped if just done; --now to force)
    python collect.py --from DIR   read saved pages (DIR/<source id>.html) instead of the web

Standard library only. robots.txt is respected, and a page that shows a bot check is skipped, never bypassed.
"""
import datetime as dt
import gzip
import json
import os
import re
import sys
import urllib.error
import urllib.request
import urllib.robotparser
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from urllib.parse import urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "gmp-live.json")
DEAL = os.path.join(HERE, "..", "deal-desk", "site", "ipos.json")
PLANNER = os.path.join(HERE, "..", "max-profit", "gmp.json")
UA = "ipo-gmp-reader/1.0"
IST = dt.timezone(dt.timedelta(hours=5, minutes=30))

# id, name, page, weight. Any page with a table that has an IPO column and a GMP (or "Unlisted") column can be added.
SOURCES = [
    ("theipolist", "The IPO List", "https://theipolist.in/ipo-gmp", 3),
    ("ipowiz", "IPOwiz", "https://www.ipowiz.in/ipo-grey-market-premium-live-ipo-gmp", 3),
    ("ipomaster", "IPO Master", "https://ipomaster.net/ipo-gmp", 2),
    ("ipoindiahub", "IPO India Hub", "https://www.ipoindiahub.com/ipo-grey-market-premium-gmp/", 2),
    ("alphave", "AlphaVe", "https://www.alphave.in/ipo", 1),
    ("gmponipo", "GMP on IPO", "https://gmponipo.com/ipo-gmp-today", 1),
    ("ipomarket", "IPO Market", "https://www.ipomarket.in/gmp", 1),
    ("ipogmpradar", "IPO GMP Radar", "https://ipogmpradar.com/", 1),
    # Standby: these stopped showing GMP in December 2026. They are still checked, so if one resumes it counts again.
    ("ipopremium", "IPO Premium", "https://www.ipopremium.in/", 3),   # read by apps/max-profit/scripts/fetch_gmp.py
    ("investorgain", "Investorgain", "https://www.investorgain.com/report/ipo-gmp-live/331/", 3),
    ("ipowatch", "IPO Watch", "https://ipowatch.in/ipo-grey-market-premium-latest-ipo-gmp/", 2),
    ("ipotrack", "IPOTrack", "https://ipotrack.in/ipo-gmp", 1),
]
# On 24 Dec 2026 this one still showed the figures of 16 Dec. It counts only after it is seen to change a figure.
UNPROVEN = {"ipogmpradar"}

HALF_AFTER = 30     # hours without any change, while others moved: half weight
FROZEN_AFTER = 72   # hours without any change, while others moved: ignored
ROW_MAX_AGE = 36    # hours: a row that carries its own, older time is ignored
KEEP_DAYS = 45      # keep an IPO this long after it lists
ALL_ZERO_ROWS = 5   # a page with this many IPOs and 0 for each has a blank column, not a reading
MIN_GAP = 8         # minutes: several data jobs can finish together, the trackers are read once
HIST_MAX = 120


# ---------- reading a page ----------
class Tables(HTMLParser):
    """Every table as rows of cells. A cell keeps its text pieces (split where a tag starts or ends), the pieces inside
    its first link, and the first <time datetime>."""
    SKIP = {"script", "style", "svg"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tables, self.row, self.cell = [], None, None
        self.skip = self.link = 0
        self.fresh = True

    def handle_starttag(self, tag, attrs):
        self.fresh = True
        if tag in self.SKIP:
            self.skip += 1
        elif tag == "table":
            self.tables.append([])
        elif tag == "tr" and self.tables:
            self.row = []
            self.tables[-1].append(self.row)
        elif tag in ("td", "th") and self.row is not None:
            self.cell = {"parts": [], "link": [], "time": None}
            self.row.append(self.cell)
            self.link = 0
        elif tag == "a" and self.cell is not None and not self.cell["link"]:
            self.link = 1
        elif tag == "time" and self.cell is not None and not self.cell["time"]:
            self.cell["time"] = dict(attrs).get("datetime")

    def handle_endtag(self, tag):
        self.fresh = True
        if tag in self.SKIP:
            self.skip = max(0, self.skip - 1)
        elif tag == "a":
            self.link = 0
        elif tag in ("td", "th"):
            self.cell = None
        elif tag in ("tr", "table"):
            self.row = self.cell = None

    def handle_data(self, data):
        if self.cell is None or self.skip or not data.strip():
            return
        for name in ("parts", "link") if self.link else ("parts",):
            bits = self.cell[name]
            if self.fresh or not bits:   # an HTML comment inside "+<!-- -->₹<!-- -->5" does not split the text
                bits.append(data)
            else:
                bits[-1] += data
        self.fresh = False


def text(cell):
    return re.sub(r"\s+", " ", " ".join(cell["parts"])).strip()


MINUS = {"-", "\u2212"}
RUPEES = re.compile(r"([+\-\u2212]?)\s*(?:₹|Rs\.?|INR)\s*([+\-\u2212]?)\s*(\d[\d,]*(?:\.\d+)?)", re.I)
PLAIN = re.compile(r"\s*([+\-\u2212]?)()\s*(\d[\d,]*(?:\.\d+)?)(?![\d%])\s*(?:\(|$)")


def rupees(s):
    """First rupee amount in the text, or None. 'No GMP', '—' and '' are None: a missing figure is never read as 0."""
    m = RUPEES.search(s or "") or PLAIN.match(s or "")
    if not m:
        return None
    v = float(m[3].replace(",", ""))
    return -v if v and {m[1], m[2]} & MINUS else v


def top_price(s):
    v = [float(x.replace(",", "")) for x in re.findall(r"\d[\d,]*(?:\.\d+)?", s or "")]
    return max(v) if v else None


STATUS_WORD = re.compile(r"(?:updated|open|closed?|closes|upcoming|live|ongoing|allotted|listed|sme|mainboard|nse|bse)\b", re.I)


def tidy(name):
    name = re.sub(r"\(.*?\)", " ", name)
    name = re.sub(r"\s+", " ", name).strip(" .·-")
    while True:
        short = re.sub(r"[\s.,]+(?:IPO|GMP|SME|Ltd|Limited)\.?$", "", name, flags=re.I)
        if short == name:
            return name
        name = short


def name_in(cell):
    for bits in (cell["link"], cell["parts"]):
        for bit in bits:
            bit = re.sub(r"\s+", " ", bit).strip()
            if len(bit) > 2 and not STATUS_WORD.match(bit):
                return tidy(bit)
    return ""


def columns(head):
    """Column numbers found from the header text, so a tracker can reorder its columns without breaking this."""
    h = [re.sub(r"[^a-z%/ ]+", " ", text(c).lower()).strip() for c in head]

    def find(pattern, but=None):
        return next((i for i, x in enumerate(h) if re.search(pattern, x) and not (but and re.search(but, x))), None)

    gmp = find(r"\bgmp\b|\bunlisted\b", r"%|said|trend|range|reliab|implied")
    if gmp in (None, 0) or not re.search(r"\b(ipo|company|issue|name)\b", h[0] if h else ""):
        return None
    return {
        "gmp": gmp, "price": find(r"price band|issue price|^price\b"), "est": find(r"\best\b|implied", r"\bgmp\b|unlisted|gain"),
        "profit": find(r"profit / lot"), "lot": find(r"^lot\b"), "updated": find(r"^updated"),
        "listed": bool(re.search(r"\b(final|last)\b", h[gmp])) or any(re.match(r"listed\b", x) for x in h),
    }


def parse(page):
    """[{name, sme, price, gmp, at, listed}] from every GMP table on a page."""
    p = Tables()
    p.feed(page)
    out = []
    for rows in p.tables:
        col = columns(rows[0]) if rows else None
        if not col:
            continue
        for row in rows[1:]:
            def cell(k):
                i = col[k]
                return row[i] if i is not None and i < len(row) else None
            if len(row) <= col["gmp"]:
                continue
            name, g = name_in(row[0]), rupees(text(cell("gmp")))
            if not name or g is None:
                continue
            price = top_price(text(cell("price"))) if cell("price") else None
            profit, lot = (rupees(text(cell("profit"))) if cell("profit") else None), (top_price(text(cell("lot"))) if cell("lot") else None)
            if profit is not None and lot and abs(profit / lot - g) <= 0.51:
                g = round(profit / lot, 1)   # the page rounds GMP to the rupee; profit per lot keeps the paise
            listed = col["listed"] or "listed" in [b.strip().lower() for b in row[0]["parts"]]
            est = rupees(text(cell("est"))) if cell("est") else None
            if price and (abs(g) > 3 * price or (est and not listed and abs(price + g - est) > max(1.5, 0.015 * price))):
                continue   # the numbers in the row do not agree with each other: misread
            at = cell("updated")["time"] if cell("updated") else None
            out.append({"name": name, "sme": bool(re.search(r"\bSME\b", " ".join(text(c) for c in row[:2]))), "price": price,
                        "gmp": round(g, 2), "at": at, "listed": listed})
    return out


# ---------- matching names ----------
def key(name):
    s = re.sub(r"\(.*?\)", " ", str(name or "").lower())
    s = re.sub(r"\b(ltd|limited|ipo|india|the|company|co|pvt|private|sme|nse|bse|tentative|date)\b", "", s)
    return re.sub(r"[^a-z0-9]", "", s)


def same(a, b):
    """a, b: {key, price}. Same key, or one name is the start of the other and the price band agrees."""
    p, q = a["key"], b["key"]
    if not p or not q:
        return False
    if p == q:
        return True
    short, long = sorted((p, q), key=len)
    if len(short) < 6 or not long.startswith(short):
        return False
    x, y = a.get("price"), b.get("price")
    return not x or not y or abs(x - y) <= 0.07 * max(x, y)


# ---------- one figure from many ----------
def hours(since, now):
    try:
        return (now - dt.datetime.fromisoformat(str(since).replace("Z", "+00:00"))).total_seconds() / 3600
    except ValueError:
        return None


def weigh(sources, now):
    """Weight per source id. A tracker whose figures stand still while two others move is copying old numbers."""
    still = {s["id"]: hours(s.get("movedAt") or s.get("since"), now) or 0 for s in sources}
    out = {}
    for s in sources:
        others = [h for k, h in still.items() if k != s["id"]]
        moved = lambda limit: sum(1 for o in sources if o["id"] != s["id"] and o.get("movedAt") and still[o["id"]] <= limit) >= 2
        w = s["weight"]
        if s["id"] in UNPROVEN and not s.get("movedAt"):
            w, s["note"] = 0, "not used: its figures have not changed since it was added"
        elif others and still[s["id"]] > FROZEN_AFTER and moved(FROZEN_AFTER):
            w, s["note"] = 0, "not used: no change in %d h while others moved" % still[s["id"]]
        elif others and still[s["id"]] > HALF_AFTER and moved(HALF_AFTER):
            w = w / 2
        out[s["id"]] = w
    return out


def settle(readings, weight, now):
    """readings {source: {gmp, at}} -> (gmp, [sources used]) or (None, [])."""
    use = {k: r["gmp"] for k, r in readings.items()
           if weight.get(k) and not (r.get("at") and (hours(r["at"], now) or 0) > ROW_MAX_AGE)}
    # Many trackers print ₹0 until somebody quotes a premium. Zeros count only when they outnumber the quotes.
    quoted = {k: g for k, g in use.items() if g}
    if quoted and len(quoted) >= len(use) - len(quoted):
        use = quoted
    if not use:
        return None, []
    order = sorted(use.items(), key=lambda kv: kv[1])
    half, run = sum(weight[k] for k in use) / 2, 0
    for k, g in order:
        run += weight[k]
        if run >= half - 1e-9:   # an even split settles on the lower figure
            return g, [k for k, _ in order]


# ---------- the IPO list ----------
def load(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def known_ipos(today):
    """Names, prices and dates from the desks' own feeds, newest first."""
    out = []
    for x in load(DEAL, {}).get("ipos", []):
        out.append({"name": tidy(x.get("name") or ""), "board": "SME" if x.get("type") == "SME" else "Mainboard", "price": x.get("priceHigh"),
                    "open": x.get("openDate"), "close": x.get("closeDate"), "listing": x.get("listingDate")})
    for x in load(PLANNER, {}).get("ipos", []):
        out.append({"name": tidy(x.get("name") or ""), "board": "SME" if "sme" in (x.get("exch") or "").lower() else "Mainboard",
                    "price": x.get("priceHigh"), "open": x.get("open"), "close": x.get("close"), "listing": x.get("listing")})
    oldest = (today - dt.timedelta(days=KEEP_DAYS)).isoformat()
    ipos = []
    for x in out:
        x["key"] = key(x["name"])
        if x["key"] and (x["listing"] or x["close"] or "9999") >= oldest and not any(same(x, y) for y in ipos):
            ipos.append(x)
    return ipos


def is_listed(ipo, now):
    """GMP ends when trading starts: 10:00 IST on the listing day."""
    ist = now.astimezone(IST)
    return bool(ipo.get("listing")) and (ipo["listing"], 10) <= (ist.date().isoformat(), ist.hour)


def update(old, pages, now):
    """old: the previous gmp-live.json, pages: {source id: [rows] or 'reason it failed'} -> the new gmp-live.json."""
    stamp = now.astimezone(dt.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    before = {s["id"]: s for s in old.get("sources", [])}
    ipos = known_ipos(now.astimezone(IST).date())
    was = old.get("ipos", [])
    for x in was:   # IPOs that have left the desks' feeds
        if not any(same(x, y) for y in ipos):
            ipos.append({k: x.get(k) for k in ("key", "name", "board", "price", "open", "close", "listing")})
    live, last, sources = {}, {}, []
    prev = lambda i: next((x for x in was if same(x, ipos[i])), {})
    for sid, name, url, weight in SOURCES:
        s, rows = before.get(sid, {}), pages.get(sid, "not read")
        note, now_rows, moved = (rows if isinstance(rows, str) else ""), {}, False
        for r in [] if note else rows:
            # The desks' own feeds decide what is an IPO: trackers also list old and only rumoured issues.
            me = {"key": key(r["name"]), "price": r["price"]}
            i = next((n for n, y in enumerate(ipos) if y["key"] == me["key"]), None)
            if i is None:
                i = next((n for n, y in enumerate(ipos) if same(me, y)), None)
            if i is not None and (r["listed"] or is_listed(ipos[i], now)):
                last.setdefault(i, {}).setdefault(sid, r)
            elif i is not None:
                now_rows.setdefault(i, r)
        if len(now_rows) >= ALL_ZERO_ROWS and not any(r["gmp"] for r in now_rows.values()):
            now_rows, note = {}, "every figure is 0, read as blank"
        for i, r in now_rows.items():
            live.setdefault(i, {})[sid] = r
            seen = prev(i).get("by", {}).get(sid)
            moved = moved or (seen is not None and seen != r["gmp"])
        sources.append({"id": sid, "name": name, "url": url, "weight": weight, "ok": bool(now_rows), "rows": len(now_rows), "since": s.get("since") or stamp,
                        "movedAt": stamp if moved else s.get("movedAt"), "okAt": stamp if now_rows else s.get("okAt"),
                        "note": note or ("" if now_rows else "no GMP figures on the page")})
    weight = weigh(sources, now)
    out = []
    for i, x in enumerate(ipos):
        p, e = prev(i), dict(x)
        e.update({k: p.get(k) for k in ("gmp", "low", "high", "n", "at")}, by=p.get("by", {}), used=p.get("used", []), hist=p.get("hist", []))
        done = is_listed(x, now)
        if done:
            e["final"] = True   # trading has started: this is the last figure before listing
        g, used = settle(live.get(i, {}), weight, now)
        if done and e["gmp"] is None:   # listed before we ever read it: the trackers' last figure, if two of them have one
            g, used = settle(last.get(i, {}), weight, now)
            if len(used) < 2:   # the desks' own record is better than one tracker's memory
                g = None
        if g is not None:
            now_by = {k: r["gmp"] for k, r in (last if done else live)[i].items()}
            at = stamp
            if done:   # a figure from before trading started, so it is dated the day before listing
                at = (dt.date.fromisoformat(x["listing"]) - dt.timedelta(days=1)).isoformat() + "T12:00:00Z"
            vals = [now_by[k] for k in used]
            e.update(gmp=g, low=min(vals), high=max(vals), n=len(used), at=at, used=used)
            if not e["hist"] or e["hist"][-1]["g"] != g:
                e["hist"] = (e["hist"] + [{"t": at[:16].replace("T", " "), "g": g}])[-HIST_MAX:]
            e["by"] = {**e["by"], **now_by}   # a tracker that is down keeps its last figure here, to see later whether it moved
        elif i in live:
            e["by"] = {**e["by"], **{k: r["gmp"] for k, r in live[i].items()}}
        if e["gmp"] is None:
            continue
        e["pct"] = round(e["gmp"] / e["price"] * 100, 2) if e.get("price") else None
        end = e.get("listing") or e.get("close")
        limit = (now - dt.timedelta(days=KEEP_DAYS)).date().isoformat()
        if (end or (e["at"] or "")[:10]) >= limit:
            out.append(e)
    out.sort(key=lambda e: (e.get("close") or "9999", e["name"]), reverse=True)
    backing = {k for e in out if e["at"] == stamp for k in e["used"]}
    for s in sources:
        s["used"] = s["id"] in backing
        if s["ok"] and not s["used"] and not s["note"]:
            s["note"] = "not used: its figures are more than %d h old" % ROW_MAX_AGE
    changed = {e["key"]: e["gmp"] for e in out} != {e["key"]: e["gmp"] for e in was}
    return {"updated": stamp, "changed": stamp if changed else old.get("changed") or stamp,
            "method": "Weighted median of the trackers marked used. GMP = unlisted price - upper price band.",
            "sources": sources, "ipos": out}


# ---------- fetching ----------
def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html", "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=25) as r:
        body = r.read()
        return (gzip.decompress(body) if r.headers.get("Content-Encoding") == "gzip" else body).decode("utf-8", "replace")


def allowed(url):
    """True unless the site's robots.txt says no. No robots.txt means no restriction."""
    u = urlsplit(url)
    try:
        rules = get(f"{u.scheme}://{u.netloc}/robots.txt")
    except urllib.error.HTTPError as e:
        return e.code not in (401, 403)
    rp = urllib.robotparser.RobotFileParser()
    rp.parse(rules.splitlines())
    return rp.can_fetch(UA, url)


def read(source):
    sid, _, url, _ = source
    if sid == "ipopremium":   # its own job reads the site; a blank GMP there is null, so only real figures arrive here
        d = load(PLANNER, {})
        return sid, [{"name": tidy(x["name"]), "sme": "sme" in (x.get("exch") or "").lower(), "price": x.get("priceHigh"), "gmp": x["gmp"],
                      "at": d.get("updated"), "listed": False} for x in d.get("ipos", []) if x.get("gmp") is not None]
    why = "no answer"
    for _ in range(2):
        try:
            if not allowed(url):
                return sid, "robots.txt does not allow it"
            page = get(url)
            if re.search(r"<title>\s*Just a moment|cf-chl|challenge-platform/h", page[:9000]):
                return sid, "bot check shown, skipped"
            return sid, parse(page)
        except urllib.error.HTTPError as e:
            why = f"HTTP {e.code}"
        except Exception as e:  # noqa: BLE001  one bad tracker must not stop the others
            why = type(e).__name__
    return sid, why


def dump(data):
    """One line per source and per IPO, so each commit's diff stays readable."""
    line = lambda x: json.dumps(x, ensure_ascii=False, separators=(",", ":"))
    head = [f" {json.dumps(k)}: {line(v)}" for k, v in data.items() if not isinstance(v, list)]
    lists = [f" {json.dumps(k)}: [\n  " + ",\n  ".join(map(line, v)) + "\n ]" for k, v in data.items() if isinstance(v, list)]
    return "{\n" + ",\n".join(head + lists) + "\n}\n"


def report(data):
    rows = [f"{s['name']}: {s['rows']} IPOs{'' if s['used'] else ' (not used)'}{' · ' + s['note'] if s['note'] else ''}" for s in data["sources"]]
    rows += [f"{e['name']}: GMP {e['gmp']:g} ({e['n']} trackers, {e['low']:g} to {e['high']:g}) "
             + ", ".join(f"{k} {v:g}" for k, v in e["by"].items()) for e in data["ipos"] if e["at"] == data["updated"]]
    return "\n".join(rows)


def main(args):
    now = dt.datetime.now(dt.timezone.utc)
    old = load(OUT, {})
    if not args and old.get("updated") and hours(old["updated"], now) * 60 < MIN_GAP:
        print("Read less than %d minutes ago, nothing to do" % MIN_GAP)
        return
    if args[:1] == ["--from"]:
        pages = {}
        for sid, *_ in SOURCES:
            path = os.path.join(args[1], sid + ".html")
            if os.path.exists(path):
                with open(path, encoding="utf-8") as f:
                    pages[sid] = parse(f.read())
    else:
        with ThreadPoolExecutor(len(SOURCES)) as pool:
            pages = dict(pool.map(read, SOURCES))
    if not any(isinstance(p, list) and p for p in pages.values()):
        sys.exit("No tracker could be read, keeping the previous figures: " + json.dumps({k: v for k, v in pages.items() if isinstance(v, str)}))
    data = update(old, pages, now)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(dump(data))
    print(report(data))


if __name__ == "__main__":
    main(sys.argv[1:])
