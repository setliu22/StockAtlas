"""Map issuer classifications to StockAtlas industries with one parent sector each."""

import csv
from pathlib import Path

ROOT = Path(__file__).parent
SECTORS = {}
BY_SIC = {}
BY_SUBINDUSTRY = {}
SECTOR_NAMES = {
    "Financials": "Finance",
    "Information Technology": "Technology",
    "Materials": "Basic Materials",
    "Telecommunications": "Communication Services",
}


def register(index, key, value):
    if key in index:
        raise ValueError(f"Duplicate classification key: {key}")
    index[key] = value


with (ROOT / "industries.tsv").open(encoding="utf-8") as source:
    for row in csv.DictReader(source, delimiter="\t"):
        industry = row["industry"]
        register(SECTORS, industry, row["sector"])
        for code in (row["sic"] or "").split():
            register(BY_SIC, code, industry)
        for label in (row["subindustries"] or "").split("|"):
            if label:
                register(BY_SUBINDUSTRY, label, industry)

# For issuers with neither a directory subindustry nor a usable SEC code.
SCREENER = {
    "Major Banks": "Banks",
    "Finance: Consumer Services": "Lending & Financial Services",
    "Finance Companies": "Lending & Financial Services",
    "Diversified Financial Services": "Lending & Financial Services",
    "Investment Bankers/Brokers/Service": "Capital Markets",
    "Investment Managers": "Asset Management & Investments",
    "Finance/Investors Services": "Asset Management & Investments",
    "Trusts Except Educational Religious and Charitable": "Asset Management & Investments",
    "Real Estate": "Real Estate Services & Development",
}

# SEC codes can cover quite different activities. Key exceptions by issuer, never by
# ticker. Store the filing path so the same evidence can be opened from both views.
REVIEWED = {}
with (ROOT / "industry_reviews.tsv").open(encoding="utf-8") as source:
    for row in csv.DictReader(source, delimiter="\t"):
        cik = row["cik"]
        url = f"https://www.sec.gov/Archives/edgar/data/{cik}/{row['filing']}"
        register(REVIEWED, cik, (row["industry"], url))


def classify(cik, seed, code, quote):
    """Prefer specific evidence. Never combine unrelated sector and industry labels."""
    url = ""
    if cik in REVIEWED:
        industry, url = REVIEWED[cik]
        source = "SEC filing review"
    elif seed.get("industry") in BY_SUBINDUSTRY:
        industry = BY_SUBINDUSTRY[seed["industry"]]
        if SECTORS[industry] != SECTOR_NAMES.get(seed["sector"], seed["sector"]):
            raise ValueError(f"Subindustry conflicts with sector for CIK {cik}")
        source = "Company directory"
        # The apparel category also covers footwear brands.
        if industry == "Apparel & Accessories" and BY_SIC.get(code) == "Footwear":
            industry = "Footwear"
            source = "SEC SIC " + code
    elif code in BY_SIC:
        industry = BY_SIC[code]
        source = "SEC SIC " + code
    elif quote.get("industry") in SCREENER:
        industry = SCREENER[quote["industry"]]
        source = "Nasdaq screener"
    else:
        return "Uncategorized", "Unclassified", "Insufficient data", ""
    return SECTORS[industry], industry, source, url
