"""Build a compact, deterministic disclosure snapshot from the pinned 10-K archive."""

import argparse
import gzip
import json
from concurrent.futures import ThreadPoolExecutor

from pipeline import archive, store
from pipeline.counterparties import Resolver
from pipeline.relationships import SNAPSHOT


def selection(companies):
    paths = archive.sources()
    historical = archive.companies()
    for cik in sorted(companies):
        if cik not in paths:
            continue
        latest = max(paths[cik])
        yield cik, latest
        if cik in historical:
            older = [r for r in paths[cik] if r[0] < latest[0]]
            if older:
                yield cik, max(older)


def publish(companies, jobs):
    resolver = Resolver(companies)
    temp = SNAPSHOT.with_suffix(".tmp")
    missing = []
    n = links = 0
    with (
        temp.open("wb") as out,
        gzip.GzipFile(filename="", fileobj=out, mode="wb", mtime=0) as stream,
    ):
        for cik, (_, accession, _) in jobs:
            path = archive.CACHE / (accession + ".json")
            if not path.is_file():
                missing.append(accession)
                continue
            row = json.loads(path.read_text())
            if row["cik"] != cik or row["url"].split("/")[-2] != accession.replace(
                "-", ""
            ):
                raise ValueError("Unexpected source " + accession)
            report = resolver.report(row)
            stream.write(
                (
                    json.dumps(report, ensure_ascii=False, separators=(",", ":")) + "\n"
                ).encode()
            )
            n += 1
            links += len(report["links"])
            if n % 500 == 0:
                print(n, "reports", links, "relationships", flush=True)
    if not n or len(missing) > len(jobs) * 0.01:
        raise ValueError(
            f"Missing {len(missing)} of {len(jobs)} reports. Retry with --fetch."
        )
    temp.replace(SNAPSHOT)
    print(n, "reports", links, "relationships. Missing:", *missing)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--fetch", action="store_true", help="Download missing archive windows"
    )
    args = parser.parse_args()
    companies = store.records()
    jobs = list(selection(companies))
    if args.fetch:
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(archive.collect, jobs))
    publish(companies, jobs)
