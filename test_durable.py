import gzip
import json
import os
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import Mock, patch

import edgar
from pipeline import durable, relationships, scheduled, store
from test_relationships import filing


class Discovery(unittest.TestCase):
    def test_rotation_overlap_and_quarter_boundary(self):
        companies = {str(i): {} for i in range(1, 99)}
        day = date(2026, 1, 1)
        client = Mock()
        client.get.return_value = b"1|Acme|10-K|2025-12-31|a.txt\n2|Beta|10-Q|2025-12-31|b.txt\n999|Other|10-K|2025-12-31|c.txt"
        result = scheduled.candidates(companies, client, day)
        self.assertEqual(result.count("1"), 1)
        self.assertNotIn("2", result)
        self.assertNotIn("999", result)
        self.assertIn(
            "2025/QTR4/master.20251231.idx", client.get.call_args_list[0].args[0]
        )
        client.get.side_effect = edgar.EdgarError("SEC returned HTTP 403")
        weekly = [
            cik
            for i in range(7)
            for cik in scheduled.candidates(companies, client, day + timedelta(days=i))
        ]
        self.assertCountEqual(weekly, companies.keys())

    @patch("pipeline.durable.pull")
    def test_replica_uses_cached_index_after_failure(self, pull):
        replica = durable.Replica("unused", "unused")
        pull.side_effect = [RuntimeError("unavailable"), 1]
        self.assertEqual(replica.check(), "cached")
        self.assertEqual(replica.check(), "cached")
        self.assertEqual(pull.call_count, 1)
        replica.next_check = 0
        self.assertEqual(replica.check(), "synced")
        self.assertEqual(replica.check(), "synced")
        self.assertEqual(pull.call_count, 2)
        self.assertEqual(durable.Replica("unused", None).check(), "packaged")


@unittest.skipUnless(os.environ.get("ATLAS_TEST_POSTGRES"), "Needs isolated Postgres")
class DurableStorage(unittest.TestCase):
    def test_replay_and_rebuild(self):
        url = os.environ["ATLAS_TEST_POSTGRES"]
        with durable.connect(url) as pg:
            self.assertEqual(
                pg.execute("SELECT current_database()").fetchone()[0], "stockatlas_test"
            )
            self.assertIsNone(
                pg.execute("SELECT to_regnamespace('stockatlas')").fetchone()[0]
            )
            pg.execute("CREATE ROLE atlas_reader")
            pg.execute("CREATE ROLE atlas_ingest")
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "atlas.db"
            snapshot = Path(tmp) / "seed.gz"
            original = filing("1", "We work closely with Bravo.", 2025)
            with gzip.open(snapshot, "wt") as out:
                out.write(json.dumps(original) + "\n")
            self.assertEqual(durable.seed(url, snapshot), 1)
            self.assertEqual(durable.seed(url, snapshot), 0)
            row = filing("1", "We depend on Delta.", 2026)
            self.assertEqual(durable.append(url, [row]), 1)
            self.assertEqual(durable.append(url, [row]), 0)
            for iteration in range(2):
                db = store.connect(path)
                relationships.bootstrap(db, snapshot)
                self.assertEqual(durable.pull(path, url), 1)
                self.assertEqual(durable.pull(path, url), 0)
                self.assertEqual(
                    db.execute("SELECT count(*) FROM report").fetchone()[0], 2
                )
                self.assertEqual(
                    db.execute("SELECT count(*) FROM relation").fetchone()[0], 2
                )
                db.close()
                path.unlink()
