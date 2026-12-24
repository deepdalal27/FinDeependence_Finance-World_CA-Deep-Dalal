"""Temporary, second pass: capture the GMP tables, the ipopremium list fields and the relay behaviour. Log only."""
import base64, gzip, html, json, re, urllib.request, urllib.error, urllib.parse, http.cookiejar
from concurrent.futures import ThreadPoolExecutor
UA = "ipo-gmp-reader/1.0"
PAGES = {
 "alphave": "https://www.alphave.in/ipo", "ipomarket": "https://www.ipomarket.in/gmp", "theipolist": "https://theipolist.in/ipo-gmp",
 "ipogmpradar": "https://ipogmpradar.com/", "ipowiz": "https://www.ipowiz.in/ipo-grey-market-premium-live-ipo-gmp",
 "ipoindiahub": "https://www.ipoindiahub.com/ipo-grey-market-premium-gmp/", "ipomaster": "https://ipomaster.net/ipo-gmp",
 "gmponipo": "https://gmponipo.com/ipo-gmp-today", "ipo4u": "https://www.ipo4u.in/ipo-grey-market", "ipometrics": "https://ipometrics.in/gmp"}
def get(u, h=None, t=20, op=None):
    try:
        r = (op.open if op else urllib.request.urlopen)(urllib.request.Request(u, headers={"User-Agent": UA, "Accept": "*/*", **(h or {})}), timeout=t)
        return r.status, dict(r.headers), r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e: return e.code, dict(e.headers), e.read().decode("utf-8", "replace")[:600]
    except Exception as e: return 0, {}, str(e)
def text(s): return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()
def slim(t):
    t = re.sub(r"<(svg|script|style|img|path)\b.*?(</\1>|/?>)", "", t, flags=re.S | re.I)
    return re.sub(r'\s(?:class|style|d|href|src|srcset|title|aria-[a-z]+|data-(?!label)[a-z-]+)="[^"]*"', "", t)
with ThreadPoolExecutor(8) as ex: got = dict(zip(PAGES, ex.map(get, PAGES.values())))
for k, (st, h, b) in got.items():
    keep = [slim(t) for t in re.findall(r"<table.*?</table>", b, re.S | re.I)[:3]]
    note = [text(m)[:160] for m in re.findall(r"[^<>]{0,60}(?:[Uu]pdated|refresh)[^<>]{0,90}", re.sub(r"<script.*?</script>", "", b, flags=re.S))[:4]]
    print("PAGE", k, st, len(b), "| cors", h.get("Access-Control-Allow-Origin"), "| notes", note)
    z = base64.b64encode(gzip.compress("\n<!--T-->\n".join(keep)[:400000].encode())).decode()
    for i in range(0, len(z), 6000): print("B64", k, z[i:i + 6000])
# ipopremium list data: which field carries the unlisted price now?
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
st, h, p = get("https://www.ipopremium.in/", op=op); print("\nIPP home", st, len(p))
m = re.search(r'ajax:\s*\{\s*url:\s*"([^"]+)"', p); print("IPP ajax", m and m.group(1)[:200])
i = p.find("Unlisted Price"); print("IPP col", re.sub(r"\s+", " ", p[max(0, i - 300): i + 300]))
print("IPP note", [text(x)[:260] for x in re.findall(r"[^<>]*\*[^<>]*[Uu]nlisted[^<>]*|[^<>]*[Uu]nlisted [Pp]rice[^<>]*", p)[:6]])
print("IPP columns", re.sub(r"\s+", " ", (re.search(r"columns:\s*\[.*?\]\s*,", p, re.S) or [""])[0])[:1800])
if m:
    u = json.loads('"' + m.group(1) + '"') + "&" + urllib.parse.urlencode({"draw": 1, "start": 0, "length": 40})
    st, h, b = get(u, {"X-Requested-With": "XMLHttpRequest", "Referer": "https://www.ipopremium.in/"}, op=op); print("IPP json", st, len(b), b[:150])
    try:
        d = json.loads(b)["data"]; print("IPP keys", sorted(d[0])); print("IPP row", json.dumps(d[0])[:1500])
        for r in d[:16]: print("IPP", text(r.get("name"))[:40], "|", {k: text(str(v))[:40] for k, v in r.items() if re.search(r"prem|unlist|gmp|price|kostak|estim", k, re.I)})
    except Exception as e: print("IPP err", e)
# relays the IPO Tracker already uses: can the browser read a GMP page through them?
t = "https://theipolist.in/ipo-gmp"; O = {"Origin": "https://deepdalal27.github.io"}
src = open("apps/ipo-tracker/index.html", encoding="utf-8").read()
own = re.findall(r"const (DATA_BRIDGE|GAS_RELAY)='([^']+)'", src)
for n, u in own + [("allorigins", "https://api.allorigins.win/raw?url="), ("codetabs", "https://api.codetabs.com/v1/proxy?quest=")]:
    st, h, b = get(u + urllib.parse.quote(t, safe=""), O, 25); print("RELAY", n, st, len(b), "| cors", h.get("Access-Control-Allow-Origin"), "| has table", "Supreet" in b, "|", text(b)[:120])
