"""python3 -m unittest test_collect   (small rows in each tracker's real layout; the figures are examples)"""
import datetime as dt
import unittest

import collect as C

T0 = dt.datetime(2026, 12, 24, 10, 0, tzinfo=dt.timezone.utc)


def table(head, *rows):
    th = "".join(f"<th>{h}</th>" for h in head.split("|"))
    return f"<table><thead><tr>{th}</tr></thead><tbody>{''.join(f'<tr>{r}</tr>' for r in rows)}</tbody></table>"


PAGES = {
    "theipolist": table(
        "IPO|Status|Price band|GMP|Implied listing|Subscribed",
        "<th><span>K</span><div><a>Krishna Buildspace</a><div><span>Mainboard</span><span>Open<!-- --> · <!-- -->Closes 24 Dec</span></div></div></th>"
        "<td><span>Open</span></td><td>₹129–136</td><td><span>+<!-- -->₹<!-- -->3.5</span><span>2.6<!-- -->% of price</span></td><td>₹139.5</td><td>2.44×</td>",
        "<th><a>Maharaja Polyfab</a><span>SME</span></th><td>Open</td><td>₹84</td><td><span>No GMP</span></td><td>–</td><td>–</td>"),
    "ipowiz": table(
        "IPO|Rating|GMP|Est. listing|Issue price|Profit / lot|Subscribed|Lot|Bidding",
        "<th><a>Krishna Buildspace</a><span>Ongoing</span></th><td><svg><path/></svg></td><td><span>₹4</span><span>+2.6%</span></td><td>₹140</td><td>₹136</td><td>₹385</td><td>5.2x</td><td>110</td><td>22–24 Dec</td>")
    + table("IPO|GMP said|Listed|Gap", "<th><a>UJIN Pharma</a><span>24 Dec</span></th><td>+4.3%</td><td>+8.5%</td><td>+4.3%</td>"),
    "ipomaster": table(
        "IPO|GMP|GMP %|Est. listing|Gain / lot|Price|Dates",
        "<th><a>Krishna Buildspace IPO</a><span><span>Mainboard</span> NSE</span></th><td>₹4.5</td><td>3.31%</td><td>₹140.5</td><td>₹495</td><td>₹136</td><td><time datetime='2026-12-22'>22 Dec</time></td>"),
    "ipoindiahub": table(
        "IPO Name|Price (₹)|GMP|Est. Listing|Open|Close|Listing",
        "<td>Krishna Buildspace</td><td>₹136</td><td>₹2 (+1.47%)</td><td>₹138</td><td>22-Dec</td><td>24-Dec</td><td>30-Dec</td>")
    + table("IPO Name|Price (₹)|Final GMP|Listed On", "<td>Sobo Films Holdings (SME)</td><td>₹81</td><td>₹1 (+1.23%)</td><td>16-Dec</td>"),
    "alphave": table(
        "Company|Bidding dates|Price band|Min invest|Issue size|GMP <span>ⓘ</span>|Subscription",
        "<td><a>Krishna Buildspace Limited</a><span>Mainboard</span><div>KBUILD<!-- --> · Construction</div></td><td>22 Dec</td><td>₹129–136</td><td>₹14,960</td><td>₹134.64 Cr</td><td><span>₹10</span><span>+<!-- -->7.4<!-- -->%</span></td><td>5.293×</td>"),
    "gmponipo": table(
        "IPO Name|Type|Status|Price Band|<button>Unlisted / Est.*</button>|Demand",
        "<td><a><span>K</span><span><span>Krishna Buildspace Ltd.</span><span>Updated <!-- -->24 Dec<!-- --> IST</span></span></a></td><td>Mainboard</td><td>Open</td><td>₹129 – ₹136</td><td><span>+₹10</span><span>+7.4%</span></td><td>Active</td>"),
    "ipomarket": table(
        "<button>Company<!-- --> <span>↕</span></button>|Open Date|Price Band|GMP (₹)|GMP %|Est. Listing|Trend|Status|Close Date|Updated",
        "<td><a>Krishna Buildspace</a></td><td>22 Dec</td><td>₹129 – ₹136</td><td>₹10<span>as of 22 Dec</span></td><td>+7.35%</td><td>₹146</td><td></td><td>OPEN</td><td>24 Dec 2026</td><td><time dateTime='2026-12-22T14:02:55.673Z'>22 Dec, 19:32</time></td>"),
}


def row(name, gmp, price=100, **kw):
    return {"name": name, "sme": False, "price": price, "gmp": gmp, "at": None, "listed": False, **kw}


class Reading(unittest.TestCase):
    def test_every_layout_gives_the_same_ipo(self):
        want = {"theipolist": 3.5, "ipowiz": 3.5, "ipomaster": 4.5, "ipoindiahub": 2, "alphave": 10, "gmponipo": 10, "ipomarket": 10}
        for sid, gmp in want.items():
            r = C.parse(PAGES[sid])[0]
            self.assertEqual((C.key(r["name"]), r["gmp"], r["price"], r["listed"]), ("krishnabuildspace", gmp, 136, False), sid)

    def test_missing_is_not_zero(self):
        self.assertEqual([r["name"] for r in C.parse(PAGES["theipolist"])], ["Krishna Buildspace"])   # "No GMP" gives no row
        for blank in ("", "—", "--", "No GMP", "Not available", "Paused", "+12.4%"):
            self.assertIsNone(C.rupees(blank), blank)
        self.assertEqual([C.rupees(x) for x in ("₹0", "+₹1,250.5 (12%)", "−₹4", "₹-4", "7", "Rs. 12")], [0, 1250.5, -4, -4, 7, 12])

    def test_past_tables(self):
        self.assertEqual(len(C.parse(PAGES["ipowiz"])), 1)   # "GMP said" is a percentage, not a figure to show
        last = C.parse(PAGES["ipoindiahub"])[1]
        self.assertEqual((last["name"], last["gmp"], last["listed"], last["sme"]), ("Sobo Films Holdings", 1, True, True))

    def test_misread_rows_are_dropped(self):
        bad = table("IPO|GMP|Price|Est. listing", "<td>Alpha Works</td><td>₹20</td><td>₹100</td><td>₹300</td>", "<td>Beta Works</td><td>₹900</td><td>₹100</td><td>–</td>")
        self.assertEqual(C.parse(bad), [])


class OneFigure(unittest.TestCase):
    def setUp(self):
        self.keep = C.known_ipos
        C.known_ipos = lambda today: [
            {"name": "Krishna Buildspace", "key": "krishnabuildspace", "board": "Mainboard", "price": 136, "open": "2026-12-22", "close": "2026-12-24", "listing": "2026-12-30"},
            {"name": "Ujin Pharma", "key": "ujinpharma", "board": "Mainboard", "price": 116, "open": "2026-12-17", "close": "2026-12-21", "listing": "2026-12-24"}]

    def tearDown(self):
        C.known_ipos = self.keep

    def test_median_range_and_dated_rows(self):
        e = C.update({}, {k: C.parse(v) for k, v in PAGES.items()}, T0)["ipos"][0]
        self.assertEqual((e["name"], e["gmp"], e["low"], e["high"], e["n"]), ("Krishna Buildspace", 3.5, 2, 10, 6))
        self.assertNotIn("ipomarket", e["used"])   # its row is dated 22 Dec
        self.assertEqual(e["pct"], 2.57)

    def test_placeholder_zeros(self):
        w = {"a": 1, "b": 1, "c": 1, "d": 1}
        settle = lambda **g: C.settle({k: {"gmp": v, "at": None} for k, v in g.items()}, w, T0)[0]
        self.assertEqual(settle(a=12, b=0, c=0, d=17), 12)
        self.assertEqual(settle(a=0, b=0, c=0, d=5), 0)
        self.assertEqual(settle(a=0, b=0), 0)

    def test_blank_columns_and_unknown_issues(self):
        C.known_ipos = lambda today: [{"name": f"Firm {x}", "key": f"firm{x}", "price": 100, "open": None, "close": None, "listing": None} for x in "abcde"]
        blank = [row(f"Firm {x}", 0) for x in "abcde"]
        d = C.update({}, {"ipopremium": blank, "alphave": [row("Firm a", 8), row("Rumoured Issue", 450)]}, T0)
        self.assertEqual([(e["name"], e["gmp"], e["n"]) for e in d["ipos"]], [("Firm a", 8, 1)])
        self.assertEqual([s["note"] for s in d["sources"] if s["id"] == "ipopremium"], ["every figure is 0, read as blank"])

    def test_history_grows_only_on_a_change_and_a_failed_tracker_changes_nothing(self):
        d = {}
        for h, page in enumerate(([row("Krishna Buildspace", 5, 136)], [row("Krishna Buildspace", 5, 136)], "HTTP 500", [row("Krishna Buildspace", 7, 136)])):
            d = C.update(d, {"theipolist": page}, T0 + dt.timedelta(hours=h))
        e = d["ipos"][0]
        self.assertEqual([x["g"] for x in e["hist"]], [5, 7])
        self.assertEqual((e["gmp"], e["hist"][-1]["t"], d["sources"][0]["movedAt"]), (7, "2026-12-24 13:00", "2026-12-24T13:00:00Z"))

    def test_a_frozen_tracker_loses_its_vote(self):
        ids, d = [s[0] for s in C.SOURCES[:4]], {}
        for day in range(6):   # three trackers move daily, the fourth copies day one for ever
            pages = {i: [row("Krishna Buildspace", 10 + day if i != ids[0] else 40, 136)] for i in ids}
            d = C.update(d, pages, T0 + dt.timedelta(days=day))
        self.assertFalse(d["sources"][0]["used"])
        self.assertIn("no change", d["sources"][0]["note"])
        self.assertEqual((d["ipos"][0]["gmp"], d["ipos"][0]["n"]), (15, 3))

    def test_unproven_tracker_counts_after_it_moves(self):
        d = C.update({}, {"ipogmpradar": [row("Krishna Buildspace", 40, 136)], "alphave": [row("Krishna Buildspace", 10, 136)]}, T0)
        self.assertEqual(d["ipos"][0]["used"], ["alphave"])
        d = C.update(d, {"ipogmpradar": [row("Krishna Buildspace", 12, 136)], "alphave": [row("Krishna Buildspace", 10, 136)]}, T0 + dt.timedelta(hours=1))
        self.assertEqual(sorted(d["ipos"][0]["used"]), ["alphave", "ipogmpradar"])

    def test_listing_stops_the_gmp(self):
        end = row("Ujin Pharma", 6.5, 116, listed=True)
        self.assertEqual(C.update({}, {"ipoindiahub": [end]}, T0)["ipos"], [])   # one tracker's memory is not enough
        d = C.update({}, {"ipoindiahub": [end], "theipolist": [end]}, T0)
        e = d["ipos"][0]
        self.assertEqual((e["gmp"], e["final"], e["at"]), (6.5, True, "2026-12-23T12:00:00Z"))
        d = C.update(d, {"alphave": [row("Ujin Pharma", 99, 116)]}, T0 + dt.timedelta(hours=1))
        self.assertEqual(d["ipos"][0]["gmp"], 6.5)
        before_open = dt.datetime(2026, 12, 24, 3, 0, tzinfo=dt.timezone.utc)   # 08:30 IST on listing day
        self.assertEqual(C.update({}, {"alphave": [row("Ujin Pharma", 8, 116)]}, before_open)["ipos"][0]["gmp"], 8)

    def test_names(self):
        same = lambda a, b, p=0, q=0: C.same({"key": C.key(a), "price": p}, {"key": C.key(b), "price": q})
        self.assertTrue(same("Eco Fuel Systems (India) Limited", "Ecofuel Systems Ltd"))
        self.assertTrue(same("Sagar Defence Engineering Ltd (Tentative date , lot & price)", "Sagar Defence", 98, 98))
        self.assertFalse(same("Sagar Defence Engineering", "Sagar Defence", 98, 250))
        self.assertFalse(same("Apar Advertisers", "Apar"))


if __name__ == "__main__":
    unittest.main()
