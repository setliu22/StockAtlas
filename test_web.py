import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from pipeline import classification, store
from pipeline.extract import extract
from server import Atlas, create_app


class IndustryMapping(unittest.TestCase):
    def test_specific_evidence_beats_screener_labels(self):
        classify = classification.classify
        bad = {"sector": "Miscellaneous", "industry": "Miscellaneous"}
        seed = {"sector": "Industrials", "industry": "Trading Companies & Distributors"}
        self.assertEqual(
            classify("1", seed, "", bad)[:2], ("Industrials", "Wholesale Distributors")
        )
        self.assertEqual(
            classify("2", {}, "5070", bad)[:2],
            ("Industrials", "Wholesale Distributors"),
        )
        self.assertEqual(
            classify("3", {}, "", bad)[:2], ("Uncategorized", "Unclassified")
        )
        # Same SEC code, different primary businesses. Reviews follow issuer IDs.
        for cik, expected in (("106532", "Footwear"), ("4", "Apparel & Accessories")):
            self.assertEqual(classify(cik, {}, "5130", bad)[1], expected)
        with self.assertRaises(ValueError):
            classify("5", dict(seed, sector="Utilities"), "", bad)

    def test_snapshot_matches_the_taxonomy(self):
        companies = store.market_snapshot()["companies"]
        for c in companies:
            with self.subTest(ticker=c["ticker"]):
                self.assertEqual(
                    c["sector"],
                    classification.SECTORS.get(c["industry"], "Uncategorized"),
                )
                if c["sicCode"] not in ("", "0"):
                    self.assertIn(c["sicCode"], classification.BY_SIC)
                if c["industry"] != "Unclassified":
                    self.assertIn(c["industry"], classification.SECTORS)
                if c["cik"] in classification.REVIEWED:
                    self.assertEqual(
                        (c["industry"], c["classificationUrl"]),
                        classification.REVIEWED[c["cik"]],
                    )
        for r in store.records().values():
            if r["subindustry"]:
                self.assertIn(r["subindustry"], classification.BY_SUBINDUSTRY)


class GraphSync(unittest.TestCase):
    def setUp(self):
        self.db = store.connect(":memory:")
        self.addCleanup(self.db.close)
        self.rows = {
            "123": dict(
                cik="123",
                ticker="TEST",
                name="Test",
                sector="Tech",
                industry="Chips",
                aliases=[],
                location="",
                filings=[
                    dict(
                        url="https://www.sec.gov/Archives/edgar/data/123/123/test.htm",
                        date="2025-01-14",
                        mentions=[
                            dict(
                                label="Cloud computing",
                                quote="We provide cloud computing.",
                                hits=1,
                            )
                        ],
                    )
                ],
            )
        }

    def test_safe_replay_and_corrections(self):
        self.assertEqual(store.sync(self.db, self.rows), 1)
        self.assertEqual(store.sync(self.db, self.rows), 0)
        self.rows["123"]["filings"][0]["mentions"][0]["quote"] = (
            "Our products include enterprise platforms."
        )
        self.assertEqual(store.sync(self.db, self.rows), 1)
        self.assertEqual(
            self.db.execute("SELECT count(*) FROM evidence").fetchone()[0], 1
        )
        self.assertFalse(
            self.db.execute(
                "SELECT * FROM search WHERE search MATCH 'provide'"
            ).fetchone()
        )
        self.assertTrue(
            self.db.execute(
                "SELECT * FROM search WHERE search MATCH 'platform'"
            ).fetchone()
        )
        self.assertFalse(self.db.execute("PRAGMA foreign_key_check").fetchall())

    def test_identity_mismatch_rolls_back(self):
        store.sync(self.db, self.rows)
        f = self.rows["123"]["filings"][0]
        f["url"] = f["url"].replace("/123/123", "/456/123")
        with self.assertRaises(ValueError):
            store.sync(self.db, self.rows)
        self.assertEqual(self.db.execute("SELECT count(*) FROM edges").fetchone()[0], 1)

    def test_mentions_have_literal_evidence(self):
        text = "We offer liquid cooling and heat transfer for data centers. " * 6
        mentions = extract(text)
        self.assertEqual(
            {m["label"] for m in mentions}, {"Liquid cooling", "Data centers"}
        )
        for m in mentions:
            self.assertIn(m["quote"], text)
            self.assertEqual(m["hits"], 6)
        self.assertFalse(extract("Air travel to the European market."))


class WebAPI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.client = create_app(Path(tmp.name) / "db").test_client()

    def test_coverage(self):
        catalog = self.client.get("/api/catalog").get_json()
        self.assertGreaterEqual(len(catalog["companies"]), 4800)
        self.assertGreater(catalog["evidence"], 7700)
        self.assertEqual(catalog["reviewed"], 40)
        self.assertEqual(
            len({c["cik"] for c in catalog["companies"]}), len(catalog["companies"])
        )

    def test_sector_consistency_and_actual_peers(self):
        graph = {
            c["ticker"]: c
            for c in self.client.get("/api/network").get_json()["companies"]
        }
        for ticker, sector, industry in (
            ("FERG", "Industrials", "Wholesale Distributors"),
            ("WEYS", "Consumer Discretionary", "Footwear"),
            ("CIEN", "Technology", "Communications Equipment"),
            ("WM", "Industrials", "Environmental Services"),
            ("KMI", "Energy", "Oil & Gas Storage & Transportation"),
            ("MGEE", "Utilities", "Multi-Utilities"),
            ("AWK", "Utilities", "Water Utilities"),
            ("MDU", "Utilities", "Gas Utilities"),
        ):
            detail = self.client.get("/api/company/" + ticker).get_json()["company"]
            for c in (detail, graph[ticker]):
                self.assertEqual((c["sector"], c["industry"]), (sector, industry))
                self.assertTrue(c["classificationSource"])
        for ticker, peer in (("WEYS", "CROX"), ("FERG", "WSO")):
            peers = {
                r["ticker"]: r
                for r in self.client.get("/api/peers/" + ticker).get_json()
            }
            self.assertIn("industry", peers[peer]["fields"])
            self.assertFalse({"CDTG", "DXST"}.intersection(peers))

    def test_all_graph_classifications_use_catalog_taxonomy(self):
        graph = self.client.get("/api/network").get_json()["companies"]
        catalog = self.client.get("/api/catalog").get_json()["companies"]
        self.assertEqual(len(graph), len({r["cik"] for r in graph}))
        self.assertEqual(len(graph), len({r["ticker"] for r in graph}))
        fields = ("sector", "industry", "classificationSource", "classificationUrl")
        expected = {r["cik"]: tuple(r.get(k) for k in fields) for r in catalog}
        actual = {r["cik"]: tuple(r.get(k) for k in fields) for r in graph}
        self.assertEqual(actual, expected)
        for r in graph:
            self.assertEqual(
                classification.SECTORS.get(r["industry"]),
                r["sector"],
                r["ticker"],
            )
            source = r["classificationSource"]
            if source.startswith("SEC SIC "):
                self.assertEqual(classification.BY_SIC[source.split()[-1]], r["industry"])
            elif source == "SEC filing review":
                self.assertEqual(
                    classification.REVIEWED[r["cik"]],
                    (r["industry"], r["classificationUrl"]),
                )

    def test_audited_groups_have_actual_peers(self):
        graph = {
            r["ticker"]: r["industry"]
            for r in self.client.get("/api/network").get_json()["companies"]
        }
        for industry, tickers in (
            ("Commercial Furniture & Fixtures", ("MLKN", "HNI", "VIRC")),
            ("Wholesale Distributors", ("POOL", "CENT", "HYFM", "FERG")),
            ("Nuclear Energy Development", ("IMSR", "NKLR", "NWCL", "SMR", "XE", "OKLO")),
            ("Media & Publishing", ("ZD", "TTGT", "EDUC")),
        ):
            self.assertEqual({graph[t] for t in tickers}, {industry})

    def test_packaged_directory_contains_verified_listings(self):
        catalog = self.client.get("/api/catalog").get_json()
        companies = {c["ticker"]: c for c in catalog["companies"]}
        for ticker in ("ASML", "ARM", "TSM"):
            self.assertIn(ticker, companies)
            self.assertIsNone(companies[ticker]["cap"])

    def test_anf_has_sec_filing_excerpts(self):
        record = self.client.get("/api/company/ANF").get_json()
        self.assertIn("Retail stores", record["company"]["topics"])
        self.assertTrue(
            all("/data/1018840/" in item["url"] for item in record["evidence"])
        )

    def test_company_identity_and_phrases(self):
        for q, t in [("Apple", "AAPL"), ("GOOG", "GOOGL"), ("NVDA", "NVDA")]:
            results = self.client.get("/api/search", query_string={"q": q}).get_json()
            self.assertEqual(results[0]["ticker"], t)
            exact = self.client.get("/api/search", query_string={"q": q, "mode": "auto"})
            self.assertEqual([result["ticker"] for result in exact.get_json()], [t])
        results = self.client.get("/api/search?q=liquid+cooling").get_json()
        self.assertIn("MOD", [r["ticker"] for r in results[:4]])
        self.assertEqual(
            self.client.get("/api/search?q=AI").get_json()[1]["match"]["topic"],
            "Artificial intelligence",
        )
        self.assertEqual(
            self.client.get("/api/search?q=zxqwvnotarealcompany&mode=auto").get_json(), []
        )

    def test_semantic(self):
        if not self.client.get("/api/catalog").get_json()["semantic"]:
            self.skipTest("Bundled encoder or embeddings not present")
        for mode in ("meaning", "hybrid", "auto"):
            results = self.client.get(
                "/api/search?q=liquid+cooling&mode=" + mode
            ).get_json()
            self.assertTrue(results)
            self.assertTrue(
                all(r["ticker"] == r["match"]["ticker"] for r in results if r["match"])
            )
        description = self.client.get(
            "/api/search?q=equipment+that+keeps+servers+cold&mode=auto"
        ).get_json()
        self.assertTrue(
            {"VRT", "MOD"}.intersection(hit["ticker"] for hit in description[:5])
        )
        self.assertEqual(self.client.get("/api/map").status_code, 404)

    def test_auto_search_falls_back_when_encoder_fails(self):
        atlas = Mock(live=True, identities={}, edges={})
        atlas.keyword.return_value = {"MOD": None}
        atlas.dense.side_effect = RuntimeError("Encoder stopped")
        self.assertEqual(
            Atlas.search(atlas, "liquid cooling", "auto"),
            [{"ticker": "MOD", "match": None, "kind": "keyword"}],
        )
        atlas.dense.assert_called_once_with("liquid cooling")

    def test_peer_scoring(self):
        for ticker in ("NVDA", "LMT", "XEL", "AAME", "AI"):
            rows = self.client.get("/api/peers/" + ticker).get_json()
            self.assertTrue(rows)
            symbols = {r["ticker"] for r in rows}
            self.assertNotIn(ticker, symbols)
            self.assertEqual(len(rows), len(symbols))
            scores = [r["score"] for r in rows]
            self.assertEqual(scores, sorted(scores, reverse=True))
            for r in rows:
                self.assertEqual(
                    r["score"], r["classification"] + r["topics"] + r["text"]
                )
                self.assertTrue(0 < r["score"] <= 100)
                if not r["fields"]:
                    self.assertGreaterEqual(len(r["shared"]), 2)
                if not r["evidence"]:
                    self.assertEqual(r["score"], r["classification"])

        self.assertEqual(self.client.get("/api/peers/no-company").status_code, 404)

    def test_peer_examples(self):
        for t, anchors in [
            ("LMT", {"NOC", "GD", "LHX"}),
            ("XEL", {"CMS", "AEE"}),
            ("NVDA", {"AMD", "INTC"}),
            ("AAME", {"GL", "MET"}),
        ]:
            rows = self.client.get("/api/peers/" + t).get_json()
            self.assertTrue(anchors.issubset({r["ticker"] for r in rows[:6]}))
        self.assertNotIn(
            "Health coverage",
            self.client.get("/api/company/XEL").get_json()["company"]["topics"],
        )
        self.assertEqual(
            self.client.get("/api/search?q=AI").get_json()[0]["ticker"], "AI"
        )

    def test_path_witnesses(self):
        edges = self.client.get("/api/path?from=NVDA&to=VRT&reviewed=1").get_json()[
            "edges"
        ]
        self.assertEqual(edges[0]["ticker"], "NVDA")
        self.assertEqual(edges[-1]["ticker"], "VRT")
        self.assertGreaterEqual(len(edges), 4)
        for i, e in enumerate(edges):
            self.assertNotEqual(e["role"], "mentions")
            self.assertTrue(e["quote"])
            self.assertEqual(e["topic"], edges[i ^ 1]["topic"])
            if i > 0 and i % 2 == 0:
                self.assertEqual(e["ticker"], edges[i - 1]["ticker"])
        self.assertEqual(
            self.client.get("/api/path?from=HUBB&to=VRT&reviewed=1").get_json()[
                "edges"
            ],
            [],
        )

    def test_indirect_results_exclude_direct(self):
        direct = {
            x["ticker"]
            for x in self.client.get("/api/search?q=liquid+cooling").get_json()
        }
        rows = self.client.get("/api/discover?q=liquid+cooling").get_json()
        self.assertTrue(rows)
        for r in rows:
            self.assertNotIn(r["ticker"], direct)
            self.assertIn(r["via"], direct)
            self.assertEqual([e["ticker"] for e in r["edges"]], [r["via"], r["ticker"]])
            self.assertTrue(all(e["topic"] == r["topic"] for e in r["edges"]))

    def test_removed_relationship_endpoint(self):
        self.assertEqual(self.client.get("/api/relationships?q=NVDA").status_code, 404)
        self.assertEqual(self.client.get("/healthz").status_code, 200)

    def test_bounds_and_private_paths(self):
        for path in [
            "/api/path?from=NVDA&to=NVDA",
            "/api/search?q=",
            "/api/search?q=x&mode=unknown",
            "/api/search?q=" + "x" * 301,
        ]:
            self.assertEqual(self.client.get(path).status_code, 400)
        for path in [
            "/api/company/no-such-ticker",
            "/instance/atlas.db",
            "/assets/../server.py",
        ]:
            self.assertEqual(self.client.get(path).status_code, 404)

    def test_full_network(self):
        data = self.client.get("/api/network").get_json()
        rows = data["companies"]
        self.assertEqual(len(rows), len({r["cik"] for r in rows}))
        self.assertTrue(len(rows) > 4500)
        catalog = self.client.get("/api/catalog").get_json()["companies"]
        self.assertEqual(
            {c["explorer"]: c["topics"] for c in rows},
            {c["ticker"]: c["topics"] for c in catalog},
        )
        self.assertEqual(data["ceiling"], 300000000)
        micro = [c for c in rows if (c["cap"] or 0) < data["ceiling"]]
        self.assertGreater(len(micro), 1750)
        self.assertGreater(sum(bool(c["topics"]) for c in micro), 1200)
        for t in ["XEL", "AAME"]:
            c = next(c for c in rows if c["ticker"] == t)
            edges = self.client.get("/api/network/" + c["cik"]).get_json()
            self.assertTrue(edges)
            self.assertEqual(set(c["topics"]), {e["topic"] for e in edges})
            self.assertTrue(
                all("/data/" + c["cik"] + "/" in e["url"] and e["quote"] for e in edges)
            )
        self.assertEqual(self.client.get("/api/network/unknown").status_code, 404)
