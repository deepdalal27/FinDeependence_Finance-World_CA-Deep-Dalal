"""Temporary: which public GMP list pages can this runner read, and how are they laid out? Prints to the log only."""
import html, json, re, sys, time, urllib.request, urllib.error, urllib.parse
UA = "ipo-gmp-reader/1.0"
NAMES = ["Transline", "Krishna Buildspace", "Sagar Defence", "Supreet", "Shriram Food", "Oswal Cables", "Conceptia", "Utazzo", "Maharaja Polyfab", "Neptune Holidays", "Ecofuel", "Anjali Labtech", "Apar Advertisers"]
URLS = """https://www.alphave.in/ipo
https://www.ipomarket.in/gmp
https://theipolist.in/ipo-gmp
https://ipometrics.in/gmp
https://ipogmpradar.com/
https://mainboardgmp.com/ipo-gmp
https://www.ipowiz.in/ipo-grey-market-premium-live-ipo-gmp
https://www.ipoindiahub.com/ipo-grey-market-premium-gmp/
https://ipo-trend.com/ipo-gmp
https://ipomaster.net/ipo-gmp
https://www.ipo4u.in/ipo-grey-market
https://chanakyanipothi.com/ipo-gmp-today/
https://gmponipo.com/ipo-gmp-today
https://ipotrack.in/ipo-gmp
https://ipowatch.in/ipo-grey-market-premium-latest-ipo-gmp/
https://www.investorgain.com/report/live-ipo-gmp/331/
https://www.ipopremium.in/""".split()

def get(u, t=25):
    try:
        r = urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": UA, "Accept": "text/html,application/json,*/*"}), timeout=t)
        return r.status, r.headers.get("content-type", ""), r.read().decode("utf-8", "replace"), r.url
    except urllib.error.HTTPError as e:
        return e.code, "", e.read().decode("utf-8", "replace")[:3000], u
    except Exception as e:
        return 0, "", str(e), u

def text(s): return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()

for u in URLS:
    host = "{0.scheme}://{0.netloc}".format(urllib.parse.urlparse(u))
    rs, _, rb, _ = get(host + "/robots.txt", 15)
    st, ct, body, final = get(u)
    wall = bool(re.search(r"Just a moment|cf-chl|challenge-platform|captcha", body[:9000], re.I))
    hits = [n for n in NAMES if n.lower() in body.lower()]
    print("\n" + "=" * 100); print(u, "| status", st, "| len", len(body), "| wall", wall, "| final", final if final != u else "same")
    ua_block, rules = False, []
    for line in (rb if rs == 200 else "").splitlines():
        l = line.strip()
        if re.match(r"user-agent:", l, re.I): ua_block = l.split(":", 1)[1].strip() == "*"
        elif ua_block and re.match(r"(dis)?allow:|crawl-delay:", l, re.I): rules.append(l)
    print("robots", rs, rules[:14]); print("names", len(hits), hits)
    if st != 200 or not hits: print("BODY", text(body)[:300]); continue
    tables = re.findall(r"<table.*?</table>", body, re.S | re.I); print("tables", len(tables), "| next_data", "__NEXT_DATA__" in body, "| next_f", "self.__next_f" in body, "| ldjson", body.count("application/ld+json"))
    for t in tables[:4]:
        rows = re.findall(r"<tr.*?</tr>", t, re.S | re.I); 
        for r in rows[:5]: print("  ROW", [text(c)[:60] for c in re.findall(r"<t[hd].*?</t[hd]>", r, re.S | re.I)])
        for r in rows[5:]:
            if any(n.lower() in r.lower() for n in NAMES): print("  HIT", [text(c)[:60] for c in re.findall(r"<t[hd].*?</t[hd]>", r, re.S | re.I)])
    i = body.lower().find("transline"); print("RAW", re.sub(r"\s+", " ", body[max(0, i - 200): i + 900]))
    m = re.search(r"(?:last\s+)?updated[^<]{0,80}", text(body), re.I); print("UPDATED", m and m.group(0)[:120])
    time.sleep(1)
