"""Find explicit company names next to relationship language in visible 10-K text."""

import re
from collections import defaultdict

from pipeline.extract import extract

# Do not infer identity from a ticker in prose. Short brand names are opt-in.
BRANDS = {
    "GOOGL": ["Google", "Google Cloud"],
    "AMZN": ["Amazon Web Services", "AWS"],
    "META": ["Meta"],
    "MSFT": ["Microsoft Azure"],
    "AMD": ["AMD"],
    "HD": ["Home Depot"],
    "BA": ["Boeing"],
    "SMCI": ["Supermicro"],
    "JPM": ["JPMorgan Chase"],
    "LMT": ["Lockheed Martin"],
    "RTX": ["Raytheon"],
    "IBM": ["IBM"],
    "HPE": ["Hewlett Packard Enterprise"],
    "DELL": ["Dell"],
    "INTC": ["Intel"],
}
SUFFIX = re.compile(
    r"(?:,? (?:incorporated|inc|corporation|corp|company|co|holdings|ltd|limited|plc|llc)\.?| \((?:the|class [ab])\))+$",
    re.IGNORECASE,
)
RULES = {
    "customer": r"sales to|(?:our |the company's )(?:single |largest |major |key |principal )?customers? (?:is|was|include[ds]?|such as|including)|we (?:sell|supply) (?:our )?(?:products?|services?|equipment|electricity|power|components?) to|we (?:sell|supply) to",
    "supplier": r"(?:our |the company's )(?:sole |largest |major |key |principal )?suppliers? (?:is|was|include[ds]?|such as|including)|we (?:purchase|buy|source|procure|obtain) (?:[^.;:]{1,65} )?from|supplied by",
    "power agreement": r"(?:power purchase agreement|PPA) with",
    "collaboration": r"(?:strategic )?(?:partnership|collaboration|alliance|joint venture) with|we (?:work closely|partner|collaborate|have partnered|have collaborated) with",
    "agreement": r"(?:licens(?:e|ing)|supply|distribution|purchase|manufacturing|service|commercial|development) agreements? with",
    "dependency": r"we (?:rely|depend) (?:primarily |heavily )?on|we (?:host|run) (?:our )?[^.;:]{1,60} on",
}
TRIGGER = re.compile(
    r"\b(?:"
    + "|".join(f"(?P<r{i}>{pattern})" for i, pattern in enumerate(RULES.values()))
    + r")\s+(?:the )?",
    re.IGNORECASE,
)
NEGATIVE = re.compile(
    r"\b(?:not|never|no|without|potential|proposed|possible|may|could|would|if|terminated|expired|terminate|ended|ending|loss of|discontinuance of|intend to|plan to|former|prospective|failed to|cease)\b",
    re.IGNORECASE,
)
WORD = re.compile(r"[\w&'-]+")
NAME = re.compile(r"[\w&'-]+(?:[ ,.-]+[\w&'-]+){0,7}")


def normalize(text):
    return " ".join(WORD.findall(text.casefold()))


class Resolver:
    def __init__(self, companies):
        aliases = defaultdict(set)
        for cik, row in companies.items():
            name = row["name"].removeprefix("The ")
            short = SUFFIX.sub("", name)
            for alias in [name, short, *BRANDS.get(row["ticker"], [])]:
                key = normalize(alias)
                if len(key) >= 5 or alias in BRANDS.get(row["ticker"], []):
                    aliases[key].add(cik)
        self.names = {
            name: next(iter(ids)) for name, ids in aliases.items() if len(ids) == 1
        }

    def identify(self, text):
        match = NAME.match(text)
        if not match or not text[0].isupper():
            return
        for token in reversed(list(WORD.finditer(match.group()))):
            name = text[: token.end()]
            cik = self.names.get(normalize(name))
            if cik:
                # A shorter prefix can refer to a different issuer (Vertex vs Vertex Pharmaceuticals).
                if normalize(name) in {
                    "vertex",
                    "five point",
                    "del monte",
                    "regis",
                    "comstock",
                    "reliance",
                }:
                    return
                following = text[len(name) :]
                if re.match(
                    r" (?!Inc\b|Corp\b|Corporation\b|Co\b|Company\b|LLC\b|Ltd\b|PLC\b)[A-Z][a-z]",
                    following,
                ):
                    return
                if re.match(
                    r"['’]s (?:customers|suppliers|clients|affiliates)\b",
                    following,
                    re.IGNORECASE,
                ):
                    return
                return cik, name

    def links(self, cik, text):
        seen = set()
        for match in TRIGGER.finditer(text):
            resolved = self.identify(text[match.end() : match.end() + 120])
            if not resolved:
                continue
            other, name = resolved
            kind = list(RULES)[int(match.lastgroup[1:])]
            if other == cik or (other, kind) in seen:
                continue
            start, end = match.start(), match.end() + len(name)
            prefix = re.split(r"[.;•]", text[max(0, start - 90) : start])[-1]
            suffix = re.split(r"[.;•]", text[end : end + 80])[0]
            if kind == "customer" and re.search(
                r"\b(?:transaction|divestiture|disposal|acquisition)\b",
                suffix,
                re.IGNORECASE,
            ):
                continue
            if NEGATIVE.search(prefix + " " + match.group() + " " + suffix):
                continue
            # Keep the matched name, the trigger and nearby qualifiers together.
            left = text.rfind(" ", 0, max(0, start - 85)) + 1
            right = text.find(" ", end + 125)
            quote = text[left : right if right >= 0 else None].strip()
            seen.add((other, kind))
            yield dict(other=other, kind=kind, name=name, quote=quote)

    def report(self, row):
        text = row["text"]
        mentions = extract(text)
        return dict(
            cik=row["cik"],
            date=row["date"],
            url=row["url"],
            passages=[m["quote"] for m in mentions],
            mentions=mentions,
            links=list(self.links(row["cik"], text)),
        )
