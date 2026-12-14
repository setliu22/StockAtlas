"""Find readable business text in SEC annual filings and same-accession exhibits."""

import re
from urllib.parse import parse_qs, urljoin, urlsplit

from lxml import html
from lxml.etree import ParserError

import edgar
from pipeline import archive
from pipeline.extract import extract

AIF = re.compile(r"annual[\s_-]*(?:information|informatio)|aif", re.I)
DISCUSSION = re.compile(r"management.{0,4}\s*discussion|\bmda|slfmda", re.I)
REPORT = re.compile(r"^annual report(?: to shareholders)?(?:\b|$)", re.I)
UNRELATED = re.compile(
    r"certification|clawback|consent|incorporated by reference to", re.I
)


def same_accession(url, href):
    target = urlsplit(urljoin(url, href))
    if target.scheme != "https" or target.netloc != "www.sec.gov":
        return None
    if target.path in ("/ix", "/ixviewer/ix.html"):
        path = parse_qs(target.query).get("doc", [""])[0]
    else:
        path = target.path
    base = urlsplit(url).path.rsplit("/", 1)[0] + "/"
    if path.startswith(base) and re.fullmatch(
        r"[\w.-]+\.html?", path[len(base) :], re.I
    ):
        return "https://www.sec.gov" + path
    return None


def exhibits(document, url, *, index=False, unlabeled=False):
    tree = html.fromstring(document)
    links = tree.xpath(
        '//table[contains(@summary,"Document Format")]//tr[td[starts-with(normalize-space(.),"EX-")]]//a[@href]'
        if index
        else "//a[@href]"
    )
    matches = {}
    for link in links:
        target = same_accession(url, link.get("href"))
        if not target or target == url:
            continue
        label = " ".join(link.text_content().split())
        if index:
            cells = link.xpath("ancestor::tr[1]/td[2]")
            if cells:
                label = " ".join(cells[0].text_content().split()) + " " + label
        signal = label + " " + target.rsplit("/", 1)[-1]
        if UNRELATED.search(signal):
            continue
        if AIF.search(signal):
            priority = 0
        elif REPORT.search(label):
            priority = 1
        elif DISCUSSION.search(signal):
            priority = 2
        elif unlabeled and link.xpath(
            'ancestor::tr[1]/td[starts-with(normalize-space(.),"EX-99")]'
        ):
            priority = 3
        else:
            continue
        matches[target] = min(priority, matches.get(target, priority))
    return sorted(matches, key=matches.__getitem__)


def read(client, cik, meta):
    url = meta["url"]
    primary = client.get(url)
    if meta["form"] != "40-F":
        return archive.parse_document(
            primary.decode("utf-8", "replace"), cik, url, meta["date"]
        )

    first_readable = None
    seen = set()

    def try_sources(sources, *, check_heading=False):
        nonlocal first_readable
        for source in sources[:6]:
            if source in seen:
                continue
            seen.add(source)
            try:
                data = primary if source == url else client.get(source)
                if check_heading:
                    heading = " ".join(html.fromstring(data).text_content().split())[
                        :700
                    ]
                    if not re.search(
                        r"annual information form|annual report to shareholders|management.{0,4}\s*discussion",
                        heading,
                        re.I,
                    ):
                        continue
                row = archive.parse_document(
                    data.decode("utf-8", "replace"), cik, source, meta["date"]
                )
            except (ValueError, ParserError, edgar.EdgarError):
                continue
            if first_readable is None:
                first_readable = row
            if extract(row["text"]):
                return row
        return None

    row = try_sources(exhibits(primary, url) + [url])
    if row:
        return row
    index_url = url.rsplit("/", 1)[0] + "/" + meta["accession"] + "-index.htm"
    try:
        index_doc = client.get(index_url)
        index_sources = exhibits(index_doc, url, index=True)
        unlabeled_sources = exhibits(index_doc, url, index=True, unlabeled=True)
    except (ParserError, edgar.EdgarError):
        index_sources = unlabeled_sources = []
    row = try_sources(index_sources) or try_sources(
        [source for source in unlabeled_sources if source not in seen][:4],
        check_heading=True,
    )
    if row or first_readable:
        return row or first_readable
    raise ValueError(
        "Insufficient readable business text in 40-F or its annual exhibits"
    )


def record(row):
    return dict(cik=row["cik"], date=row["date"], url=row["url"], mentions=extract(row["text"]))
