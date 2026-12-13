"""Explainable company comparisons from classifications and indexed excerpts."""

from collections import defaultdict
from functools import lru_cache
from math import log, log1p

import numpy as np


def strength(edge):
    """Cap repetition to limit boilerplate and give reviewed excerpts extra weight."""
    return 1.25 if edge["role"] != "mentions" else min(1, log1p(edge["hits"]) / log(12))


def normalize(matrix):
    lengths = np.linalg.norm(matrix, axis=1, keepdims=True)
    return matrix / np.maximum(lengths, 1e-8)


class PeerIndex:
    fields = ("subindustry", "industry", "sic")

    def __init__(self, atlas):
        self.rank = lru_cache(maxsize=128)(self._rank)
        self.companies = atlas.companies
        self.positions = {t: i for i, t in enumerate(self.companies)}
        self.groups = defaultdict(set)
        self.terms = {}
        topics = {k: i for i, k in enumerate(atlas.members)}
        weights = np.zeros((len(self.positions), len(topics)), dtype=np.float32)
        count = sum(bool(c["topics"]) for c in self.companies.values())
        for t, c in self.companies.items():
            for field in self.fields:
                if c[field] and c[field] != "Unclassified":
                    self.groups[field, c[field]].add(t)
            terms = self.terms[t] = {}
            for k, eid in atlas.by_ticker[t].items():
                edge = atlas.edges[eid]
                rarity = log((1 + count) / (1 + len(atlas.members[k])))
                terms[k] = strength(edge) * min(3.2, rarity)
                weights[self.positions[t], topics[k]] = terms[k]
        self.topics = normalize(weights)
        self.vectors = None
        if atlas.matrix is not None:
            means = np.zeros(
                (len(self.positions), atlas.matrix.shape[1]), dtype=np.float32
            )
            sums = np.zeros((len(self.positions), 1), dtype=np.float32)
            for edge, vec in zip(atlas.edges.values(), atlas.matrix):
                if not vec.any():
                    continue
                t = edge["ticker"]
                i = self.positions[t]
                w = strength(edge)
                means[i] += vec * w
                sums[i] += w
            valid = sums[:, 0] > 0
            means[valid] /= sums[valid]
            means[valid] -= means[valid].mean(axis=0)
            self.vectors = normalize(means)

    def _rank(self, ticker):
        a = self.companies[ticker]
        i = self.positions[ticker]
        overlap = self.topics @ self.topics[i]
        semantic = (
            self.vectors @ self.vectors[i]
            if self.vectors is not None
            else np.zeros(len(overlap))
        )
        groups = {f: self.groups.get((f, a[f]), set()) for f in self.fields}
        possible = set.union(*groups.values())
        # Cross-industry candidates must clear both text and topic thresholds.
        possible.update(
            t
            for t, j in self.positions.items()
            if overlap[j] >= 0.35 and semantic[j] >= 0.35
        )
        possible.discard(ticker)
        result = []
        for t in possible:
            b = self.companies[t]
            j = self.positions[t]
            fields = [f for f, g in groups.items() if t in g]
            common = self.terms[ticker].keys() & self.terms[t].keys()
            shared = sorted(
                common, key=lambda k: (-self.terms[ticker][k] * self.terms[t][k], k)
            )
            if (
                not fields
                and sum(
                    min(self.terms[ticker][k], self.terms[t][k]) >= 1 for k in shared
                )
                < 2
            ):
                continue
            # Industry and SIC often track the same taxonomy. Do not add them as independent votes.
            classification = (
                min(50, 42 + 4 * (len(fields) - 1))
                if "subindustry" in fields
                else (
                    36
                    if "sic" in fields and "industry" in fields
                    else 24
                    if fields
                    else 0
                )
            )
            evidence = bool(a["topics"] and b["topics"])
            topic_score = round(
                25 * max(0, float(overlap[j])) * min(1, len(shared) / 2)
            )
            text_score = round(25 * max(0, float(semantic[j])))
            result.append(
                dict(
                    ticker=t,
                    score=classification + topic_score + text_score,
                    classification=classification,
                    topics=topic_score,
                    text=text_score,
                    fields=fields,
                    shared=shared,
                    evidence=evidence,
                )
            )

        def order(r):
            b = self.companies[r["ticker"]]
            distance = (
                abs(log(b["cap"] / a["cap"])) if a["cap"] and b["cap"] else float("inf")
            )
            return -r["score"], -len(r["fields"]), distance, r["ticker"]

        return sorted(result, key=order)
