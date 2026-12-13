import json
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock

from pipeline import relationships, store
from pipeline.counterparties import Resolver
from pipeline.refresh import refresh


def make_row(cik, name):
    return dict(cik=cik, name=name, ticker=name[:3].upper(), aliases="")


COMPANIES = {
    str(i): make_row(str(i), name)
    for i, name in enumerate(
        ("Alpha Corp", "Bravo Inc.", "Charlie LLC", "Delta Inc.", "Echo Holdings"), 1
    )
}


def filing(cik, text, year=2025):
    accession = f"{int(cik):010d}{year % 100}000001"
    return Resolver(COMPANIES).report(
        dict(
            cik=cik,
            text=text,
            date=f"{year}-03-01",
            url=f"https://www.sec.gov/Archives/edgar/data/{cik}/{accession}/a.htm",
        )
    )


class Disclosures(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name) / "test.db"
        self.db = store.connect(path)
        self.addCleanup(self.db.close)
        relationships.init(self.db)
        self.graph = relationships.Graph(
            path, {c["ticker"]: c for c in COMPANIES.values()}
        )
        self.report = filing(
            "1",
            "We build nuclear energy facilities for the local market. Our suppliers include Bravo.",
        )
        with self.db:
            for r in (
                self.report,
                filing("2", "We purchase machinery from Charlie."),
                filing(
                    "3", "Our suppliers include Delta. Our customers include Bravo."
                ),
            ):
                relationships.put(self.db, r)

    def test_evidence_and_direction(self):
        q = "companies that indirectly benefit from increasing nuclear energy demand"
        hits = self.graph.search(q, direction="upstream")["results"]
        self.assertEqual([h["ticker"] for h in hits], ["BRA", "CHA", "DEL"])
        self.assertIn("nuclear energy", hits[-1]["seed"]["quote"])
        for hit in hits:
            self.assertEqual(len(hit["path"]), len(set(hit["path"])))
            for a, b, edge in zip(hit["path"], hit["path"][1:], hit["steps"]):
                self.assertEqual((a, b), (edge["start"], edge["end"]))
                self.assertIn(edge["name"], edge["quote"])
                self.assertEqual({a, b}, {edge["ticker"], edge["other"]})
        self.assertFalse(self.graph.search("ALP", direction="downstream")["results"])
        reverse = self.graph.search("DEL", direction="downstream", minimum=2)["results"]
        self.assertEqual([h["ticker"] for h in reverse], ["BRA", "ALP"])
        self.assertEqual(len(self.graph.search("ALP", hops=1)["results"]), 1)
        self.assertFalse(self.graph.search("nuclear zucchini")["results"])

    def test_history_replay_invalidates_cache_and_rollback(self):
        self.assertTrue(self.graph.search("ALP")["results"])
        with self.db:
            self.assertFalse(relationships.put(self.db, self.report))
            relationships.put(self.db, filing("1", "No named counterparties.", 2026))
        self.assertFalse(self.graph.search("ALP")["results"])
        self.assertFalse(self.graph.search("nuclear energy")["matches"])
        self.assertTrue(self.graph.search("ALP", as_of="2025-03-01")["results"])
        self.assertFalse(self.graph.search("ALP", as_of="2025-02-28")["results"])
        broken = filing("1", "Our customers include Bravo.", 2026)
        broken["links"][0]["name"] = "Invented"
        with self.assertRaises(ValueError), self.db:
            relationships.put(self.db, broken)
        self.assertEqual(
            self.db.execute("SELECT count(*) FROM report").fetchone()[0], 4
        )
        self.assertFalse(self.db.execute("PRAGMA foreign_key_check").fetchall())
        with ThreadPoolExecutor(4) as pool:
            results = list(
                pool.map(
                    lambda _: self.graph.search("ALP", as_of="2025-04-01"), range(20)
                )
            )
        self.assertTrue(all(r == results[0] for r in results))

    def test_refresh_downloads_only_unseen_reports(self):
        client = Mock()
        meta = json.dumps(
            dict(
                cik="1",
                name="Alpha Corp",
                filings=dict(
                    recent=dict(
                        form=["10-K"],
                        filingDate=["2026-03-01"],
                        accessionNumber=["0000000001-26-000001"],
                        primaryDocument=["annual.htm"],
                    )
                ),
            )
        ).encode()
        html = (
            "<html><body><p>Item 1. Business</p><p>Our customers include Delta.</p>"
            + "<p>We operate a factory.</p>" * 90
            + "<p>Item 1A. Risk Factors</p></body></html>"
        )
        client.get.side_effect = [meta, html.encode(), meta]
        self.assertEqual(refresh(self.db, COMPANIES, ["1", "1"], client)["new"], 1)
        self.assertEqual(refresh(self.db, COMPANIES, ["1"], client)["unchanged"], 1)
        self.assertEqual(client.get.call_count, 3)
        self.assertEqual(self.graph.search("ALP")["results"][0]["ticker"], "DEL")

    def test_ambiguous_or_unsupported_names(self):
        for text in (
            "We compete with Bravo.",
            "We do not have a partnership with Bravo.",
            "We have a potential collaboration with Bravo.",
            "Our customers include Alpha.",
            "We manufacture parts. Bravo also manufactures parts.",
            "Our customers include Bravo Medical Services.",
        ):
            self.assertFalse(filing("1", text)["links"], text)
        ambiguous = Resolver({**COMPANIES, "6": make_row("6", "Bravo Corp")})
        self.assertFalse(list(ambiguous.links("1", "We work closely with Bravo.")))
