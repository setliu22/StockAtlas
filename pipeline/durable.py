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

from pipeline import relationships, store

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


def pull(path, url, *, coverage_only=False):
    """Fetch deltas only. Advance the cursor in the same transaction as each index batch."""
    total = 0
    cursor_table = "coverage_cursor" if coverage_only else "sync_cursor"
    with closing(store.connect(path)) as db, connect(url) as pg:
        db.execute(
            f"CREATE TABLE IF NOT EXISTS {cursor_table}(id INTEGER PRIMARY KEY CHECK(id=1), seq INTEGER NOT NULL)"
        )
        db.execute("""
            CREATE TABLE IF NOT EXISTS live_filing(
                seq INTEGER PRIMARY KEY, payload TEXT NOT NULL
            )
        """)
        while True:
            cursor = db.execute(
                f"SELECT COALESCE(MAX(seq),0) FROM {cursor_table}"
            ).fetchone()[0]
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
                db.execute("BEGIN IMMEDIATE")
                for seq, row in batch:
                    if coverage_only:
                        db.execute(
                            "INSERT OR IGNORE INTO live_filing VALUES(?,?)",
                            (seq, json.dumps(row)),
                        )
                    else:
                        relationships.put(db, row)
                    total += 1
                db.execute(
                    f"""INSERT INTO {cursor_table} VALUES(1,?)
                    ON CONFLICT(id) DO UPDATE SET seq=max(seq,excluded.seq)""",
                    (batch[-1][0],),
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

    def check(self):
        if not self.url or self.next_check > time.monotonic():
            return self.status
        if not self.lock.acquire(blocking=False):
            return self.status
        try:
            if self.next_check <= time.monotonic():
                try:
                    self.sync(self.path, self.url)
                except Exception as exc:
                    # Never log database connection details.
                    LOG.warning(
                        "Index sync unavailable (%s), serving cached data",
                        type(exc).__name__,
                    )
                    self.status = "cached"
                    self.next_check = time.monotonic() + 900
                else:
                    self.status = "synced"
                    self.next_check = time.monotonic() + 3600
            return self.status
        finally:
            self.lock.release()


if __name__ == "__main__":
    print(seed(os.environ["ATLAS_OWNER_URL"]), "packaged reports added")
