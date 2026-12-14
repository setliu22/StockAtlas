"""StockAtlas local web service. Start with python3 server.py."""

import atexit
import heapq
import math
import os
import re
from collections import defaultdict
from contextlib import closing
from datetime import date
from functools import lru_cache

import numpy as np
from flask import Flask, abort, g, jsonify, request, send_from_directory
from werkzeug.local import LocalProxy

from pipeline import (
    coverage,
    durable,
    listings,
    network,
    relationships,
    semantic,
    store,
)
from pipeline.peers import PeerIndex


class Atlas:
    def __init__(self, path, previous=None):
        self.path = path
        db = store.connect(path)
        try:
            rows = store.records()
            listings.merge(rows, listings.packaged())
            additions = durable.cached_listings(db)
            self.listing_seq = additions[-1]["seq"] if additions else 0
            listings.merge(rows, additions)
            self.filing_seq = coverage.attach(rows, db)
            store.sync(db, rows)
            relationships.bootstrap(db)
            self.market = {
                k: v for k, v in store.market_snapshot().items() if k != "companies"
            }
            self.market["addedCompanies"] = sum(
                bool(r.get("added")) for r in rows.values()
            )
            self.by_cik = {cik: r["ticker"] for cik, r in rows.items()}
            self.evidence = defaultdict(list)
            self.companies = {}
            for c in db.execute(
                "SELECT cik,ticker,name,sector,industry,aliases,location FROM company ORDER BY ticker"
            ):
                self.companies[c["ticker"]] = dict(
                    c,
                    **{
                        k: rows[c["cik"]].get(k, None if k == "cap" else "")
                        for k in (
                            "subindustry",
                            "sic",
                            "sicCode",
                            "added",
                            "classificationSource",
                            "classificationUrl",
                            "country",
                            "cap",
                            "exchange",
                        )
                    },
                    logo=(store.ROOT / "web/logos" / (c["ticker"] + ".png")).exists(),
                    topics=[],
                    filings=[],
                )
            for f in db.execute("SELECT * FROM filing ORDER BY period"):
                self.companies[f["ticker"]]["filings"].append(dict(f))
            self.edges = {}
            self.members = defaultdict(dict)
            self.by_ticker = defaultdict(dict)
            for r in db.execute(
                "SELECT * FROM edges ORDER BY role='mentions',period DESC,hits DESC,id"
            ):
                t, k = r["ticker"], r["topic"]
                self.edges[r["id"]] = dict(r)
                self.evidence[t].append(self.edges[r["id"]])
                self.members[k].setdefault(t, r["id"])
                self.by_ticker[t].setdefault(k, r["id"])
            for t, c in self.companies.items():
                c["topics"] = list(self.by_ticker[t])
        finally:
            db.close()
        self.identities = defaultdict(list)
        for t, c in self.companies.items():
            name = c["name"].upper()
            short = re.sub(
                r"[, ]+(?:INC\.?|CORPORATION|CORP\.?|HOLDINGS|CO\.?)$", "", name
            )
            for term in {name, short, t, *c["aliases"].split()}:
                self.identities[term].append(t)
        self.relationships = relationships.Graph(path, self.companies)
        if previous is None:
            self.encoder = semantic.Encoder()
            atexit.register(self.encoder.close)
            self.vectors = semantic.load()
        else:
            self.encoder = previous.encoder
            self.vectors = previous.vectors
        texts = [semantic.key(store.passage(e)) for e in self.edges.values()]
        self.matrix = None
        if self.vectors:
            # Fresh excerpts participate in lexical and topic search immediately.
            blank = np.zeros_like(next(iter(self.vectors.values())))
            self.matrix = np.stack([self.vectors.get(k, blank) for k in texts])
        self.ids = list(self.edges)
        self.live = bool(self.matrix is not None and semantic.available())
        self.peers = PeerIndex(self)
        self.dense = lru_cache(maxsize=96)(self._dense)

    def keyword(self, query, *, partial=True):
        words = re.findall(r"[\w]+", query.lower())
        skip = set(
            "which companies company who that from the a an are is in indirectly benefit benefits increased demand for of and or to do does make makes".split()
        )
        terms = [w for w in dict.fromkeys(words) if w not in skip]
        if not terms:
            terms = words[:1]
        exact = query.upper()
        if exact == "AI":
            terms = ["artificial intelligence", "ai"]
        if exact == "GPU":
            terms = ["graphics processors", "gpu", "gpus"]
        matches = dict.fromkeys(self.identities.get(exact, []))
        if terms:
            clauses = ['"' + w + '"' + ("*" if len(w) > 2 else "") for w in terms[:20]]
            expressions = [" OR ".join(clauses)]
            if len(clauses) > 1 and exact not in ("AI", "GPU"):
                expressions = [" AND ".join(clauses)] + (expressions if partial else [])
            db = store.connect(self.path)
            try:
                for expr in expressions:
                    for row in db.execute(
                        """SELECT ticker,eid FROM search WHERE search MATCH ?
                        ORDER BY bm25(search,12,7,3,6,1),ticker,rowid""",
                        (expr,),
                    ):
                        # A concurrent refresh can add search rows before this request ends.
                        if row["ticker"] in self.companies and (
                            row["eid"] is None or row["eid"] in self.edges
                        ):
                            matches.setdefault(row["ticker"], row["eid"])
            finally:
                db.close()
        return matches

    def discover(self, query):
        # Retrieve through a different topic than the matching excerpt. Exclude
        # direct keyword matches so this list surfaces genuinely additional peers.
        direct = self.keyword(query)
        seeds = list(direct)[:5]
        if query.upper() in self.companies:
            seeds = [query.upper()]
        best = {}
        for rank, t in enumerate(seeds):
            seed = self.edges.get(direct[t])
            for k, a in self.by_ticker[t].items():
                if seed and k == seed["topic"]:
                    continue
                members = self.members[k]
                for peer, b in members.items():
                    if peer in direct:
                        continue
                    if any(
                        self.edges[x]["role"] == "mentions"
                        and self.edges[x]["hits"] < 2
                        for x in (a, b)
                    ):
                        continue
                    penalty = sum(self.edges[x]["role"] == "mentions" for x in (a, b))
                    cost = (
                        (1 + rank / 5) * (1 + penalty / 2) * math.log2(1 + len(members))
                    )
                    if peer not in best or cost < best[peer][0]:
                        best[peer] = (
                            cost,
                            dict(
                                ticker=peer,
                                seed=seed,
                                via=t,
                                topic=k,
                                edges=[self.edges[a], self.edges[b]],
                            ),
                        )
        return [
            row
            for _, row in sorted(
                best.values(), key=lambda item: (item[0], item[1]["ticker"])
            )
        ]

    def _dense(self, query):
        if not self.live:
            raise RuntimeError(
                "Rebuild the semantic index with python3 -m pipeline.store --embed"
            )
        scores = self.matrix @ self.encoder.encode(query)
        hits = {}
        cutoff = max(0.48, scores.max() - 0.13)
        for idx in np.argsort(-scores, kind="stable"):
            if scores[idx] < cutoff or len(hits) >= 100:
                break
            eid = self.ids[idx]
            hits.setdefault(self.edges[eid]["ticker"], eid)
        return hits

    def search(self, query, mode):
        automatic = mode == "auto"
        exact = query.upper()
        identities = self.identities.get(exact, ())
        if automatic and identities:
            return [
                dict(ticker=t, match=None, kind="keyword")
                for t in sorted(identities, key=lambda t: t != exact)
            ]
        lexical = self.keyword(query, partial=not automatic) if mode != "meaning" else {}
        dense = {}
        phrase = automatic and len(re.findall(r"[\w]+", query)) > 1
        if mode == "meaning" or (mode == "hybrid" and not identities):
            dense = self.dense(query)
        elif phrase:
            if self.live:
                try:
                    dense = self.dense(query)
                except (RuntimeError, OSError, ValueError):
                    pass
            if not lexical and not dense:
                lexical = self.keyword(query)
        scores = defaultdict(float)
        for ranking in (lexical, dense):
            for i, t in enumerate(ranking):
                scores[t] += 1 / (61 + i)
        return [
            dict(
                ticker=t,
                match=self.edges.get(lexical.get(t) or dense.get(t)),
                kind="keyword" if t in lexical else "meaning",
            )
            for t in sorted(scores, key=lambda t: (t != query.upper(), -scores[t], t))
        ]

    def path_between(self, start, end, reviewed=False):
        # Bipartite Dijkstra. Expanding a topic once avoids materializing issuer cliques.
        # Entering a popular topic costs more, as do unreviewed mentions at either end.
        frontier = [(0, 0, start, ())]
        seen = set()
        while frontier:
            cost, kind, node, chain = heapq.heappop(frontier)
            if (kind, node) in seen:
                continue
            seen.add((kind, node))
            if kind == 0 and node == end:
                return [self.edges[i] for i in chain]
            links = self.members[node] if kind else self.by_ticker[node]
            for other, eid in links.items():
                mention = self.edges[eid]["role"] == "mentions"
                if (mention and (reviewed or self.edges[eid]["hits"] < 2)) or (
                    1 - kind,
                    other,
                ) in seen:
                    continue
                weight = (
                    1
                    + int(mention)
                    + (0 if kind else math.log2(len(self.members[other])))
                )
                heapq.heappush(
                    frontier, (cost + weight, 1 - kind, other, chain + (eid,))
                )
        return []


def create_app(path=store.DB):
    path.parent.mkdir(parents=True, exist_ok=True)
    current = Atlas(path)
    if current.filing_seq:
        durable.project_relationships(path)
    reader = os.environ.get("ATLAS_READER_URL")

    def update_directory(path, url):
        nonlocal current
        listing_seq = durable.pull_listings(path, url)
        durable.pull(path, url)
        durable.project_relationships(path)
        with closing(store.connect(path)) as db:
            filing_seq = coverage.latest_seq(db)
        if listing_seq > current.listing_seq or filing_seq > current.filing_seq:
            # Publish the index as one unit. In-flight requests retain their original view.
            current = Atlas(path, current)

    directory = durable.Replica(path, reader, update_directory)
    atlas = LocalProxy(lambda: g.atlas)
    app = Flask(__name__, static_folder="web", static_url_path="/assets")
    app.config["MAX_CONTENT_LENGTH"] = 4096
    app.extensions["directory_sync"] = directory

    @app.before_request
    def select_directory():
        if request.path.startswith("/api/"):
            directory.start()
            g.atlas = current

    @app.after_request
    def headers(r):
        r.headers["X-Content-Type-Options"] = "nosniff"
        r.headers["Content-Security-Policy"] = (
            "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-src https://www.tradingview-widget.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
        )
        return r

    @app.get("/")
    def index():
        return send_from_directory(app.static_folder, "index.html")

    @app.get("/api/catalog")
    def catalog():
        return jsonify(
            companies=list(atlas.companies.values()),
            semantic=atlas.live,
            vectors=atlas.matrix is not None,
            **atlas.market,
            sync=directory.status,
            filings=sum(len(c["filings"]) for c in atlas.companies.values()),
            evidence=len(atlas.edges),
            reviewed=sum(r["role"] != "mentions" for r in atlas.edges.values()),
            topics={k: len(v) for k, v in atlas.members.items()},
        )

    @app.get("/api/company/<ticker>")
    def company(ticker):
        if ticker not in atlas.companies:
            abort(404)
        return jsonify(
            company=atlas.companies[ticker],
            evidence=atlas.evidence[ticker],
        )

    @app.get("/api/search")
    def search():
        q = request.args.get("q", "").strip()
        mode = request.args.get("mode", "keyword")
        if mode not in ("auto", "keyword", "meaning", "hybrid") or not 1 <= len(q) <= 300:
            return jsonify(
                error="Enter a search of 1 to 300 characters and a valid search mode."
            ), 400
        try:
            return jsonify(atlas.search(q, mode))
        except (RuntimeError, OSError):
            return jsonify(
                error="Search by meaning is unavailable. Use keyword search or try again."
            ), 503

    @app.get("/healthz")
    def health():
        return jsonify(status="ok")

    @app.get("/api/relationships")
    def relationship_search():
        q = request.args.get("q", "").strip()
        hops = request.args.get("hops", "3")
        minimum = request.args.get("minimum", "1")
        direction = request.args.get("direction", "any")
        as_of = request.args.get("asOf", "9999-12-31")
        try:
            valid_date = date.fromisoformat(as_of).isoformat() == as_of
        except ValueError:
            valid_date = False
        if (
            not 1 <= len(q) <= 300
            or hops not in ("1", "2", "3")
            or minimum not in ("1", "2", "3")
            or minimum > hops
            or direction not in ("any", "upstream", "downstream")
            or not valid_date
        ):
            return jsonify(
                error="Check the search, date, direction and range of 1–3 steps."
            ), 400
        results = atlas.relationships.search(
            q, int(hops), as_of, direction, int(minimum)
        )
        return jsonify(**results, sync=directory.status)

    @app.get("/api/discover")
    def discover():
        q = request.args.get("q", "").strip()
        if not 1 <= len(q) <= 300:
            return jsonify(error="Enter a search of 1 to 300 characters."), 400
        return jsonify(atlas.discover(q))

    @app.get("/api/peers/<ticker>")
    def peers(ticker):
        if ticker not in atlas.companies:
            abort(404)
        return jsonify(atlas.peers.rank(ticker))

    @app.get("/api/path")
    def path_query():
        a, b = request.args.get("from"), request.args.get("to")
        if a not in atlas.companies or b not in atlas.companies or a == b:
            return jsonify(error="Choose two different companies."), 400
        return jsonify(
            edges=atlas.path_between(a, b, request.args.get("reviewed") == "1")
        )

    network.register(app, atlas)
    return app


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    create_app().run(host="127.0.0.1", port=args.port, debug=False)
