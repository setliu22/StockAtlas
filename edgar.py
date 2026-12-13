#!/usr/bin/env python3
"""Download the latest SEC 10-K for explicitly supplied CIKs."""

from __future__ import print_function

import argparse
import datetime
import email.utils
import json
import os
import re
import socket
import sys
import tempfile
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen


SUBMISSIONS_URL = "https://data.sec.gov/submissions/CIK{}.json"
ARCHIVES_URL = "https://www.sec.gov/Archives/edgar/data/{}/{}/{}"
PRODUCT_NAME = "StockAtlas SEC downloader/1.0"
DEFAULT_DELAY = 0.12
RETRYABLE_HTTP_CODES = set((408, 429, 500, 502, 503, 504))
CIK_RE = re.compile(r"^\d{1,10}$")
ACCESSION_RE = re.compile(r"^\d{10}-\d{2}-\d{6}$")
DOCUMENT_RE = re.compile(r"^[A-Za-z0-9_.-]+$")
EMAIL_RE = re.compile(r"^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$")


class EdgarError(ValueError):
    """Raised when an SEC filing cannot be safely located or downloaded."""


def normalize_cik(value):
    value = str(value).strip()
    if not CIK_RE.match(value) or int(value) == 0:
        raise EdgarError("CIK must be an explicit positive integer with at most 10 digits.")
    return value.zfill(10)


def validate_contact(value):
    value = (value or "").strip()
    if not EMAIL_RE.match(value):
        raise EdgarError("A contact email address is required for the SEC User-Agent.")
    return value


def _iso_date(value):
    if not isinstance(value, str):
        return False
    try:
        parsed = datetime.datetime.strptime(value, "%Y-%m-%d")
    except ValueError:
        return False
    return parsed.strftime("%Y-%m-%d") == value


def _filing_rows(recent):
    if not isinstance(recent, dict):
        raise EdgarError("SEC submissions JSON is missing filings.recent.")
    fields = ("form", "filingDate", "accessionNumber", "primaryDocument")
    columns = {}
    for field in fields:
        value = recent.get(field)
        if not isinstance(value, list):
            raise EdgarError("SEC submissions JSON has no filings.recent.{} array.".format(field))
        columns[field] = value
    lengths = set(len(columns[field]) for field in fields)
    if len(lengths) > 1:
        raise EdgarError("SEC submissions JSON recent filing columns have different lengths.")
    return zip(*(columns[field] for field in fields))


def select_latest_10k(submissions, requested_cik, forms=("10-K",)):
    """Return normalized metadata for the newest unamended 10-K in recent filings."""
    if not isinstance(submissions, dict):
        raise EdgarError("SEC submissions response must be a JSON object.")
    try:
        response_cik = normalize_cik(submissions.get("cik"))
    except EdgarError:
        raise EdgarError("SEC submissions JSON has no valid company CIK.")
    if response_cik != normalize_cik(requested_cik):
        raise EdgarError("SEC submissions response CIK does not match the requested CIK.")
    company_name = submissions.get("name")
    if not isinstance(company_name, str) or not company_name.strip():
        raise EdgarError("SEC submissions JSON has no company name.")

    candidates = []
    for form, filing_date, accession, primary_document in _filing_rows(
            submissions.get("filings", {}).get("recent") if isinstance(submissions.get("filings"), dict)
            else None):
        if form not in forms:
            continue
        if not _iso_date(filing_date):
            raise EdgarError("SEC returned an invalid filing date for a 10-K.")
        if not isinstance(accession, str) or not ACCESSION_RE.match(accession):
            raise EdgarError("SEC returned an invalid accession number for a 10-K.")
        candidates.append({
            "cik": response_cik,
            "name": company_name.strip(),
            "tickers": submissions.get("tickers", [])
            if isinstance(submissions.get("tickers", []), list) else [],
            "form": form,
            "date": filing_date,
            "accession": accession,
            "primaryDocument": primary_document,
        })
    if not candidates:
        raise EdgarError("No unamended 10-K was found in the SEC recent filings list.")
    candidates.sort(key=lambda row: (row["date"], row["accession"]), reverse=True)
    filing = candidates[0]
    # Some historical rows have blank filenames. Validate the selected report
    # before constructing its URL and never fall back to an older document.
    document = filing["primaryDocument"]
    if (not isinstance(document, str) or not DOCUMENT_RE.fullmatch(document)
            or document in (".", "..")):
        raise EdgarError("SEC returned an unsafe primary document name for a 10-K.")
    cik_for_path = str(int(filing["cik"]))
    accession_compact = filing["accession"].replace("-", "")
    encoded_document = quote(filing["primaryDocument"], safe="._-")
    filing["url"] = ARCHIVES_URL.format(cik_for_path, accession_compact, encoded_document)
    return filing


def _retry_after_seconds(error, fallback):
    headers = getattr(error, "headers", None)
    value = headers.get("Retry-After") if headers is not None else None
    if value:
        try:
            return max(0.0, float(value))
        except (TypeError, ValueError):
            try:
                parsed = email.utils.parsedate_tz(value)
                if parsed:
                    target = email.utils.mktime_tz(parsed)
                    return max(0.0, target - time.time())
            except (TypeError, ValueError, OverflowError):
                pass
    return fallback


class SecClient(object):
    """Small SEC HTTP client with contact identification, throttling and retries."""

    def __init__(self, contact, opener=None, delay=DEFAULT_DELAY, retries=3,
                 timeout=30, sleep_fn=None, clock_fn=None):
        self.contact = validate_contact(contact)
        self.opener = opener or urlopen
        self.delay = max(0.1, float(delay))
        self.retries = max(0, int(retries))
        self.timeout = float(timeout)
        self.sleep_fn = sleep_fn or time.sleep
        self.clock_fn = clock_fn or time.monotonic
        self.throttle_lock = threading.Lock()
        self.last_request_time = None
        self.user_agent = "{} ({})".format(PRODUCT_NAME, self.contact)

    def _throttle(self):
        now = self.clock_fn()
        if self.last_request_time is not None:
            remaining = self.delay - (now - self.last_request_time)
            if remaining > 0:
                self.sleep_fn(remaining)
                now = self.clock_fn()
        self.last_request_time = now

    def get(self, url):
        request = Request(url, headers={
            "User-Agent": self.user_agent,
            "Accept": "application/json, text/html, */*",
        })
        for attempt in range(self.retries + 1):
            with self.throttle_lock:
                self._throttle()
            try:
                response = self.opener(request, timeout=self.timeout)
                try:
                    status = response.getcode() if hasattr(response, "getcode") else None
                    body = response.read()
                finally:
                    close = getattr(response, "close", None)
                    if close:
                        close()
                if status is not None and status >= 400:
                    raise EdgarError("SEC returned HTTP {} for {}.".format(status, url))
                if not body:
                    raise EdgarError("SEC returned an empty response for {}.".format(url))
                return body
            except HTTPError as exc:
                if exc.code not in RETRYABLE_HTTP_CODES or attempt >= self.retries:
                    raise EdgarError("SEC returned HTTP {} for {}.".format(exc.code, url))
                wait = _retry_after_seconds(exc, 0.5 * (2 ** attempt))
                self.sleep_fn(wait)
            except URLError as exc:
                if attempt >= self.retries:
                    raise EdgarError("SEC request failed for {}: {}".format(url, exc.reason))
                self.sleep_fn(0.5 * (2 ** attempt))
            except (socket.timeout, OSError) as exc:
                if attempt >= self.retries:
                    raise EdgarError("SEC request failed for {}: {}".format(url, exc))
                self.sleep_fn(0.5 * (2 ** attempt))
        raise EdgarError("SEC request failed for {}.".format(url))


def _atomic_write(path, payload):
    parent = os.path.dirname(os.path.abspath(path))
    if not os.path.isdir(parent):
        os.makedirs(parent)
    temp_path = None
    try:
        descriptor, temp_path = tempfile.mkstemp(prefix=".edgar-", dir=parent)
        mode = "wb" if isinstance(payload, bytes) else "w"
        kwargs = {} if mode == "wb" else {"encoding": "utf-8"}
        with os.fdopen(descriptor, mode, **kwargs) as output:
            output.write(payload)
        os.replace(temp_path, path)
        temp_path = None
    except OSError as exc:
        raise EdgarError("Could not write '{}': {}".format(path, exc))
    finally:
        if temp_path and os.path.exists(temp_path):
            try:
                os.unlink(temp_path)
            except OSError:
                pass


def _read_json(path):
    try:
        with open(path, "r", encoding="utf-8") as input_file:
            return json.load(input_file)
    except (OSError, ValueError):
        return None


def _json_text(value):
    return json.dumps(value, indent=2, ensure_ascii=False) + "\n"


class EdgarDownloader(object):
    """Download filings and maintain a local submissions cache and checkpoint."""

    def __init__(self, output_dir, client, cache_hours=24, clock_fn=None, industry=None):
        self.output_dir = os.path.abspath(output_dir)
        self.client = client
        self.cache_hours = max(0.0, float(cache_hours))
        self.clock_fn = clock_fn or time.time
        self.industry = industry.strip() if isinstance(industry, str) and industry.strip() else None
        self.cache_dir = os.path.join(self.output_dir, ".cache", "submissions")
        self.checkpoint_path = os.path.join(self.output_dir, ".edgar-checkpoint.json")
        if not os.path.isdir(self.output_dir):
            os.makedirs(self.output_dir)

    def _submissions_cache_path(self, cik):
        return os.path.join(self.cache_dir, "CIK{}.json".format(cik))

    def _load_submissions(self, cik, refresh=False):
        cache_path = self._submissions_cache_path(cik)
        if not refresh and self.cache_hours > 0:
            cached = _read_json(cache_path)
            if cached is not None:
                age = self.clock_fn() - os.path.getmtime(cache_path)
                if 0 <= age <= self.cache_hours * 3600:
                    return cached, True
        url = SUBMISSIONS_URL.format(cik)
        raw = self.client.get(url)
        try:
            submissions = json.loads(raw.decode("utf-8-sig"))
        except (UnicodeDecodeError, ValueError) as exc:
            raise EdgarError("SEC returned invalid submissions JSON for CIK {}: {}".format(cik, exc))
        if not isinstance(submissions, dict):
            raise EdgarError("SEC submissions response for CIK {} is not a JSON object.".format(cik))
        _atomic_write(cache_path, _json_text(submissions))
        return submissions, False

    def _checkpoint(self):
        value = _read_json(self.checkpoint_path)
        return value if isinstance(value, dict) else {}

    def _output_paths(self, filing):
        accession_compact = filing["accession"].replace("-", "")
        filing_dir = os.path.join(self.output_dir, filing["cik"], accession_compact)
        html_path = os.path.join(filing_dir, filing["primaryDocument"])
        metadata_path = html_path + ".metadata.json"
        return html_path, metadata_path

    def _build_metadata(self, filing, html_path):
        tickers = filing.get("tickers", [])
        unique_tickers = []
        for ticker in tickers:
            if isinstance(ticker, str) and ticker.strip() and ticker.strip() not in unique_tickers:
                unique_tickers.append(ticker.strip())
        candidate_ticker = unique_tickers[0] if len(unique_tickers) == 1 else None
        return {
            "source": "SEC EDGAR",
            "cik": filing["cik"],
            "name": filing["name"],
            "tickers": unique_tickers,
            "form": filing["form"],
            "date": filing["date"],
            "accession": filing["accession"],
            "primaryDocument": filing["primaryDocument"],
            "url": filing["url"],
            "html": os.path.relpath(html_path, self.output_dir),
            "importerMetadata": {
                "ticker": candidate_ticker,
                "name": filing["name"],
                "industry": self.industry,
                "url": filing["url"],
                "date": filing["date"],
            },
        }

    def _cached_download(self, cik, filing, html_path, metadata_path):
        checkpoint = self._checkpoint().get(cik)
        if not isinstance(checkpoint, dict):
            return None
        expected_html = os.path.relpath(html_path, self.output_dir)
        expected_metadata = os.path.relpath(metadata_path, self.output_dir)
        if (checkpoint.get("accession") != filing["accession"] or
                checkpoint.get("url") != filing["url"] or
                checkpoint.get("html") != expected_html or
                checkpoint.get("metadata") != expected_metadata):
            return None
        if not os.path.isfile(html_path) or os.path.getsize(html_path) == 0:
            return None
        metadata = _read_json(metadata_path)
        if not isinstance(metadata, dict):
            return None
        if (metadata.get("cik") != filing["cik"] or
                metadata.get("accession") != filing["accession"] or
                metadata.get("url") != filing["url"]):
            return None
        return metadata

    def download_cik(self, value, refresh=False):
        cik = normalize_cik(value)
        submissions, submissions_cached = self._load_submissions(cik, refresh=refresh)
        filing = select_latest_10k(submissions, cik)
        html_path, metadata_path = self._output_paths(filing)
        cached_metadata = self._cached_download(cik, filing, html_path, metadata_path)
        if cached_metadata is not None:
            self._save_checkpoint(cik, filing, html_path, metadata_path)
            return {
                "status": "cached",
                "submissionsCached": submissions_cached,
                "metadata": cached_metadata,
            }

        body = self.client.get(filing["url"])
        if not body:
            raise EdgarError("SEC returned an empty filing for CIK {}.".format(cik))
        metadata = self._build_metadata(filing, html_path)
        _atomic_write(html_path, body)
        _atomic_write(metadata_path, _json_text(metadata))
        self._save_checkpoint(cik, filing, html_path, metadata_path)
        return {
            "status": "downloaded",
            "submissionsCached": submissions_cached,
            "metadata": metadata,
        }

    def _save_checkpoint(self, cik, filing, html_path, metadata_path):
        checkpoint = self._checkpoint()
        checkpoint[cik] = {
            "accession": filing["accession"],
            "date": filing["date"],
            "url": filing["url"],
            "html": os.path.relpath(html_path, self.output_dir),
            "metadata": os.path.relpath(metadata_path, self.output_dir),
            "checkedAt": datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
        _atomic_write(self.checkpoint_path, _json_text(checkpoint))


def _unique_ciks(values):
    result = []
    seen = set()
    for value in values:
        cik = normalize_cik(value)
        if cik not in seen:
            result.append(cik)
            seen.add(cik)
    return result


def parser_for_cli():
    parser = argparse.ArgumentParser(
        description="Download the latest SEC 10-K for one or more explicit CIKs."
    )
    parser.add_argument("--cik", action="append", required=True,
                        help="CIK to download; repeat for each company")
    parser.add_argument("--contact", required=True,
                        help="Contact email included in the SEC User-Agent")
    parser.add_argument("--industry",
                        help="Optional industry label applied to every downloaded CIK")
    parser.add_argument("--output-dir", default="sec-filings",
                        help="Filing/cache output directory (default: sec-filings)")
    parser.add_argument("--refresh", action="store_true",
                        help="Refresh cached submissions JSON before selecting a filing")
    parser.add_argument("--cache-hours", type=float, default=24,
                        help="Reuse cached submissions JSON for this many hours (default: 24)")
    parser.add_argument("--delay", type=float, default=DEFAULT_DELAY,
                        help="Minimum seconds between SEC requests; never below 0.1")
    parser.add_argument("--retries", type=int, default=3,
                        help="Retries after transient network/HTTP failures (default: 3)")
    parser.add_argument("--timeout", type=float, default=30,
                        help="Request timeout in seconds (default: 30)")
    return parser


def main(argv=None, opener=None):
    args = parser_for_cli().parse_args(argv)
    try:
        contact = validate_contact(args.contact)
        ciks = _unique_ciks(args.cik)
        if args.cache_hours < 0 or args.delay < 0 or args.retries < 0 or args.timeout <= 0:
            raise EdgarError("cache hours, delay, retries, and timeout must be non-negative; timeout must be positive.")
        client = SecClient(
            contact,
            opener=opener,
            delay=args.delay,
            retries=args.retries,
            timeout=args.timeout,
        )
        downloader = EdgarDownloader(
            args.output_dir, client, cache_hours=args.cache_hours, industry=args.industry
        )
        failed = False
        for cik in ciks:
            try:
                result = downloader.download_cik(cik, refresh=args.refresh)
                metadata = result["metadata"]
                print("{} {}: {} ({}) -> {}".format(
                    result["status"], cik, metadata["form"], metadata["date"], metadata["html"]
                ))
            except EdgarError as exc:
                print("{}: {}".format(cik, exc), file=sys.stderr)
                failed = True
        return 1 if failed else 0
    except EdgarError as exc:
        print("edgar: {}".format(exc), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
