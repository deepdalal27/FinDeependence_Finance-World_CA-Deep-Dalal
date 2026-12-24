"""Temporary, third pass: run the real collector from a GitHub runner, plus a look at more candidate trackers. Log only."""
import json, os, sys
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, "apps/gmp")
import collect as C
now = C.dt.datetime.now(C.dt.timezone.utc)
with ThreadPoolExecutor(8) as ex: pages = dict(ex.map(C.read, C.SOURCES))
d = C.update(C.load(C.OUT, {}), pages, now)
print("LIVE", d["updated"]); print("\n".join("LIVE " + l for l in C.report(d).splitlines()))
MORE = ["https://www.greymarketpremium.com/gmp.php", "https://www.gmpipowatch.in/", "https://www.gmpipowatch.in/ipo-gmp", "https://www.ipoplatform.com/ipo-grey-market-premium", "https://ipoji.com/ipo-gmp",
 "https://www.ipoji.com/grey-market-premium", "https://ipocentral.in/ipo-grey-market-premium/", "https://ipocentral.in/ipo-gmp/", "https://www.ipoguru.in/ipo-gmp", "https://www.ipoguru.in/", "https://iponotify.me/ipo-gmp", "https://iponotify.me/",
 "https://www.indiaipo.in/ipo-gmp", "https://www.ipohub.in/ipo-gmp", "https://ipotrend.in/", "https://ipo-trend.com/ipo-gmp", "https://mainboardgmp.com/ipo-gmp", "https://www.ipowala.in/ipo-gmp", "https://www.finnovate.in/ipo-gmp", "https://theopenpress.in/ipo-gmp",
 "https://ipobrains.com/gmp", "https://www.sptulsian.com/f/ipo-analysis", "https://www.ipopremium.in/", "https://www.ipoupcoming.com/ipo-gmp", "https://ipostatus.in/gmp", "https://www.ipowatch.co.in/", "https://groww.in/ipo", "https://upcomingipo.net/ipo-gmp"]
def look(u):
    sid, rows = C.read(("x", "x", u, 1))
    return u, rows
with ThreadPoolExecutor(10) as ex:
    for u, rows in ex.map(look, MORE):
        print("MORE", u, rows if isinstance(rows, str) else (len(rows), [(r["name"][:14], r["gmp"], (r["at"] or "")[:16]) for r in rows if not r["listed"]][:14]))
