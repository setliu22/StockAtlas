"""Build reproducible topic mentions, separately from reviewed claims in data.json."""

import csv
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# High-specificity phrase matches. A match says nothing about the issuer's role.
TOPICS = {
    "Artificial intelligence": r"artificial intelligence|generative AI|AI infrastructure|AI models?|machine learning",
    "Data centers": r"data[ -]?cent(?:er|re)s?",
    "Graphics processors": r"GPUs?|graphics processing units?",
    "Cloud computing": r"cloud (?:computing|services|infrastructure|platforms?|providers?)|public cloud",
    "Semiconductors": r"semiconductors?|integrated circuits?",
    "Networking": r"networking|ethernet|network infrastructure",
    "Robotics": r"robotics?|industrial automation",
    "Cybersecurity": r"cybersecurity (?:services|products|solutions)|cyber security solutions|network security|endpoint security",
    "Energy storage": r"energy storage|battery storage|lithium[ -]ion batteries",
    "Electric vehicles": r"electric vehicles?|EV charging",
    "Liquid cooling": r"liquid[ -]cool(?:ing|ed)",
    "Thermal management": r"thermal management|cooling systems?|air conditioning",
    "Power generation": r"power generation|electricity generation|generation of electricity",
    "Electric grid": r"electric (?:power )?(?:transmission|grid|distribution)|electrical grid|utility transmission",
    "Natural gas": r"natural gas",
    "Solar energy": r"solar (?:power|panels|energy|projects)|photovoltaic",
    "Wind energy": r"wind (?:power|turbines?|energy|farms?)",
    "Nuclear energy": r"nuclear (?:power|generation|plants?|fuel|energy)",
    "Oil production": r"crude oil|oil and gas",
    "Wireless networks": r"5G|wireless networks?|wireless communications?",
    "Mobile devices": r"smartphones?|mobile devices?",
    "Enterprise software": r"enterprise (?:software|applications)|software as a service|SaaS",
    "Digital advertising": r"online advertising|digital advertising|advertising (?:revenue|services)",
    "Streaming": r"streaming (?:video|services?|platforms?)|video streaming",
    "Gaming": r"gaming|video games?",
    "E-commerce": r"e[ -]?commerce|online retail",
    "Payment processing": r"payment processing|payment networks?|electronic payments?|card payments?",
    "Credit cards": r"credit cards?",
    "Mortgages": r"mortgage loans?|residential mortgages?|mortgage banking",
    "Asset management": r"asset management|investment management|wealth management",
    "Insurance": r"property and casualty|life insurance|insurance policies|insurance products|reinsurance",
    "Commercial lending": r"commercial (?:lending|loans?|banking)",
    "Health coverage": r"medicare|medicaid|health insurance",
    "Drug development": r"drug development|clinical trials?|drug candidates?|biopharmaceuticals?",
    "Oncology": r"oncology|cancer treatment",
    "Medical devices": r"medical devices?|surgical instruments?|diagnostic equipment",
    "Logistics": r"logistics services|freight|distribution centers?",
    "Industrial machinery": r"industrial equipment|heavy equipment|construction equipment|machinery",
    "Aerospace": r"aerospace|aircraft engines?|commercial aircraft",
    "Air travel": r"airlines?|air travel|passenger flights?",
    "Automotive": r"automotive|automobile manufacturers?",
    "Food & beverages": r"beverages?|packaged foods?|food products?",
    "Restaurants": r"restaurants?",
    "Retail stores": r"retail stores?|retail locations?|retail outlets?",
    "Real estate": r"real estate investment trust|commercial real estate|rental properties",
    "Construction": r"construction projects?|construction materials?|residential construction|building products?",
    "Packaging": r"packaging (?:products|solutions|materials)|corrugated packaging",
    "Travel & hospitality": r"hotels?|vacation rentals?|lodging",
    "DNA sequencing": r"DNA sequencing|genome sequencing|genomics",
    "Optical networks": r"optical networks?|optical fiber|fiber optic",
}
RULES = {k: re.compile(r"\b(?:" + v + r")\b", re.I) for k, v in TOPICS.items()}


def extract(text):
    matches = []
    for topic, regex in RULES.items():
        hits = list(regex.finditer(text))
        if not hits:
            continue
        hit = hits[0]
        start = max(0, hit.start() - 72)
        end = min(len(text), hit.end() + 85)
        if start:
            start = (
                text.index(" ", start, hit.start() + 1) + 1
                if " " in text[start : hit.start() + 1]
                else hit.start()
            )
        if end < len(text):
            end = max(hit.end(), text.rfind(" ", hit.end(), end))
        quote = text[start:end].strip()
        if len(quote) >= 24 and len(re.findall(r"[a-zA-Z]{3,}", quote)) >= 6:
            matches.append(dict(label=topic, quote=quote, hits=len(hits)))
    return sorted(matches, key=lambda x: -x["hits"])[:10]


def build():
    with (ROOT / "pipeline/companies.csv").open() as f:
        companies = {}
        for c in csv.DictReader(f):
            cik = str(int(c["CIK"]))
            if cik in companies:
                companies[cik]["aliases"].append(c["Symbol"])
                continue
            companies[cik] = dict(
                cik=cik,
                ticker=c["Symbol"],
                name=c["Security"],
                sector=c["GICS Sector"],
                industry=c["GICS Sub-Industry"],
                location=c["Headquarters Location"],
                aliases=[],
                filings=[],
            )
    for c in json.loads((ROOT / "data.json").read_text()):
        cik = str(int(c["activities"][0]["url"].split("/")[6]))
        row = companies.setdefault(
            cik,
            dict(
                cik=cik,
                sector="Industrials" if c["ticker"] == "MOD" else "Other",
                location="",
                aliases=[],
                filings=[],
                industry=c["industry"],
            ),
        )
        if "ticker" in row and row["ticker"] != c["ticker"]:
            raise ValueError("Conflicting tickers for " + cik)
        row.update(ticker=c["ticker"], name=c["name"])
    manifest = ROOT / ".cache/filings.json"
    if not manifest.exists():
        raise SystemExit(
            "Run python3 -m pipeline.archive before rebuilding the snapshot."
        )
    for accession in sorted(json.loads(manifest.read_text())):
        if not re.fullmatch(r"\d{10}-\d{2}-\d{6}", accession):
            raise ValueError("Unexpected accession")
        f = manifest.parent / (accession + ".json")
        r = json.loads(f.read_text())
        if r["cik"] in companies:
            companies[r["cik"]]["filings"].append(
                dict(url=r["url"], date=r["date"], mentions=extract(r["text"]))
            )
    rows = list(companies.values())
    print(
        len(rows),
        "issuers,",
        sum(len(c["filings"]) for c in rows),
        "archived reports,",
        sum(len(f["mentions"]) for c in rows for f in c["filings"]),
        "topic mentions",
    )
    if not any(c["filings"] for c in rows):
        raise ValueError("Refusing to publish an empty snapshot")
    dest = ROOT / "pipeline/snapshot.json"
    tmp = dest.with_suffix(".tmp")
    tmp.write_text(json.dumps(rows, ensure_ascii=False, indent=1) + "\n")
    tmp.replace(dest)


if __name__ == "__main__":
    build()
