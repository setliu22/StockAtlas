"""Daily SEC discovery and rotating reconciliation, independent of the web service."""

import os
from collections import Counter
from datetime import datetime, timedelta, timezone

import edgar
from pipeline import durable, listings, store
from pipeline.refresh import ANNUAL_FORMS, fetch_reports


def index_url(day):
    quarter = (day.month - 1) // 3 + 1
    return f"https://www.sec.gov/Archives/edgar/daily-index/{day.year}/QTR{quarter}/master.{day:%Y%m%d}.idx"


def candidates(companies, client, today):
    # Revisit every company once per week even if the daily index is late or unavailable.
    weekly = sorted(companies, key=int)[today.weekday() :: 7]
    found = set()
    for offset in range(1, 6):
        day = today - timedelta(days=offset)
        if day.weekday() >= 5:
            continue
        try:
            data = client.get(index_url(day)).decode("latin-1")
        except edgar.EdgarError as exc:
            print("Daily index unavailable", day, str(exc)[:100], flush=True)
            if "403" in str(exc) or "429" in str(exc):
                break
            continue
        for line in data.splitlines():
            fields = line.split("|")
            if len(fields) == 5 and fields[2] in ANNUAL_FORMS and fields[0].isdigit():
                cik = str(int(fields[0]))
                if cik in companies:
                    found.add(cik)
    print(f"{len(found)} recent filers, {len(weekly)} weekly checks", flush=True)
    return list(dict.fromkeys([*sorted(found), *weekly]))


def publish(url, ciks, client):
    with durable.connect(url) as pg:
        known = {r[0] for r in pg.execute("SELECT accession FROM stockatlas.filings")}
    batch = []
    counts = Counter()
    for checked, (status, report) in enumerate(
        fetch_reports(ciks, known, client), 1
    ):
        counts[status] += 1
        if report:
            batch.append(report)
        if len(batch) >= 25:
            counts["published"] += durable.append(url, batch)
            batch.clear()
        if checked % 100 == 0:
            print(dict(counts), flush=True)
    counts["published"] += durable.append(url, batch)
    return counts


if __name__ == "__main__":
    rows = store.records()
    client = edgar.SecClient(
        os.environ["SEC_CONTACT"], delay=0.25, timeout=25, retries=2
    )
    url = os.environ["ATLAS_INGEST_URL"]
    listings.merge(rows, durable.listings(url))
    listings.apply_listing_changes(rows)
    tickers = os.environ.get("ATLAS_TICKERS", "").upper().replace(",", " ").split()
    if tickers:
        by_ticker = {c["ticker"]: cik for cik, c in rows.items()}
        if not set(tickers).issubset(by_ticker):
            raise SystemExit("Use primary tickers in the StockAtlas directory")
        ciks = [by_ticker[t] for t in tickers]
    else:
        ciks = candidates(rows, client, datetime.now(timezone.utc).date())
    result = publish(url, ciks, client)
    print(dict(result), flush=True)
    if result["failed"]:
        print(
            f"::warning::{result['failed']} issuer checks failed. Successful filings were retained."
        )
        if result["failed"] >= max(1, len(ciks) * 0.1):
            raise SystemExit("At least 10% of issuer checks failed")
