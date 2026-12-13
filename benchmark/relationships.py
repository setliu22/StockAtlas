"""Reproducible retrieval diagnostic over the packaged filings, independent of local updates."""

import statistics
import tempfile
from contextlib import closing
from pathlib import Path
from time import perf_counter

from pipeline import relationships, store

# Development examples checked against the named disclosures. Other paths may be valid.
CASES = {
    "companies that indirectly benefit from increasing nuclear energy demand": [
        "CEG MSFT",
        "CEG META",
        "CEG MSFT CRDO",
        "CEG MSFT WDAY",
    ],
    "SMCI": ["SMCI NVDA", "SMCI NVDA INTC", "SMCI NVDA OSS"],
    "LUV": ["LUV BA", "LUV BA HXL", "LUV BA ATRO"],
    "SNDX": ["SNDX INCY", "SNDX INCY LLY", "SNDX INCY AGEN INKT"],
    "AAPL": ["AAPL AMKR", "AAPL IDCC GOOGL", "AAPL IDCC GOOGL ADT"],
    "PEP": ["PEP WMT", "PEP WMT CL", "PEP WMT KHC"],
    "OSS": ["OSS NVDA", "OSS NVDA SMCI RBRK"],
}


def evaluate(graph, hops):
    durations = []
    recalls = []
    graph.search("CEG")  # Warm the date-specific adjacency cache once.
    for q, paths in CASES.items():
        for run in range(10):
            start = perf_counter()
            hits = graph.search(q, hops=hops)["results"]
            durations.append(1000 * (perf_counter() - start))
            if run == 0:
                top = {" ".join(hit["path"]) for hit in hits[:5]}
                recalls.append(len(top.intersection(paths)) / len(paths))
            for hit in hits:
                for edge in hit["steps"]:
                    if not edge["name"] or edge["name"] not in edge["quote"]:
                        raise ValueError("Missing counterparty evidence")
    return dict(
        recall=statistics.mean(recalls),
        median=statistics.median(durations),
        p95=statistics.quantiles(durations, n=100, method="inclusive")[94],
    )


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "benchmark.db"
        with closing(store.connect(path)) as db:
            relationships.bootstrap(db)
        companies = {
            c["ticker"]: dict(c, aliases=" ".join(c["aliases"]))
            for c in store.records().values()
        }
        graph = relationships.Graph(path, companies)
        print(
            f"{len(CASES)} development queries, {sum(map(len, CASES.values()))} expected paths"
        )
        for depth in (1, 2, 3):
            result = evaluate(graph, depth)
            print(
                f"{depth} step limit, mean path recall@5 {result['recall']:.3f}, "
                f"median {result['median']:.2f} ms, p95 {result['p95']:.2f} ms"
            )
