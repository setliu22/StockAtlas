"""Discover US exchange listings from EDGAR and verify each issuer against submissions."""

import csv
import json
import os
import re
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

import edgar
from pipeline import durable, store
from pipeline.classification import classify

DIRECTORY = "https://www.sec.gov/files/company_tickers_exchange.json"
LISTING_CHANGES = Path(__file__).with_name("listing_changes.json")
EXCHANGES = {
    "Nasdaq": "NASDAQ",
    "NYSE": "NYSE",
    "NYSE American": "NYSE American",
    "CBOE": "Cboe BZX",
    "TXSE": "TXSE",
}
SYMBOL = re.compile(r"[A-Z]{1,5}(?:-[AB])?")
EXCLUDED = re.compile(
    r"\b(?:ETF|ETN|funds?|acquisitions?|blank check)\b",
    re.I,
)
OPERATING_FORMS = {
    "10-K",
    "10-Q",
    "8-K",
    "20-F",
    "40-F",
    "6-K",
    "F-1",
    "S-1",
    "10-12B",
    "10-12G",
}


NON_EQUITY = re.compile(
    r"\b(?:warrants?|rights|notes?|bonds?|debentures?|preferred|preference|ETNs?|acquisitions?|SPAC)\b|%",
    re.I,
)
VENUES = {
    "N": "NYSE",
    "A": "NYSE American",
    "P": "NYSE Arca",
    "Z": "Cboe BZX",
    "F": "TXSE",
}


def equity_symbols(name, text, *, include_all=False):
    """The SEC file includes ETFs, warrants and exchange-listed debt."""
    nasdaq = name == "nasdaqlisted"
    column = "Symbol" if nasdaq else "ACT Symbol"
    symbols = {}
    for row in csv.DictReader(text.splitlines(), delimiter="|"):
        venue = "NASDAQ" if nasdaq else VENUES.get(row["Exchange"])
        if (
            venue
            and row["Test Issue"] == "N"
            and (include_all or (
                row["ETF"] == "N" and not NON_EQUITY.search(row["Security Name"])
            ))
        ):
            symbols[row[column].replace(".", "-")] = venue
    if not symbols:
        raise ValueError("No eligible symbols in " + name)
    return symbols


def securities():
    symbols = {}
    listed = {}
    for name in ("nasdaqlisted", "otherlisted"):
        response = requests.get(
            f"https://www.nasdaqtrader.com/dynamic/SymDir/{name}.txt", timeout=30
        )
        response.raise_for_status()
        symbols.update(equity_symbols(name, response.text))
        listed.update(equity_symbols(name, response.text, include_all=True))
    return symbols, listed


def matches_venue(exchange, venue):
    return EXCHANGES.get(exchange) == venue or (
        exchange == "NYSE" and venue in {"NYSE American", "NYSE Arca"}
    )


def candidates(directory, companies, equities):
    """Group share classes by issuer and reserve every known ticker and alias."""
    taken = {
        t for c in companies.values() for t in [c["ticker"], *c.get("aliases", [])]
    }
    groups = defaultdict(dict)
    for values in directory["data"]:
        row = dict(zip(directory["fields"], values, strict=True))
        cik = str(int(edgar.normalize_cik(row["cik"])))
        symbol = row["ticker"] or ""
        exchange = row["exchange"]
        if (
            cik not in companies
            and exchange in EXCHANGES
            and matches_venue(exchange, equities.get(symbol))
            and SYMBOL.fullmatch(symbol)
            and symbol.replace("-", ".") not in taken
            and not EXCLUDED.search(row["name"])
        ):
            groups[cik][symbol] = exchange
    return groups


def verify(cik, symbols, submission):
    if edgar.normalize_cik(submission.get("cik")) != edgar.normalize_cik(cik):
        raise ValueError("Mismatched issuer")
    name = " ".join(submission["name"].split())
    code = str(submission.get("sic") or "").lstrip("0")
    forms = submission.get("filings", {}).get("recent", {}).get("form", [])
    if (
        submission.get("entityType") not in {"operating", "other"}
        or not OPERATING_FORMS.intersection(forms)
        or not re.fullmatch(r"[1-9][0-9]{0,3}", code)
        or code in {"6770", "6722", "6726", "6189", "6221"}
        or not name
        or len(name) > 300
        or EXCLUDED.search(name)
    ):
        return None
    for ticker, exchange in zip(
        submission["tickers"], submission["exchanges"], strict=True
    ):
        if ticker in symbols and exchange == symbols[ticker]:
            return dict(
                cik=cik,
                ticker=ticker.replace("-", "."),
                name=name,
                exchange=EXCHANGES[exchange],
                sicCode=code,
                sic=submission.get("sicDescription") or "",
            )
    return None


def discover(companies, client, directory, equities):
    groups = candidates(directory, companies, equities)
    print(len(groups), "unseen issuers to check", flush=True)

    def inspect(cik):
        try:
            raw = client.get(edgar.SUBMISSIONS_URL.format(edgar.normalize_cik(cik)))
            row = verify(cik, groups[cik], json.loads(raw))
            if row:
                row["exchange"] = equities[row["ticker"].replace(".", "-")]
            return ("verified" if row else "excluded"), row
        except (
            edgar.EdgarError,
            KeyError,
            TypeError,
            ValueError,
            AttributeError,
        ) as exc:
            print("Listing check failed", cik, type(exc).__name__, flush=True)
            return "failed", None

    with ThreadPoolExecutor(3) as pool:
        yield from pool.map(inspect, groups)


def packaged():
    return json.loads(Path(__file__).with_name("listings_snapshot.json").read_text())


def listing_changes(companies, directory, equities, listed, previous=None):
    """A missing symbol needs confirmation from both complete listing feeds."""
    sec = defaultdict(dict)
    owners = defaultdict(set)
    for values in directory["data"]:
        row = dict(zip(directory["fields"], values, strict=True))
        symbol = (row["ticker"] or "").replace(".", "-")
        if row["exchange"] in EXCHANGES and symbol:
            cik = str(int(edgar.normalize_cik(row["cik"])))
            sec[cik][symbol] = row["exchange"]
            owners[symbol].add(cik)
    changes = {}
    previously_removed = {cik for cik, change in (previous or {}).items() if change is None}
    for cik, c in companies.items():
        known = [c["ticker"], *c["aliases"]]
        present = [] if cik in previously_removed else [
            t for t in known
            if t.replace(".", "-") in sec[cik]
            or (t.replace(".", "-") in listed and not (owners[t.replace(".", "-")] - {cik}))
        ]
        if not present:
            replacements = [
                t for t, venue in sorted(sec[cik].items())
                if SYMBOL.fullmatch(t) and matches_venue(venue, equities.get(t))
                and owners[t] == {cik}
            ]
            if replacements:
                present = [t.replace("-", ".") for t in replacements]
            elif cik in previously_removed:
                changes[cik] = None
                continue
            elif any(t not in listed or t in equities for t in sec[cik]):
                # The issuer still has a reported exchange listing. Wait for agreement.
                continue
            else:
                changes[cik] = None
                continue
        if present != known:
            ticker = present[0]
            changes[cik] = dict(ticker=ticker, aliases=present[1:])
            if ticker != c["ticker"]:
                venue = listed.get(ticker.replace(".", "-")) or EXCHANGES.get(
                    sec[cik].get(ticker.replace(".", "-"))
                )
                if venue:
                    changes[cik]["exchange"] = venue
    return changes


def apply_listing_changes(companies, changes=None):
    if changes is None:
        changes = json.loads(LISTING_CHANGES.read_text())
    for cik, change in changes.items():
        if cik in companies:
            if change is None:
                del companies[cik]
            else:
                companies[cik].update(change)


def merge(companies, listings):
    """Apply today's taxonomy to raw SEC facts. Packaged identities take precedence."""
    reserved = {
        t for c in companies.values() for t in [c["ticker"], *c.get("aliases", [])]
    }
    for row in listings:
        cik, ticker = row["cik"], row["ticker"]
        if cik in companies or ticker in reserved:
            continue
        sector, industry, source, url = classify(cik, {}, row["sicCode"], {})
        companies[cik] = dict(
            row,
            sector=sector,
            industry=industry,
            classificationSource=source,
            classificationUrl=url,
            cap=None,
            aliases=[],
            location="",
            country="",
            filings=[],
            subindustry="",
        )
        reserved.add(ticker)


def run(url, client):
    companies = store.records()
    merge(companies, packaged())
    merge(companies, durable.listings(url))
    directory = json.loads(client.get(DIRECTORY))
    equities, listed = securities()
    if len(directory.get("data", [])) < 5000 or len(listed) < 5000:
        raise ValueError("Listing feeds are incomplete")
    previous = json.loads(LISTING_CHANGES.read_text())
    changes = listing_changes(companies, directory, equities, listed, previous)
    removed = sum(
        change is None and (cik not in previous or previous[cik] is not None)
        for cik, change in changes.items()
    )
    if removed > len(companies) / 10:
        raise ValueError("Unusually many missing issuers; check listing feed coverage")
    apply_listing_changes(companies, changes)
    if len({c["ticker"] for c in companies.values()}) != len(companies):
        raise ValueError("Listing reconciliation produced duplicate primary symbols")
    counts = Counter()
    batch = []
    # Existing CIKs are resolved by the listing snapshot even if their ticker changed.
    for status, row in discover(companies, client, directory, equities):
        counts[status] += 1
        if row:
            batch.append(row)
        if len(batch) >= 50:
            counts["added"] += durable.add_listings(url, batch)
            batch.clear()
            print(dict(counts), flush=True)
    counts["added"] += durable.add_listings(url, batch)
    print(dict(counts), flush=True)
    if (
        counts["failed"]
        and counts["failed"]
        >= sum(counts[k] for k in ("failed", "verified", "excluded")) / 10
    ):
        raise SystemExit("At least 10% of listing checks failed")
    LISTING_CHANGES.write_text(json.dumps(changes, sort_keys=True, indent=2) + "\n")
    print(removed, "new removals;", len(changes), "issuer listing overrides", flush=True)


if __name__ == "__main__":
    run(
        os.environ["ATLAS_INGEST_URL"],
        edgar.SecClient(os.environ["SEC_CONTACT"], delay=0.25, timeout=20, retries=2),
    )
