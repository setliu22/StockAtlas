import json
import os
import tempfile
import unittest
from urllib.error import HTTPError

import edgar


CONTACT = "research@example.org"
CIK = "0000320193"
SUBMISSIONS = {
    "cik": 320193,
    "name": "Example Corporation",
    "tickers": ["EXM"],
    "filings": {
        "recent": {
            "form": ["8-K", "10-K", "10-K/A", "10-K"],
            "filingDate": ["2026-03-01", "2025-10-31", "2025-11-05", "2024-11-01"],
            "accessionNumber": [
                "0000320193-26-000001", "0000320193-25-000079",
                "0000320193-25-000080", "0000320193-24-000070",
            ],
            "primaryDocument": [
                "current.htm", "example-20251031.htm", "amendment.htm", "older.htm",
            ],
        }
    },
}


class FakeResponse(object):
    def __init__(self, body, status=200):
        self.body = body
        self.status = status
        self.closed = False

    def read(self):
        return self.body

    def getcode(self):
        return self.status

    def close(self):
        self.closed = True


class FakeClock(object):
    def __init__(self):
        self.value = 0.0
        self.sleeps = []

    def now(self):
        return self.value

    def sleep(self, duration):
        self.sleeps.append(duration)
        self.value += duration


class FilingSelectionTests(unittest.TestCase):
    def test_normalizes_cik_and_builds_archive_url(self):
        filing = edgar.select_latest_10k(SUBMISSIONS, CIK)
        self.assertEqual(filing["date"], "2025-10-31")
        self.assertEqual(filing["accession"], "0000320193-25-000079")
        self.assertEqual(
            filing["url"],
            "https://www.sec.gov/Archives/edgar/data/320193/000032019325000079/example-20251031.htm",
        )
        self.assertEqual(edgar.normalize_cik("320193"), CIK)

    def test_legacy_blank_filename_does_not_block_latest_10k(self):
        history = json.loads(json.dumps(SUBMISSIONS))
        documents = history["filings"]["recent"]["primaryDocument"]
        documents[-1] = ""
        self.assertEqual(edgar.select_latest_10k(history, CIK)["primaryDocument"], documents[1])
        documents[1] = ""
        with self.assertRaisesRegex(edgar.EdgarError, "unsafe primary document"):
            edgar.select_latest_10k(history, CIK)

    def test_rejects_invalid_or_mismatched_cik(self):
        with self.assertRaisesRegex(edgar.EdgarError, "explicit positive integer"):
            edgar.normalize_cik("AAPL")
        with self.assertRaisesRegex(edgar.EdgarError, "does not match"):
            edgar.select_latest_10k(SUBMISSIONS, "789019")

    def test_rejects_unsafe_document_path_and_missing_10k(self):
        unsafe = json.loads(json.dumps(SUBMISSIONS))
        unsafe["filings"]["recent"]["primaryDocument"][1] = "../outside.htm"
        with self.assertRaisesRegex(edgar.EdgarError, "unsafe primary document"):
            edgar.select_latest_10k(unsafe, CIK)

        no_10k = json.loads(json.dumps(SUBMISSIONS))
        no_10k["filings"]["recent"]["form"] = ["8-K", "8-K", "10-K/A", "8-K"]
        with self.assertRaisesRegex(edgar.EdgarError, "No unamended 10-K"):
            edgar.select_latest_10k(no_10k, CIK)


class SecClientTests(unittest.TestCase):
    def test_user_agent_includes_contact_and_transient_failure_retries(self):
        clock = FakeClock()
        requests = []

        def opener(request, timeout):
            requests.append((request, timeout))
            if len(requests) == 1:
                raise HTTPError(request.full_url, 503, "busy", {"Retry-After": "0.5"}, None)
            return FakeResponse(b"ok")

        client = edgar.SecClient(
            CONTACT, opener=opener, delay=0.1, retries=2,
            clock_fn=clock.now, sleep_fn=clock.sleep,
        )
        self.assertEqual(client.get("https://data.sec.gov/test"), b"ok")
        self.assertEqual(len(requests), 2)
        self.assertIn(CONTACT, requests[0][0].get_header("User-agent"))
        self.assertGreaterEqual(clock.value, 0.5)

    def test_rejects_missing_contact_before_request(self):
        called = []
        with self.assertRaisesRegex(edgar.EdgarError, "contact email"):
            edgar.SecClient("", opener=lambda *args, **kwargs: called.append(True))
        self.assertEqual(called, [])


class DownloaderTests(unittest.TestCase):
    def test_downloads_metadata_then_reuses_cache_and_checkpoint(self):
        clock = FakeClock()
        calls = []
        submissions_body = json.dumps(SUBMISSIONS).encode("utf-8")

        def opener(request, timeout):
            calls.append(request.full_url)
            if request.full_url.startswith("https://data.sec.gov/submissions/"):
                return FakeResponse(submissions_body)
            return FakeResponse(b"<html><body>Example annual report</body></html>")

        with tempfile.TemporaryDirectory() as temp_dir:
            client = edgar.SecClient(
                CONTACT, opener=opener, delay=0.1,
                clock_fn=clock.now, sleep_fn=clock.sleep,
            )
            downloader = edgar.EdgarDownloader(
                temp_dir, client, cache_hours=24, industry="Technology"
            )
            result = downloader.download_cik(CIK)
            self.assertEqual(result["status"], "downloaded")
            metadata = result["metadata"]
            html_path = os.path.join(temp_dir, metadata["html"])
            metadata_path = html_path + ".metadata.json"
            self.assertTrue(os.path.isfile(html_path))
            self.assertTrue(os.path.isfile(metadata_path))
            self.assertEqual(metadata["importerMetadata"], {
                "ticker": "EXM",
                "name": "Example Corporation",
                "industry": "Technology",
                "url": metadata["url"],
                "date": "2025-10-31",
            })
            with open(html_path, "rb") as filing_file:
                self.assertEqual(filing_file.read(), b"<html><body>Example annual report</body></html>")
            self.assertTrue(os.path.isfile(os.path.join(temp_dir, ".edgar-checkpoint.json")))

            cached = downloader.download_cik(CIK)
            self.assertEqual(cached["status"], "cached")
            self.assertTrue(cached["submissionsCached"])
            self.assertEqual(len(calls), 2)

            refreshed = downloader.download_cik(CIK, refresh=True)
            self.assertEqual(refreshed["status"], "cached")
            self.assertFalse(refreshed["submissionsCached"])
            self.assertEqual(len(calls), 3)

    def test_cache_ttl_zero_always_fetches_submissions(self):
        calls = []

        def opener(request, timeout):
            calls.append(request.full_url)
            if "submissions" in request.full_url:
                return FakeResponse(json.dumps(SUBMISSIONS).encode("utf-8"))
            return FakeResponse(b"<html>filer</html>")

        with tempfile.TemporaryDirectory() as temp_dir:
            client = edgar.SecClient(CONTACT, opener=opener, delay=0)
            downloader = edgar.EdgarDownloader(temp_dir, client, cache_hours=0)
            downloader.download_cik(CIK)
            downloader.download_cik(CIK)
        self.assertEqual(sum("submissions" in url for url in calls), 2)
        self.assertEqual(sum("Archives" in url for url in calls), 1)


if __name__ == "__main__":
    unittest.main()
