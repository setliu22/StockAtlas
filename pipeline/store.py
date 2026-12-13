"""Synchronize the persistent company graph. Only rewrite issuers whose inputs changed."""

import hashlib
import json
import re
import sqlite3
from datetime import date
from pathlib import Path

import build

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / "instance/atlas.db"
SNAPSHOT = ROOT / "pipeline/snapshot.json"
SCHEMA = """
CREATE TABLE IF NOT EXISTS company(
 cik TEXT PRIMARY KEY,ticker TEXT UNIQUE NOT NULL,name TEXT NOT NULL,industry TEXT,sector TEXT,
 location TEXT,aliases TEXT,digest TEXT);
CREATE TABLE IF NOT EXISTS filing(
 url TEXT PRIMARY KEY, ticker TEXT REFERENCES company(ticker) ON DELETE CASCADE, period TEXT);
CREATE INDEX IF NOT EXISTS filing_company ON filing(ticker);
CREATE TABLE IF NOT EXISTS evidence(
 id INTEGER PRIMARY KEY, url TEXT REFERENCES filing(url) ON DELETE CASCADE,
 topic TEXT, role TEXT, quote TEXT, hits INTEGER, UNIQUE(url,topic,role,quote));
CREATE INDEX IF NOT EXISTS topic_members ON evidence(topic,url);
CREATE INDEX IF NOT EXISTS source_evidence ON evidence(url);
CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(
 ticker,name,industry,topic,quote,eid UNINDEXED, tokenize='porter unicode61');
CREATE VIEW IF NOT EXISTS edges AS
 SELECT id,ticker,topic,role,quote,hits,period,url FROM evidence JOIN filing USING(url);
"""


def connect(path=DB):
    db = sqlite3.connect(path, timeout=20)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def market_snapshot():
    return json.loads((ROOT / "pipeline/market.json").read_text())


def records(snapshot=SNAPSHOT, curated=ROOT / "data.json"):
    rows = json.loads(snapshot.read_text())
    by_cik = {r["cik"]: r for r in rows}
    if len(rows) != len(by_cik):
        raise ValueError("Duplicate CIK")
    manual = json.loads(curated.read_text())
    build.validate(manual)
    for c in manual:
        cik = str(int(c["activities"][0]["url"].split("/")[6]))
        r = by_cik.setdefault(
            cik,
            dict(
                cik=cik,
                ticker=c["ticker"],
                name=c["name"],
                sector="Other",
                industry=c["industry"],
                location="",
                aliases=[],
                filings=[],
            ),
        )
        if r["ticker"] != c["ticker"]:
            raise ValueError("CIK conflict for " + c["ticker"])
        r["curated"] = c["activities"]
    market = market_snapshot()
    seen = set()
    for c in market["companies"]:
        cik = c["cik"]
        prior = by_cik.get(cik, {})
        if cik in seen or prior.get("ticker", c["ticker"]) != c["ticker"]:
            raise ValueError("Conflicting market identity " + cik)
        seen.add(cik)
        by_cik[cik] = dict({"location": "", "filings": []}, **prior)
        by_cik[cik].update(
            c,
            subindustry=prior.get("industry", ""),
            aliases=sorted(set(c["aliases"] + prior.get("aliases", []))),
        )
    for filename in ("micro.json", "supplemental_filings.json"):
        for f in json.loads((ROOT / "pipeline" / filename).read_text()):
            by_cik[f["cik"]]["filings"].append(f)
    for row in by_cik.values():
        for f in row["filings"]:
            f["mentions"] = [
                m
                for m in f["mentions"]
                if not re.search(
                    r"\b(?:pre|post)[ -]?medicare\b|\bglossary of",
                    m["quote"],
                    re.IGNORECASE,
                )
            ]
    return by_cik


def sync(db, rows):
    if not rows:
        raise ValueError("Empty snapshot")
    db.executescript(SCHEMA)
    changed = 0
    with db:
        db.execute("BEGIN IMMEDIATE")
        current = {r["cik"]: r for r in db.execute("SELECT * FROM company")}
        digests = {
            k: hashlib.sha256(json.dumps(v, sort_keys=True).encode()).hexdigest()
            for k, v in rows.items()
        }
        removed = [c for cik, c in current.items() if digests.get(cik) != c["digest"]]
        if removed:
            db.execute(
                "DELETE FROM search WHERE ticker IN (SELECT value FROM json_each(?))",
                (json.dumps([c["ticker"] for c in removed]),),
            )
            db.executemany(
                "DELETE FROM company WHERE cik=?", [(c["cik"],) for c in removed]
            )
        for cik, c in rows.items():
            if cik in current and digests[cik] == current[cik]["digest"]:
                continue
            changed += 1
            t = c["ticker"]
            if (
                not re.fullmatch("[A-Z0-9.-]+", t)
                or not cik.isdigit()
                or c["cik"] != cik
            ):
                raise ValueError("Bad issuer")
            aliases = " ".join(c["aliases"])
            db.execute(
                "INSERT INTO company VALUES(?,?,?,?,?,?,?,?)",
                (
                    cik,
                    t,
                    c["name"],
                    c["industry"],
                    c["sector"],
                    c["location"],
                    aliases,
                    digests[cik],
                ),
            )
            db.execute(
                "INSERT INTO search VALUES(?,?,?,?,?,NULL)",
                (
                    t,
                    c["name"] + " " + aliases,
                    " ".join(
                        [
                            c["industry"],
                            c["sector"],
                            c.get("sic", ""),
                            c.get("subindustry", ""),
                        ]
                    ),
                    "",
                    "",
                ),
            )
            for f in c["filings"]:
                date.fromisoformat(f["date"])
                add_filing(db, t, cik, f)
                for m in f["mentions"]:
                    add_evidence(
                        db, t, f["url"], m["label"], "mentions", m["quote"], m["hits"]
                    )
            for a in c.get("curated", []):
                add_filing(db, t, cik, a)
                label = (
                    a["label"].replace("-", " ").capitalize().replace("Gpu ", "GPU ")
                )
                add_evidence(db, t, a["url"], label, a["role"], a["quote"], 1)
    return changed


def add_filing(db, ticker, cik, f):
    if not re.fullmatch(
        r"https://(?:www\.)?sec\.gov/Archives/edgar/data/0*" + cik + r"/[\d-]+/[\w.-]+",
        f["url"],
    ):
        raise ValueError("Unexpected source URL for " + ticker)
    db.execute(
        "INSERT OR IGNORE INTO filing VALUES(?,?,?)", (f["url"], ticker, f["date"])
    )


def add_evidence(db, ticker, url, topic, role, quote, hits):
    cur = db.execute(
        "INSERT OR IGNORE INTO evidence(url,topic,role,quote,hits) VALUES(?,?,?,?,?)",
        (url, topic, role, quote, hits),
    )
    if cur.rowcount:
        db.execute(
            "INSERT INTO search VALUES(?,?,?,?,?,?)",
            (ticker, "", "", topic, quote, cur.lastrowid),
        )


def passage(r):
    return r["role"] + " " + r["topic"] + ". " + r["quote"]


if __name__ == "__main__":
    import argparse

    from pipeline.semantic import generate

    parser = argparse.ArgumentParser()
    parser.add_argument("--embed", action="store_true")
    args = parser.parse_args()
    DB.parent.mkdir(exist_ok=True)
    db = connect()
    print(sync(db, records()), "updated")
    if args.embed:
        generate(
            [passage(r) for r in db.execute("SELECT * FROM edges ORDER BY ticker,id")]
        )
