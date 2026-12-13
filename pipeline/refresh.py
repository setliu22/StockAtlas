"""Poll SEC submissions and atomically add previously unseen 10-K observations."""

import argparse
import json
import os
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import closing

import edgar
from pipeline import archive, relationships, store
from pipeline.counterparties import Resolver


ANNUAL_FORMS = ("10-K", "20-F", "40-F")


def fetch_reports(companies, ciks, known, client, workers=3):
    resolver = Resolver(companies)

    def fetch(cik):
        raw = client.get(edgar.SUBMISSIONS_URL.format(edgar.normalize_cik(cik)))
        submissions = json.loads(raw.decode("utf-8-sig"))
        recent = submissions.get("filings", {}).get("recent", {})
        if isinstance(recent.get("form"), list) and not set(ANNUAL_FORMS).intersection(
            recent["form"]
        ):
            return "no_annual_report", None
        meta = edgar.select_latest_10k(submissions, cik, ANNUAL_FORMS)
        if meta["accession"].replace("-", "") in known:
            return "unchanged", None
        doc = client.get(meta["url"]).decode("utf-8", "replace")
        row = archive.parse_document(doc, cik, meta["url"], meta["date"])
        return "new", resolver.report(row)

    with ThreadPoolExecutor(workers) as pool:
        jobs = {pool.submit(fetch, cik): cik for cik in dict.fromkeys(ciks)}
        for job in as_completed(jobs):
            try:
                result = job.result()
            except Exception as exc:
                print(
                    "Failed", jobs[job], type(exc).__name__, str(exc)[:180], flush=True
                )
                result = "failed", None
            yield result


def refresh(db, companies, ciks, client, workers=3):
    known = {r[0] for r in db.execute("SELECT accession FROM report")}
    counts = Counter()
    for status, row in fetch_reports(companies, ciks, known, client, workers):
        if row:
            with db:
                db.execute("BEGIN IMMEDIATE")
                if not relationships.put(db, row):
                    status = "unchanged"
        counts[status] += 1
    return counts


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--ticker", action="append", help="Repeat to restrict the directory"
    )
    parser.add_argument(
        "--interval-hours", type=int, default=0, help="Repeat after this many hours"
    )
    args = parser.parse_args()
    if args.interval_hours < 0:
        parser.error("Use a nonnegative interval")
    try:
        client = edgar.SecClient(os.getenv("SEC_CONTACT"), delay=0.25)
    except edgar.EdgarError as exc:
        parser.error(str(exc))
    rows = store.records()
    symbols = {row["ticker"]: cik for cik, row in rows.items()}
    try:
        ciks = [symbols[t.upper()] for t in args.ticker] if args.ticker else list(rows)
    except KeyError as exc:
        parser.error(f"Unknown ticker {exc}")
    store.DB.parent.mkdir(exist_ok=True)
    with closing(store.connect()) as db:
        relationships.bootstrap(db)
        while True:
            result = refresh(db, rows, ciks, client)
            print(dict(result), flush=True)
            if not args.interval_hours:
                raise SystemExit(int(bool(result["failed"])))
            time.sleep(args.interval_hours * 3600)
