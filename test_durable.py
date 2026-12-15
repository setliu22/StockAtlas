import gzip
import json
import os
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import Mock, patch

import edgar
from pipeline import annual, durable, listings, scheduled, store


class Discovery(unittest.TestCase):
    def test_reconcile_delistings_aliases_and_ticker_changes(self):
        companies = {
            "1": dict(ticker="DEAD", aliases=[]),
            "2": dict(ticker="LIVE", aliases=["GONE"]),
            "3": dict(ticker="OLD", aliases=[]),
            "4": dict(ticker="WAIT", aliases=[]),
            "5": dict(ticker="REUSE", aliases=[]),
        }
        directory = {
            "fields": ["cik", "ticker", "name", "exchange"],
            "data": [
                [1, "DEAD", "Former listing", "OTC"],
                [2, "LIVE", "Listed", "Nasdaq"],
                [3, "NEW", "Renamed", "Nasdaq"],
                [6, "REUSE", "Unrelated issuer", "Nasdaq"],
            ],
        }
        equities = dict.fromkeys(["LIVE", "NEW", "WAIT", "REUSE"], "NASDAQ")
        changes = listings.listing_changes(companies, directory, equities, equities)
        listings.apply_listing_changes(companies, changes)
        self.assertEqual(set(companies), {"2", "3", "4"})
        self.assertEqual(companies["2"]["aliases"], [])
        self.assertEqual(companies["3"]["ticker"], "NEW")
        self.assertEqual(companies["4"]["ticker"], "WAIT")

    def test_delisted_company_is_removed_from_existing_index(self):
        from server import create_app

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "test.db"
            first = create_app(path).test_client()
            company = first.get("/api/company/ANF").get_json()["company"]
            with patch.object(listings, "LISTING_CHANGES", Path(tmp) / "changes.json"):
                listings.LISTING_CHANGES.write_text(json.dumps({company["cik"]: None}))
                client = create_app(path).test_client()
                self.assertEqual(client.get("/api/company/ANF").status_code, 404)
                self.assertEqual(client.get("/api/network/" + company["cik"]).status_code, 404)
                for endpoint in ("catalog", "network"):
                    rows = client.get("/api/" + endpoint).get_json()["companies"]
                    self.assertNotIn("ANF", {r["ticker"] for r in rows})
                hits = client.get("/api/search?mode=auto&q=ANF").get_json()
                self.assertNotIn("ANF", {r["ticker"] for r in hits})

    def test_equity_screen_and_issuer_verification(self):
        symbols = listings.equity_symbols(
            "nasdaqlisted",
            """Symbol|Security Name|Test Issue|ETF
NEW|Newco Common Stock|N|N
NEWB|Newco Class B|N|N
ETFX|Index|N|Y
DEBT|Notes due 2035|N|N
FAKE|Test|Y|N
WAR|Example Warrants|N|N
USED|Former issuer|N|N""",
        )
        self.assertEqual(set(symbols), {"NEW", "NEWB", "USED"})
        known = {"1": {"ticker": "OLD", "aliases": ["USED"]}}
        directory = {
            "fields": ["cik", "ticker", "name", "exchange"],
            "data": [
                [1, "OLD", "Old", "Nasdaq"],
                [2, "USED", "Alias", "Nasdaq"],
                [3, "NEW", "Newco", "Nasdaq"],
                [3, "NEWB", "Newco", "Nasdaq"],
                [4, "WAR", "Example", "Nasdaq"],
                [5, "FAKE", "Test", "OTC"],
                [6, "NEW", "Wrong exchange", "NYSE"],
            ],
        }
        groups = listings.candidates(directory, known, symbols)
        self.assertEqual(groups, {"3": {"NEW": "Nasdaq", "NEWB": "Nasdaq"}})
        sub = dict(
            name="Newco",
            cik="0000000003",
            tickers=["NEW", "NEWB"],
            exchanges=["Nasdaq"] * 2,
            entityType="other",
            sic="4941",
            sicDescription="Water Supply",
            filings={"recent": {"form": ["20-F"]}},
        )
        row = listings.verify("3", groups["3"], sub)
        self.assertEqual(row["ticker"], "NEW")
        for change in (
            {"sic": "6770"},
            {"entityType": "investment"},
            {"name": "New Acquisition II"},
            {"tickers": ["OTHER"], "exchanges": ["NYSE"]},
        ):
            self.assertIsNone(listings.verify("3", groups["3"], dict(sub, **change)))
        with self.assertRaises(ValueError):
            listings.verify("3", groups["3"], dict(sub, cik="1"))
        listings.merge(
            known, [row, row, dict(row, cik="7"), dict(row, ticker="REUSED")]
        )
        self.assertEqual(set(known), {"1", "3"})
        self.assertEqual(known["3"]["sector"], "Utilities")
        self.assertIsNone(known["3"]["cap"])

    def test_live_directory_updates_search_graph_and_peers(self):
        from server import create_app

        row = dict(
            cik="9999999999",
            ticker="TSTZZ",
            name="Fresh Water Inc",
            exchange="NYSE",
            sicCode="4941",
            sic="Water Supply",
            seq=10,
            added="2026-12-13",
        )

        def pull_report(path, _url):
            report = dict(
                cik=row["cik"],
                url="https://www.sec.gov/Archives/edgar/data/9999999999/999999999926000001/test.htm",
                date="2026-12-13",
                passages=["We build water infrastructure."],
                mentions=[
                    dict(
                        label="Water infrastructure",
                        quote="We build water infrastructure.",
                        hits=2,
                    )
                ],
            )
            with store.connect(path) as db:
                db.execute(
                    "INSERT OR IGNORE INTO live_filing VALUES(1,?)",
                    (json.dumps(report),),
                )
            return 1

        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(os.environ, ATLAS_READER_URL="test"),
            patch("pipeline.durable.listings", return_value=[row]) as fetch,
            patch("pipeline.durable.pull", side_effect=pull_report),
        ):
            path = Path(tmp) / "atlas.db"
            app = create_app(path)
            app.extensions["directory_sync"].check()
            client = app.test_client()
            data = client.get("/api/network").get_json()
            self.assertEqual(data["addedCompanies"], len(listings.packaged()) + 1)
            self.assertIn("TSTZZ", [c["ticker"] for c in data["companies"]])
            evidence = client.get("/api/network/9999999999").get_json()
            self.assertEqual([r["topic"] for r in evidence], ["Water infrastructure"])
            self.assertEqual(
                client.get("/api/search?q=TSTZZ").get_json()[0]["ticker"], "TSTZZ"
            )
            self.assertIn(
                "AWK", [r["ticker"] for r in client.get("/api/peers/TSTZZ").get_json()]
            )
            fetch.assert_called_once_with("test", 0)
            fetch.side_effect = RuntimeError("offline")
            restarted = create_app(path)
            self.assertEqual(restarted.extensions["directory_sync"].check(), "cached")
            self.assertEqual(
                restarted.test_client().get("/api/company/TSTZZ").status_code, 200
            )
            fetch.assert_called_with("test", 10)

    def test_rotation_overlap_and_quarter_boundary(self):
        companies = {str(i): {} for i in range(1, 99)}
        day = date(2026, 1, 1)
        client = Mock()
        client.get.return_value = b"1|Acme|10-K|2025-12-31|a.txt\n2|Beta|10-Q|2025-12-31|b.txt\n999|Other|10-K|2025-12-31|c.txt"
        result = scheduled.candidates(companies, client, day)
        self.assertEqual(result.count("1"), 1)
        self.assertNotIn("2", result)
        self.assertNotIn("999", result)
        self.assertIn(
            "2025/QTR4/master.20251231.idx", client.get.call_args_list[0].args[0]
        )
        client.get.side_effect = edgar.EdgarError("SEC returned HTTP 403")
        weekly = [
            cik
            for i in range(7)
            for cik in scheduled.candidates(companies, client, day + timedelta(days=i))
        ]
        self.assertCountEqual(weekly, companies.keys())

    @patch("pipeline.durable.pull")
    def test_replica_uses_cached_index_after_failure(self, pull):
        replica = durable.Replica("unused", "unused")
        pull.side_effect = [RuntimeError("unavailable"), 1]
        self.assertEqual(replica.check(), "cached")
        self.assertEqual(replica.check(), "cached")
        self.assertEqual(pull.call_count, 1)
        replica.next_check = 0
        self.assertEqual(replica.check(), "synced")
        self.assertEqual(replica.check(), "synced")
        self.assertEqual(pull.call_count, 2)
        self.assertEqual(durable.Replica("unused", None).check(), "packaged")


@unittest.skipUnless(os.environ.get("ATLAS_TEST_POSTGRES"), "Needs isolated Postgres")
class DurableStorage(unittest.TestCase):
    def test_replay_and_rebuild(self):
        url = os.environ["ATLAS_TEST_POSTGRES"]
        with durable.connect(url) as pg:
            self.assertEqual(
                pg.execute("SELECT current_database()").fetchone()[0], "stockatlas_test"
            )
            self.assertIsNone(
                pg.execute("SELECT to_regnamespace('stockatlas')").fetchone()[0]
            )
            pg.execute("CREATE ROLE atlas_reader")
            pg.execute("CREATE ROLE atlas_ingest")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "atlas.db"
            snapshot = Path(tmp) / "seed.gz"
            def filing(year):
                accession = f"0000000001{year % 100}000001"
                return annual.record(dict(
                    cik="1", date=f"{year}-03-01",
                    url=f"https://www.sec.gov/Archives/edgar/data/1/{accession}/a.htm",
                    text="We operate data centers that host graphics processors for customers.",
                ))

            original = filing(2025)
            with gzip.open(snapshot, "wt") as out:
                out.write(json.dumps(original) + "\n")
            self.assertEqual(durable.seed(url, snapshot), 1)
            self.assertEqual(durable.seed(url, snapshot), 0)
            listing = dict(
                cik="2",
                ticker="NEW",
                name="Newco",
                exchange="NYSE",
                sicCode="4941",
                sic="Water Supply",
            )
            self.assertEqual(durable.add_listings(url, [listing]), 1)
            self.assertEqual(
                durable.add_listings(url, [listing, dict(listing, cik="3")]), 0
            )
            saved = durable.listings(url)
            self.assertEqual(len(saved), 1)
            self.assertEqual(saved[0]["ticker"], "NEW")
            self.assertEqual(durable.listings(url, saved[0]["seq"]), [])
            row = filing(2026)
            self.assertEqual(durable.append(url, [row]), 1)
            self.assertEqual(durable.append(url, [row]), 0)
            for iteration in range(2):
                with store.connect(path) as db:
                    self.assertEqual(durable.pull(path, url), 1)
                    self.assertEqual(durable.pull(path, url), 0)
                    cached = db.execute("SELECT payload FROM live_filing").fetchall()
                    self.assertEqual(len(cached), 1)
                    payload = json.loads(cached[0][0])
                    self.assertEqual(payload["links"], [])
                    self.assertEqual(payload["mentions"], row["mentions"])
                    self.assertEqual(payload["url"], row["url"])
                db.close()
                path.unlink()
