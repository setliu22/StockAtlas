"""Expose annual-report excerpts from the filing archive in the company index."""

import gzip
import json
from functools import lru_cache

from pathlib import Path
from pipeline.extract import RULES

SNAPSHOT = Path(__file__).with_name("annual_reports.jsonl.gz")


@lru_cache(maxsize=1)
def archive_reports():
    with gzip.open(SNAPSHOT, "rt") as stream:
        return sorted(
            map(json.loads, stream), key=lambda report: report["date"], reverse=True
        )


def latest_seq(db):
    db.execute(
        "CREATE TABLE IF NOT EXISTS live_filing(seq INTEGER PRIMARY KEY, payload TEXT NOT NULL)"
    )
    return db.execute("SELECT COALESCE(MAX(seq),0) FROM live_filing").fetchone()[0]


def attach(companies, db):
    # Older reports retain literal passages but predate structured topic metadata.
    # Recover topic labels from that text and use one hit per passage.
    covered = {cik for cik, c in companies.items() if c["filings"] or c.get("curated")}
    seen = {
        f["url"]
        for c in companies.values()
        for f in c["filings"] + c.get("curated", [])
    }
    sequence = latest_seq(db)
    live = (
        json.loads(row[0])
        for row in db.execute("SELECT payload FROM live_filing ORDER BY seq DESC")
    )
    for reports, archive in ((live, False), (archive_reports(), True)):
        for report in reports:
            cik, url = report["cik"], report["url"]
            if cik not in companies or url in seen or (archive and cik in covered):
                continue
            mentions = report.get("mentions")
            if mentions is None:
                mentions = [
                    dict(label=label, quote=quote, hits=1)
                    for label, rule in RULES.items()
                    for quote in [
                        next((p for p in report["passages"] if rule.search(p)), "")
                    ]
                    if quote
                ][:10]
            companies[cik]["filings"].append(
                dict(url=url, date=report["date"], mentions=mentions)
            )
            seen.add(url)
            if mentions:
                covered.add(cik)
    return sequence
