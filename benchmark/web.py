"""Expanded retrieval diagnostic. Run with python3 -m benchmark.web."""

import json
import statistics
import tempfile
from collections import Counter
from copy import copy
from math import log
from pathlib import Path
from time import perf_counter

import numpy as np

from pipeline.classification import BY_SIC
from pipeline.peers import PeerIndex
from pipeline.store import ROOT
from server import Atlas


def evaluate(atlas, mode, labels):
    latency = []
    recalls = []
    for q, grades in labels:
        start = perf_counter()
        results = atlas.search(q, mode)
        latency.append(1000 * (perf_counter() - start))
        if grades:
            anchors = {t for t, g in grades.items() if g == max(grades.values())}
            recalls.append(
                len(anchors.intersection(r["ticker"] for r in results[:5]))
                / len(anchors)
            )
        else:
            print(f"  {q}: {len(results)} candidates")
    print(
        f"{mode}: top-grade anchor recall@5 {statistics.mean(recalls):.3f}, median {statistics.median(latency):.1f} ms"
    )


def validate_peers(atlas):
    """Hide specialty labels, then test recovery within the labeled sample."""
    if atlas.matrix is None:
        return
    labels = {
        t: c["subindustry"]
        for t, c in atlas.companies.items()
        if c["topics"] and c["subindustry"]
    }
    sizes = Counter(labels.values())
    # Rebuild industries from SIC alone so specialty-derived groups cannot leak labels.
    blind = copy(atlas)
    blind.companies = {
        t: dict(c, subindustry="", industry=BY_SIC.get(c["sicCode"], ""))
        for t, c in atlas.companies.items()
    }
    index = PeerIndex(blind)
    results = {k: [] for k in ("classification", "language", "combined")}
    for t, label in labels.items():
        if sizes[label] < 2:
            continue
        a = atlas.companies[t]

        def cap_gap(other, a=a):
            cap = atlas.companies[other]["cap"]
            return abs(log(cap / a["cap"])) if cap and a["cap"] else float("inf")

        rows = [r for r in index.rank(t) if r["ticker"] in labels]
        industry = sorted(
            (r for r in rows if r["classification"]),
            key=lambda r: (-r["classification"], cap_gap(r["ticker"]), r["ticker"]),
        )
        cosine = index.vectors @ index.vectors[index.positions[t]]
        nearest = sorted(
            (x for x in labels if x != t),
            key=lambda x: (-cosine[index.positions[x]], x),
        )
        for method, ranked in (
            ("classification", [r["ticker"] for r in industry]),
            ("language", nearest),
            ("combined", [r["ticker"] for r in rows]),
        ):
            hits = sum(labels[x] == label for x in ranked[:5])
            results[method].append(hits / min(5, sizes[label] - 1))
    for method, values in results.items():
        if values:
            print(
                f"Peers {method}: mean fraction of attainable same-specialty hits at 5 = {np.mean(values):.3f} ({len(values)} queries)"
            )


if __name__ == "__main__":
    labels = json.loads((ROOT / "benchmark/queries.json").read_text())
    with tempfile.TemporaryDirectory() as folder:
        atlas = Atlas(Path(folder) / "bench.db")
        print(
            len(atlas.companies),
            "issuers. Original labels are incomplete for this corpus.",
        )
        validate_peers(atlas)
        for mode in ("keyword", "meaning", "hybrid"):
            if mode != "keyword" and not atlas.live:
                print("Semantic mode unavailable")
                break
            atlas.dense.cache_clear()
            evaluate(atlas, mode, labels)
