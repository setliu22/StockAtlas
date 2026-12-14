"""Fetch and extract previously unseen SEC annual reports."""

import json
from concurrent.futures import ThreadPoolExecutor, as_completed

import edgar
from pipeline import annual


ANNUAL_FORMS = ("10-K", "20-F", "40-F")


def fetch_reports(ciks, known, client, workers=3):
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
        row = annual.read(client, cik, meta)
        return "new", annual.record(row)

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
