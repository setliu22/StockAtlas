import json
import os
import tempfile
import unittest
from unittest import mock

import importer


FILING_URL = "https://www.sec.gov/Archives/edgar/data/123/0000000123-26-000001/example.htm"


class HtmlExtractionTests(unittest.TestCase):
    def test_extracts_visible_text_and_skips_nonvisible_content(self):
        text = importer.html_to_text(
            "<html><head><title>Hidden title</title></head><body>"
            "<p>The company manufactures <b>precision parts</b>.</p>"
            "<script>fake company activity</script><style>hidden</style>"
            "</body></html>"
        )
        self.assertEqual(text, "The company manufactures precision parts.")

    def test_activity_quote_must_be_exact_and_contiguous(self):
        text = "The company manufactures precision parts for aircraft."
        claim = [{"label": "Aircraft parts", "role": "manufactures",
                  "quote": "manufactures precision parts"}]
        record = importer.build_record(text, {
            "ticker": "ACME", "name": "Acme Corp", "industry": "Aerospace",
            "url": FILING_URL, "date": "2026-02-18",
        }, claim)
        self.assertEqual(record["activities"], [{
            "label": "Aircraft parts",
            "role": "manufactures",
            "quote": "manufactures precision parts",
            "url": FILING_URL,
            "date": "2026-02-18",
        }])

        claim[0]["quote"] = "makes precision parts"
        with self.assertRaisesRegex(importer.ImportError, "exact contiguous passage"):
            importer.build_record(text, {
                "ticker": "ACME", "name": "Acme Corp", "industry": "Aerospace",
                "url": FILING_URL, "date": "2026-02-18",
            }, claim)

    def test_rejects_nonlowercase_role(self):
        with self.assertRaisesRegex(importer.ImportError, "lowercase verb"):
            importer.validate_activities(
                [{"label": "Parts", "role": "Manufactures", "quote": "makes parts"}],
                "The company makes parts.", FILING_URL, "2026-02-18"
            )


class MetadataTests(unittest.TestCase):
    def test_validates_metadata_and_normalizes_ticker(self):
        metadata = importer.validate_metadata(
            " acme ", "Acme Corp", "Aerospace", FILING_URL, "2026-02-18"
        )
        self.assertEqual(metadata["ticker"], "ACME")
        self.assertEqual(metadata["date"], "2026-02-18")

    def test_rejects_non_sec_url_and_non_iso_date(self):
        with self.assertRaisesRegex(importer.ImportError, "SEC filing URL"):
            importer.validate_filing_url("https://example.com/filing.htm")
        with self.assertRaisesRegex(importer.ImportError, "ISO date"):
            importer.validate_date("02/18/2026")

    def test_ollama_endpoint_must_resolve_to_loopback(self):
        self.assertEqual(
            importer._local_endpoint("http://127.0.0.1:11434/api/generate"),
            "http://127.0.0.1:11434/api/generate",
        )
        with self.assertRaisesRegex(importer.ImportError, "loopback"):
            importer._local_endpoint("http://203.0.113.1:11434/api/generate")


class MergeTests(unittest.TestCase):
    def test_appends_new_ticker_and_deduplicates_existing_activity(self):
        activity = {"label": "Parts", "role": "makes", "quote": "makes parts",
                    "url": FILING_URL, "date": "2026-02-18"}
        incoming = {"ticker": "ACME", "name": "Acme Corp", "industry": "Aerospace",
                    "activities": [activity]}
        merged = importer.merge_record([], incoming)
        self.assertEqual(merged, [incoming])
        self.assertEqual(importer.merge_record(merged, incoming)[0]["activities"], [activity])

    def test_refuses_conflicting_company_metadata(self):
        existing = [{"ticker": "ACME", "name": "Different Corp", "industry": "Aerospace",
                     "activities": []}]
        incoming = {"ticker": "ACME", "name": "Acme Corp", "industry": "Aerospace",
                    "activities": []}
        with self.assertRaisesRegex(importer.ImportError, "different company name"):
            importer.merge_record(existing, incoming)

    def test_candidate_output_is_a_data_schema_array_without_merging(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            html_path = os.path.join(temp_dir, "filing.htm")
            claims_path = os.path.join(temp_dir, "claims.json")
            output_path = os.path.join(temp_dir, "candidate.json")
            data_path = os.path.join(temp_dir, "data.json")
            with open(html_path, "w", encoding="utf-8") as filing:
                filing.write("<p>The company makes aircraft parts.</p>")
            with open(claims_path, "w", encoding="utf-8") as claims:
                json.dump([{"label": "Aircraft parts", "role": "makes",
                            "quote": "makes aircraft parts"}], claims)
            argv = [
                "--html", html_path,
                "--ticker", "ACME",
                "--name", "Acme Corp",
                "--industry", "Aerospace",
                "--url", FILING_URL,
                "--date", "2026-02-18",
                "--claims", claims_path,
                "--output", output_path,
                "--data", data_path,
            ]
            self.assertEqual(importer.main(argv), 0)
            with open(output_path, "r", encoding="utf-8") as candidate_file:
                candidate = json.load(candidate_file)
            self.assertEqual(len(candidate), 1)
            self.assertEqual(candidate[0]["ticker"], "ACME")
            self.assertFalse(os.path.exists(data_path))

    def test_cli_requires_exact_confirmation_before_merging(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            html_path = os.path.join(temp_dir, "filing.htm")
            claims_path = os.path.join(temp_dir, "claims.json")
            data_path = os.path.join(temp_dir, "data.json")
            with open(html_path, "w", encoding="utf-8") as filing:
                filing.write("<p>The company makes aircraft parts.</p>")
            with open(claims_path, "w", encoding="utf-8") as claims:
                json.dump({"activities": [{
                    "label": "Aircraft parts", "role": "makes",
                    "quote": "makes aircraft parts",
                }]}, claims)
            original = '[{"ticker":"OLD"}]\n'
            with open(data_path, "w", encoding="utf-8") as data:
                data.write(original)
            argv = [
                "--html", html_path,
                "--ticker", "ACME",
                "--name", "Acme Corp",
                "--industry", "Aerospace",
                "--url", FILING_URL,
                "--date", "2026-02-18",
                "--claims", claims_path,
                "--merge",
                "--data", data_path,
            ]

            with mock.patch("builtins.input", return_value="no"):
                self.assertEqual(importer.main(argv), 1)
            with open(data_path, "r", encoding="utf-8") as data:
                self.assertEqual(data.read(), original)

            with mock.patch("builtins.input", return_value="MERGE"):
                self.assertEqual(importer.main(argv), 0)
            with open(data_path, "r", encoding="utf-8") as data:
                imported = json.load(data)
            self.assertEqual([item["ticker"] for item in imported], ["OLD", "ACME"])


if __name__ == "__main__":
    unittest.main()
