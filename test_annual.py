import unittest
from unittest.mock import Mock

from pipeline import annual


class AnnualExhibits(unittest.TestCase):
    base = "https://www.sec.gov/Archives/edgar/data/1/000000000126000001/"
    meta = dict(
        url=base + "cover.htm",
        form="40-F",
        accession="0000000001-26-000001",
        date="2026-04-01",
    )
    business = (
        b"<h1>Item 1. Business</h1><p>"
        + b"We operate data centers that host graphics processors for customers. " * 30
        + b"</p>"
    )

    def test_40f_reads_exhibit_and_cites_exact_document(self):
        exhibit = self.base + "business.htm"
        cover = b"""<p>Cover</p>
        <a href="https://example.com/ex.htm">Annual Information Form</a>
        <a href="../000000000125000001/ex.htm">Annual Information Form</a>
        <a href="/ix?doc=/Archives/edgar/data/1/000000000126000001/business.htm">Annual Information Form</a>"""
        client = Mock()
        client.get.side_effect = {
            self.meta["url"]: cover,
            exhibit: self.business,
        }.__getitem__
        report = annual.record(annual.read(client, "1", self.meta))
        self.assertEqual(report["url"], exhibit)
        self.assertTrue(report["mentions"])
        self.assertEqual(client.get.call_count, 2)

    def test_40f_uses_filing_index_when_cover_has_no_exhibit_links(self):
        exhibit = self.base + "exhibit.htm"
        index = self.base + self.meta["accession"] + "-index.htm"
        client = Mock()
        client.get.side_effect = {
            self.meta["url"]: b"<p>Short cover page</p>",
            index: b'<table summary="Document Format Files"><tr><td>1</td><td>Annual Information Form</td><td><a href="exhibit.htm">exhibit.htm</a></td><td>EX-1</td></tr></table>',
            exhibit: self.business,
        }.__getitem__
        self.assertEqual(annual.read(client, "1", self.meta)["url"], exhibit)

    def test_40f_checks_heading_of_unlabeled_exhibit(self):
        exhibit = self.base + "ex991.htm"
        index = self.base + self.meta["accession"] + "-index.htm"
        client = Mock()
        client.get.side_effect = {
            self.meta["url"]: b"<p>Short cover page</p>",
            index: b'<table summary="Document Format Files"><tr><td>3</td><td>EX-99.1</td><td><a href="ex991.htm">ex991.htm</a></td><td>EX-99.1</td></tr></table>',
            exhibit: b"<h1>Annual Information Form</h1>" + self.business,
        }.__getitem__
        self.assertEqual(annual.read(client, "1", self.meta)["url"], exhibit)
