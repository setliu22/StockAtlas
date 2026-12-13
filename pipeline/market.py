"""Build the network's issuer directory and optional microcap filing excerpts."""

import argparse
import csv
import hashlib
import json
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen

from pipeline.classification import classify
from pipeline.extract import extract

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache"
OUT = ROOT / "pipeline"
SOURCES = {
    "broad.csv": (
        "JANalytics/us-stock-universe/6b18204fb85f95e4c877efa4e0018440bfd1c09d/us_listed_companies.csv",
        "bcacc35401415fd4beaa4b70a042c04ce018494f72ff6829a00509deacc9a1e9",
    ),
    "tickers.csv": (
        "zyhe16/top-us-stock-tickers/c5560fd3c80f6a5725f263ef478982cee198b829/data/v2/tickers.csv",
        "c3fd820c5ae442008224edfd659e7c0c6d6f112ca8caf9d336514e9cbec566db",
    ),
}
AS_OF = "2026-12-11"
CEILING = 300_000_000


def read(name):
    path, digest = SOURCES[name]
    CACHE.mkdir(exist_ok=True)
    dst = CACHE / name
    if not dst.exists():
        with urlopen(
            "https://raw.githubusercontent.com/" + path, timeout=60
        ) as response:
            dst.write_bytes(response.read())
    if hashlib.sha256(dst.read_bytes()).hexdigest() != digest:
        raise ValueError("Unexpected data version for " + name)
    with dst.open(encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def directory():
    base = {c["cik"]: c for c in json.loads((OUT / "snapshot.json").read_text())}
    quotes = {r["symbol"].replace("/", "."): r for r in read("tickers.csv")}
    classes = defaultdict(list)
    for r in read("broad.csv"):
        t = r["Ticker"]
        if not t or r["Entity Type"] == "investment" or r["Exchange"] == "F":
            continue
        if (
            r["Industry (SIC Description)"] == "Blank Checks"
            or quotes.get(t, {}).get("industry") == "Blank Checks"
        ):
            continue
        if re.search(
            r"\bfunds?\b|\bacquisition (corp|company)|\bETF\b", r["Issuer Name"], re.I
        ):
            continue
        classes[r["CIK"]].append(r)
    result = []
    for cik in sorted(set(classes) | set(base)):
        seed = base.get(cik, {})
        choices = sorted(
            classes[cik],
            key=lambda x: (
                x["Ticker"] != seed.get("ticker"),
                x["Ticker"] not in quotes,
                x["Ticker"],
            ),
        )
        row = choices[0] if choices else {}
        ticker = seed.get("ticker") or row["Ticker"]
        q = quotes.get(ticker, {})
        name = seed.get("name") or row["SEC Company Name"] or row["Issuer Name"]
        cap = int(float(q.get("market_cap") or 0))
        aliases = sorted(
            ({x["Ticker"] for x in choices} | set(seed.get("aliases", []))) - {ticker}
        )
        code = row.get("SIC Code", "").removesuffix(".0")
        sector, industry, source, url = classify(cik, seed, code, q)
        result.append(
            dict(
                ticker=ticker,
                cik=cik,
                name=name,
                aliases=aliases,
                sector=sector,
                industry=industry,
                classificationSource=source,
                **({"classificationUrl": url} if url else {}),
                sicCode=code,
                cap=cap if cap > 0 else None,
                exchange=row.get("Exchange", ""),
                sic=row.get("Industry (SIC Description)", ""),
                # The screener still lists the former UK parent of Ferguson.
                country="United States" if cik == "2011641" else q.get("country", ""),
            )
        )
    if len({c["ticker"] for c in result}) != len(result):
        raise ValueError("Ticker conflict")
    return sorted(result, key=lambda x: x["ticker"])


def publish(path, obj):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n")
    tmp.replace(path)


def micro_reports(companies):
    from pipeline import archive

    paths = archive.sources()
    folder = CACHE / "micro"
    folder.mkdir(exist_ok=True)

    def one(cik):
        _, accession, path = max(paths[cik])
        cache = folder / (accession + ".json")
        if cache.exists():
            return json.loads(cache.read_text())
        try:
            for limit in (450000, 1400000):
                raw = archive.get(
                    f"https://huggingface.co/datasets/{archive.SRC}/resolve/{archive.REV}/{path}",
                    limit,
                )
                try:
                    clean = re.sub(
                        r"[\x00-\x08\x0b\x0c\x0e-\x1f]",
                        " ",
                        raw.decode("utf8", "replace"),
                    )
                    row = archive.parse(clean, cik, accession)
                    break
                except ValueError:
                    if limit == 1400000:
                        raise
            report = dict(
                cik=cik, date=row["date"], url=row["url"], mentions=extract(row["text"])
            )
            publish(cache, report)
            return report
        except Exception as exc:
            print(cik, type(exc).__name__, str(exc)[:75], flush=True)

    ids = [
        c["cik"]
        for c in companies
        if c["cap"] and c["cap"] < CEILING and c["cik"] in paths
    ]
    print(len(ids), "eligible microcap filings", flush=True)
    with ThreadPoolExecutor(4) as pool:
        docs = [r for r in pool.map(one, ids) if r and r["mentions"]]
    print(len(docs), "microcap filings with topics")
    if docs:
        publish(OUT / "micro.json", docs)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--filings", action="store_true")
    args = parser.parse_args()
    companies = directory()
    print(
        len(companies),
        "issuers",
        sum(0 < (r["cap"] or 0) < CEILING for r in companies),
        "microcaps",
        flush=True,
    )
    unknown = [c["ticker"] for c in companies if c["industry"] == "Unclassified"]
    if unknown:
        print("No industry mapping for", ", ".join(unknown))
    publish(OUT / "market.json", dict(asOf=AS_OF, ceiling=CEILING, companies=companies))
    if args.filings:
        micro_reports(companies)
