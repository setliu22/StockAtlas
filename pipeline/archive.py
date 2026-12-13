"""Fetch partial 10-Ks from a pinned public mirror. Cache by accession, never by ticker."""

import concurrent.futures
import csv
import json
import re
import threading
import time
from datetime import datetime
from pathlib import Path

import requests
from lxml import html

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache"
SRC = "juand-r/ai-sec-10k-filings-since-2020"
REV = "6f9d160c13a458decdf5d0ea80715e21db1109c0"
lock = threading.Lock()
last = 0.0


def get(url, limit=10000000):
    global last
    for attempt in range(4):
        with lock:
            time.sleep(max(0, last + 0.22 - time.monotonic()))
            last = time.monotonic()
        try:
            with requests.get(
                url, headers={"Range": f"bytes=0-{limit - 1}"}, stream=True, timeout=45
            ) as response:
                if response.status_code == 429:
                    time.sleep(min(120, int(response.headers.get("Retry-After", "30"))))
                    continue
                response.raise_for_status()
                return response.raw.read(limit, decode_content=True)
        except requests.RequestException:
            if attempt == 3:
                raise
            time.sleep(2**attempt)
    raise ValueError("Archive busy")


def companies():
    with (ROOT / "pipeline/companies.csv").open() as f:
        return {str(int(row["CIK"])): row for row in csv.DictReader(f)}


def sources():
    CACHE.mkdir(exist_ok=True)
    meta = CACHE / "meta.json"
    if not meta.exists():
        meta.write_bytes(
            get(f"https://huggingface.co/api/datasets/{SRC}/revision/{REV}", 20000000)
        )
    info = json.loads(meta.read_text())
    if info["sha"] != REV:
        raise ValueError("Unexpected mirror revision")
    paths = {}
    for entry in info["siblings"]:
        path = entry["rfilename"]
        match = re.search(
            r"/(\d{10})/10-K/(\d{10}-(\d{2})-\d{6})/full-submission.txt$", path
        )
        if match:
            cik, accession, year = match.groups()
            if int(year) >= 24:
                paths.setdefault(str(int(cik)), []).append((year, accession, path))
    return paths


def parse(raw, cik, accession):
    header, doc = raw.split("<DOCUMENT>", 1)
    if (
        not re.search(r"CENTRAL INDEX KEY:\s*0*" + cik + r"\b", header)
        or accession not in header
    ):
        raise ValueError("Identity mismatch")
    if not re.search(r"<TYPE>10-K\s", doc[:500]):
        raise ValueError("Unexpected primary form")
    filename = re.search(r"<FILENAME>([\w.-]+\.htm[l]?)\s", doc[:500], re.I)[1]
    date = datetime.strptime(
        re.search(r"FILED AS OF DATE:\s*(\d+)", header)[1], "%Y%m%d"
    ).date()
    url = f"https://www.sec.gov/Archives/edgar/data/{cik}/{accession.replace('-', '')}/{filename}"
    return parse_document(doc.split("<TEXT>", 1)[1].split("</DOCUMENT>", 1)[0], cik, url, date)


def parse_document(document, cik, url, date):
    tree = html.fromstring(
        document
        .replace("<?xml version='1.0' encoding='UTF-8'?>", "")
        .encode("utf8"),
        parser=html.HTMLParser(encoding="utf8"),
    )
    for node in list(tree.iter()):
        if (
            node.tag in ("script", "style", "head", "ix:header", "ix:hidden")
            or "display:none" in (node.get("style") or "").replace(" ", "").lower()
        ):
            node.drop_tree()
        elif node.tag in ("p", "div", "br", "tr", "td", "li", "h1", "h2", "h3"):
            node.tail = " " + (node.tail or "")
            node.text = " " + (node.text or "")
    text = " ".join(tree.text_content().split())
    starts = list(
        re.finditer(r"\bitem\s*1\b[\s.:–—-]*(?:our\s+)?business\b", text, re.I)
    )
    for start in starts:
        body = text[start.end() :]
        for boundary in re.finditer(
            r"\bitem\s*1\s*a\b[\s.:–—-]*risk factors", body, re.I
        ):
            prefix = body[: boundary.start()].rstrip()
            if re.search(r"(?:see|in|to|under|part i,?|[“(\x22])$", prefix, re.I):
                continue
            body = prefix
            break
        if len(body) > 1000 and not re.search(r"\bItem\s*2\b", body[:500], re.I):
            return dict(cik=cik, url=url, date=str(date), text=body[:80000].strip())
    # Some issuers (e.g. Intel) use a cross-reference index in lieu of Item 1.
    # Keep an early filing window. Downstream tags only assert a mention.
    if len(text) < 35000:
        raise ValueError("Insufficient visible filing text")
    return dict(cik=cik, url=url, date=str(date), text=text[8000:65000].strip())


def collect(item):
    cik, (_, accession, path) = item
    dst = CACHE / (accession + ".json")
    if dst.exists():
        cached = json.loads(dst.read_text())
        if cached["cik"] == cik and cached["text"]:
            return
    try:
        for limit in (1000000, 3000000):
            raw = get(
                f"https://huggingface.co/datasets/{SRC}/resolve/{REV}/{path}", limit
            )
            try:
                row = parse(raw.decode("utf8", "replace"), cik, accession)
                tmp = dst.with_suffix(".tmp")
                tmp.write_text(json.dumps(row, ensure_ascii=False))
                tmp.replace(dst)
                return
            except ValueError:
                if limit == 3000000:
                    raise
    except Exception as e:
        print(cik, accession, str(e)[:140], flush=True)
        return accession


if __name__ == "__main__":
    paths = sources()
    ids = list(companies())
    ids += [
        str(int(c["activities"][0]["url"].split("/")[6]))
        for c in json.loads((ROOT / "data.json").read_text())
    ]
    ids = list(dict.fromkeys(ids))
    jobs = [(c, max(paths[c])) for c in ids if c in paths]
    print(len(jobs), "eligible issuers", flush=True)
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        failed = [x for x in pool.map(collect, jobs) if x]
    if failed:
        raise SystemExit(f"{len(failed)} failures. Run again before extracting.")
    manifest = [accession for _, (_, accession, _) in jobs]
    (CACHE / "filings.json").write_text(json.dumps(manifest))
