"""Versioned filing observations and passage-level inverted index for relationship search."""

import gzip
import hashlib
import json
import math
import re
from collections import defaultdict
from datetime import date
from threading import Lock

from pipeline import store
from pipeline.counterparties import RULES, SUFFIX

SNAPSHOT = store.ROOT / "pipeline/relationships.jsonl.gz"
SCHEMA = """
CREATE TABLE IF NOT EXISTS report(
 id INTEGER PRIMARY KEY, cik TEXT NOT NULL, filed TEXT NOT NULL,
 accession TEXT UNIQUE NOT NULL, url TEXT NOT NULL, origin TEXT NOT NULL, digest TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS report_dates ON report(cik, filed DESC, accession DESC);
CREATE TABLE IF NOT EXISTS relation(
 report_id INTEGER REFERENCES report ON DELETE CASCADE, other TEXT, kind TEXT, name TEXT, quote TEXT,
 PRIMARY KEY(report_id,other,kind)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS excerpt(
 id INTEGER PRIMARY KEY, report_id INTEGER REFERENCES report ON DELETE CASCADE, quote TEXT);
CREATE INDEX IF NOT EXISTS excerpt_report ON excerpt(report_id);
CREATE VIRTUAL TABLE IF NOT EXISTS report_text USING fts5(
 quote, content='excerpt', content_rowid='id', tokenize='ascii');
CREATE TRIGGER IF NOT EXISTS excerpt_insert AFTER INSERT ON excerpt BEGIN
 INSERT INTO report_text(rowid,quote) VALUES (new.id,new.quote);
END;
CREATE TRIGGER IF NOT EXISTS excerpt_delete AFTER DELETE ON excerpt BEGIN
 INSERT INTO report_text(report_text,rowid,quote) VALUES ('delete',old.id,old.quote);
END;
CREATE TABLE IF NOT EXISTS graph_state(
 id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, snapshot TEXT);
INSERT OR IGNORE INTO graph_state VALUES(1,0,NULL);
"""
STOP = set(
    """a an of for to what the are who at on in that from or by and is our we its
companies company firms business businesses could might would will how which this with
indirect indirects indirectly directly benefit beneficiaries benefits benefiting demand
higher increasing increased growing growth increase rising more exposed exposure related
find me suppliers customers partners through their as us""".split()
)
TOKEN = re.compile(r"[a-z0-9]+")


def tokens(text):
    return [w for w in TOKEN.findall(text.lower()) if w not in STOP and len(w) > 1]


def init(db):
    db.execute("PRAGMA journal_mode=WAL")
    existed = db.execute(
        "SELECT 1 FROM sqlite_master WHERE name='report_text'"
    ).fetchone()
    db.executescript(SCHEMA)
    if not existed:
        with db:
            db.execute("INSERT INTO report_text(report_text) VALUES ('rebuild')")
            db.execute("DROP TABLE IF EXISTS posting")


def put(db, row, origin="sec"):
    """Caller owns the transaction. A report with zero links still supersedes its predecessor."""
    cik = row["cik"]
    match = re.fullmatch(
        rf"https://www\.sec\.gov/Archives/edgar/data/{int(cik)}/(\d{{18}})/[\w.-]+",
        row["url"],
    )
    if not match or date.fromisoformat(row["date"]).isoformat() != row["date"]:
        raise ValueError("Invalid report identity or filing date")
    accession = match[1]
    digest = hashlib.sha256(json.dumps(row, sort_keys=True).encode()).hexdigest()
    existing = db.execute(
        "SELECT * FROM report WHERE accession=?", (accession,)
    ).fetchone()
    if existing:
        if existing["cik"] != cik:
            raise ValueError("Accession belongs to another issuer")
        if existing["digest"] == digest or (
            existing["origin"] == "sec" and origin == "mirror"
        ):
            return False
        db.execute("DELETE FROM report WHERE id=?", (existing["id"],))
    rid = db.execute(
        "INSERT INTO report(cik,filed,accession,url,origin,digest) VALUES(?,?,?,?,?,?)",
        (cik, row["date"], accession, row["url"], origin, digest),
    ).lastrowid
    quotes = dict.fromkeys(row["passages"])
    for link in row["links"]:
        if (
            link["other"] == cik
            or link["kind"] not in RULES
            or not link["name"]
            or link["name"] not in link["quote"]
        ):
            raise ValueError("Invalid relationship observation")
        db.execute(
            "INSERT INTO relation VALUES(?,?,?,?,?)",
            (rid, link["other"], link["kind"], link["name"], link["quote"]),
        )
        quotes[link["quote"]] = None
    db.executemany(
        "INSERT INTO excerpt(report_id,quote) VALUES(?,?)",
        ((rid, quote) for quote in quotes),
    )
    db.execute("UPDATE graph_state SET version=version+1")
    return True


def bootstrap(db, snapshot=SNAPSHOT):
    init(db)
    digest = hashlib.sha256(snapshot.read_bytes()).hexdigest()
    with db:
        db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT snapshot FROM graph_state").fetchone()[0] == digest:
            return
        with gzip.open(snapshot, "rt") as stream:
            for line in stream:
                put(db, json.loads(line), "mirror")
        db.execute("UPDATE graph_state SET snapshot=?", (digest,))


# Filer -> counterparty. Only explicit sales, sourcing or dependency language has a direction.
UPSTREAM = {"supplier", "dependency"}
DOWNSTREAM = {"customer"}


class Graph:
    def __init__(self, path, companies):
        self.path = path
        self.tickers = {c["cik"]: t for t, c in companies.items()}
        self.identities = defaultdict(set)
        for t, c in companies.items():
            for name in (
                t,
                *c["aliases"].split(),
                c["name"],
                SUFFIX.sub("", c["name"]),
            ):
                self.identities[name.casefold()].add(t)
        self.views = {}
        self.lock = Lock()

    def view(self, db, version, as_of):
        # Use the request's read transaction for both the adjacency list and postings.
        key = (version, as_of)
        with self.lock:
            if key not in self.views:
                if len(self.views) >= 8:
                    del self.views[next(iter(self.views))]
                self.views[key] = self._view(db, as_of)
            return self.views[key]

    def _view(self, db, as_of):
        reports = {}
        for f in db.execute(
            """
            SELECT id,cik,filed,url FROM report WHERE filed<=?
            ORDER BY cik,filed DESC,accession DESC""",
            (as_of,),
        ):
            if f["cik"] in self.tickers:
                reports.setdefault(f["cik"], f)
        active = {
            f["id"]: dict(ticker=self.tickers[cik], period=f["filed"], url=f["url"])
            for cik, f in reports.items()
        }
        adjacency = defaultdict(list)
        for link in db.execute("SELECT * FROM relation ORDER BY report_id,other,kind"):
            source = active.get(link["report_id"])
            other = self.tickers.get(link["other"])
            if not source or not other:
                continue
            a, b, kind = source["ticker"], other, link["kind"]
            edge = dict(
                source, other=b, kind=kind, name=link["name"], quote=link["quote"]
            )
            adjacency[a].append((b, edge))
            adjacency[b].append((a, edge))
        count = sum(
            r[1]
            for r in db.execute(
                "SELECT report_id,count(*) FROM excerpt GROUP BY report_id"
            )
            if r[0] in active
        )
        return active, adjacency, count

    def seeds(self, db, query, view):
        active, _, count = view
        identity = self.identities.get(query.casefold())
        if identity:
            return {t: None for t in sorted(identity)}
        terms = list(dict.fromkeys(tokens(query)))[:16]
        if not terms or not count:
            return {}
        expression = " AND ".join(f'"{term}"' for term in terms)
        seeds = {}
        for row in db.execute(
            """
            SELECT e.report_id,e.quote
            FROM report_text JOIN excerpt e ON e.id=report_text.rowid
            WHERE report_text MATCH ?
            ORDER BY instr(lower(e.quote), ?) = 0, bm25(report_text), e.id
            """,
            (expression, " ".join(terms)),
        ):
            report = active.get(row["report_id"])
            if report:
                seeds.setdefault(report["ticker"], dict(report, quote=row["quote"]))
        return seeds

    def search(self, query, hops=3, as_of="9999-12-31", direction="any", minimum=1):
        db = store.connect(self.path)
        try:
            db.execute("BEGIN")
            version = db.execute("SELECT version FROM graph_state").fetchone()[0]
            view = self.view(db, version, as_of)
            seeds = self.seeds(db, query, view)
        finally:
            db.close()
        active, adjacency, count = view
        # Keep a bounded beam per depth. Never revisit a node in the same path.
        frontier = [
            (1 / (1 + i * 0.1), (t,), []) for i, t in enumerate(seeds) if t in adjacency
        ][:25]
        best = {}
        excluded = set(seeds)
        for depth in range(1, hops + 1):
            candidates = []
            for score, path, trail in frontier:
                node = path[-1]
                for dest, edge in adjacency[node]:
                    if dest in path:
                        continue
                    kind = edge["kind"]
                    if direction != "any":
                        forward = (node == edge["ticker"]) == (direction == "upstream")
                        if kind not in (UPSTREAM if forward else DOWNSTREAM):
                            continue
                    weight = 0.85 if kind in UPSTREAM | DOWNSTREAM else 0.7
                    if depth > 1:
                        weight /= 1 + math.log2(len(adjacency[node])) / 4
                    step = dict(edge, start=node, end=dest)
                    candidates.append((score * weight, path + (dest,), trail + [step]))
            candidates.sort(key=lambda item: (-item[0], item[1]))
            if depth < minimum:
                excluded.update(path[-1] for _, path, _ in candidates)
            frontier = candidates[:200]
            for score, path, trail in frontier:
                dest = path[-1]
                if dest in excluded or (dest in best and best[dest]["score"] >= score):
                    continue
                best[dest] = dict(
                    ticker=dest,
                    score=score,
                    path=path,
                    seed=seeds[path[0]],
                    steps=trail,
                )
        results = sorted(best.values(), key=lambda r: (-r["score"], r["ticker"]))
        return dict(
            results=results[:40],
            matches=len(seeds),
            reports=len(active),
            passages=count,
            relationships=sum(map(len, adjacency.values())) // 2,
            latest=max((r["period"] for r in active.values()), default=None),
        )


if __name__ == "__main__":
    from contextlib import closing

    store.DB.parent.mkdir(exist_ok=True)
    with closing(store.connect()) as db:
        bootstrap(db)
        print(
            db.execute("SELECT count(*) FROM report").fetchone()[0], "reports indexed"
        )
