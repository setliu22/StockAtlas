"""Append-only disclosure history in Postgres, with a reconstructible SQLite search index."""

import gzip
import json
import logging
import os
import threading
import time
from contextlib import closing
from pathlib import Path

import certifi
import psycopg
from psycopg.types.json import Jsonb

from pipeline import coverage, relationships, store

INSERT = """
INSERT INTO stockatlas.filings (accession, cik, filed, payload)
VALUES (%s, %s, %s, %s) ON CONFLICT (accession) DO NOTHING
"""
LOCK = 176482317
LOG = logging.getLogger(__name__)


def connect(url):
    # The binary libpq wheel can lack a system CA path on hosted Linux runners.
    options = psycopg.conninfo.conninfo_to_dict(url)
    if options.get("sslrootcert") == "system":
        options.update(sslrootcert=certifi.where(), sslmode="verify-full")
    return psycopg.connect(connect_timeout=8, prepare_threshold=None, **options)


def values(row):
    accession = row["url"].split("/")[-2]
    return accession, row["cik"], row["date"], Jsonb(row)


def seed(url, snapshot=relationships.SNAPSHOT):
    """Owner-only initialization. Imported mirror data already exists on Render."""
    with connect(url) as pg:
        pg.execute(Path(__file__).with_name("filings.sql").read_text())
        pg.execute(Path(__file__).with_name("listings.sql").read_text())
        pg.execute("SELECT pg_advisory_xact_lock(%s)", (LOCK,))
        pg.execute(
            "CREATE TEMP TABLE initial (accession text, cik text, filed date, payload jsonb) ON COMMIT DROP"
        )
        with (
            pg.cursor().copy("COPY initial FROM STDIN") as copy,
            gzip.open(snapshot, "rt") as records,
        ):
            for line in records:
                copy.write_row(values(json.loads(line)))
        return pg.execute("""
            INSERT INTO stockatlas.filings (accession, cik, filed, payload, origin)
            SELECT accession, cik, filed, payload, 'mirror' FROM initial
            ON CONFLICT (accession) DO NOTHING
        """).rowcount


def append(url, rows):
    if not rows:
        return 0
    with connect(url) as pg:
        # Serialize writers before assigning sequence IDs, so a reader cannot skip a late commit.
        pg.execute("SELECT pg_advisory_xact_lock(%s)", (LOCK,))
        with pg.cursor() as cur:
            cur.executemany(INSERT, [values(row) for row in rows])
            return cur.rowcount


def add_listings(url, rows):
    if not rows:
        return 0
    with connect(url) as pg:
        pg.execute("SELECT pg_advisory_xact_lock(%s)", (LOCK,))
        with pg.cursor() as cur:
            cur.executemany(
                """
                INSERT INTO stockatlas.issuers(cik,ticker,name,exchange,sic_code,sic)
                VALUES (%(cik)s,%(ticker)s,%(name)s,%(exchange)s,%(sicCode)s,%(sic)s)
                ON CONFLICT DO NOTHING
                """,
                rows,
            )
            return cur.rowcount


def listings(url, since=0):
    with connect(url) as pg:
        data = pg.execute(
            """
            SELECT seq,cik,ticker,name,exchange,sic_code,sic,added_at::date
            FROM stockatlas.issuers WHERE seq > %s ORDER BY seq
            """,
            (since,),
        ).fetchall()
    return [
        dict(
            seq=seq,
            cik=cik,
            ticker=ticker,
            name=name,
            exchange=exchange,
            sicCode=code,
            sic=sic,
            added=added.isoformat(),
        )
        for seq, cik, ticker, name, exchange, code, sic, added in data
    ]


def cached_listings(db):
    db.execute(
        "CREATE TABLE IF NOT EXISTS issuer_cache(seq INTEGER PRIMARY KEY, payload TEXT NOT NULL)"
    )
    return [
        json.loads(r[0])
        for r in db.execute("SELECT payload FROM issuer_cache ORDER BY seq")
    ]


def pull_listings(path, url):
    with closing(store.connect(path)) as db:
        cursor = db.execute("SELECT COALESCE(MAX(seq),0) FROM issuer_cache").fetchone()[
            0
        ]
        rows = listings(url, cursor)
        if rows:
            with db:
                db.executemany(
                    "INSERT OR IGNORE INTO issuer_cache VALUES(?,?)",
                    [(r["seq"], json.dumps(r)) for r in rows],
                )
            return rows[-1]["seq"]
        return cursor


def pull(path, url):
    """Fetch each SEC filing once for both local views."""
    total = 0
    with closing(store.connect(path)) as db, connect(url) as pg:
        cursor = coverage.latest_seq(db)
        while True:
            batch = pg.execute(
                """
                SELECT seq,payload FROM stockatlas.filings
                WHERE origin='sec' AND seq > %s ORDER BY seq LIMIT 250
                """,
                (cursor,),
            ).fetchall()
            if not batch:
                return total
            with db:
                db.executemany(
                    "INSERT OR IGNORE INTO live_filing VALUES(?,?)",
                    [(seq, json.dumps(report)) for seq, report in batch],
                )
            cursor = batch[-1][0]
            total += len(batch)


def project_relationships(path):
    """Build relationship postings from local reports when the graph needs them."""
    with closing(store.connect(path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "CREATE TABLE IF NOT EXISTS sync_cursor(id INTEGER PRIMARY KEY CHECK(id=1), seq INTEGER NOT NULL)"
        )
        changes = db.execute(
            "SELECT seq,payload FROM live_filing WHERE seq > COALESCE((SELECT seq FROM sync_cursor),0) ORDER BY seq"
        )
        last = None
        for last, payload in changes:
            relationships.put(db, json.loads(payload))
        if last is not None:
            db.execute(
                "INSERT INTO sync_cursor VALUES(1,?) ON CONFLICT(id) DO UPDATE SET seq=excluded.seq",
                (last,),
            )


class Replica:
    """Refresh on demand at most hourly per worker. Keep serving the last good index on failure."""

    def __init__(self, path, url, sync=None):
        self.sync = sync or pull
        self.path = path
        self.url = url
        self.lock = threading.Lock()
        self.next_check = 0
        self.status = "pending" if url else "packaged"

    def due(self):
        return self.url and self.next_check <= time.monotonic()

    def start(self):
        if self.due() and self.lock.acquire(blocking=False):
            threading.Thread(target=self._refresh, daemon=True).start()

    def check(self):
        if self.due() and self.lock.acquire(blocking=False):
            self._refresh()
        return self.status

    def _refresh(self):
        try:
            if not self.due():
                return
            self.status = "pending"
            self.sync(self.path, self.url)
        except Exception as exc:
            LOG.warning(
                "Index sync unavailable (%s), serving cached data",
                type(exc).__name__,
            )
            self.status = "cached"
            self.next_check = time.monotonic() + 900
        else:
            self.status = "synced"
            self.next_check = time.monotonic() + 3600
        finally:
            self.lock.release()


if __name__ == "__main__":
    print(seed(os.environ["ATLAS_OWNER_URL"]), "packaged reports added")
