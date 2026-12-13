# Offline SEC filing import

`importer.py` builds a review candidate from a local SEC 10-K HTML file. It does
not download filings or contact SEC. Claims can come from a hand-written JSON
file, or from an Ollama model running on the same machine. Every activity quote
must match a contiguous passage in the visible filing text after whitespace is
collapsed. The importer supplies the filing URL and filing date from command
line metadata.

## Manual claims

Save activity claims as an array, or as an object with an `activities` array:

```json
{
  "activities": [
    {
      "label": "Aircraft components",
      "role": "manufactures",
      "quote": "We manufacture components for commercial and military aircraft."
    }
  ]
}
```

The role must be a lowercase verb token. Use a quote copied from the filing;
the importer rejects paraphrases and text that is not present. Claims should
describe activities the filing supports, and a person should review that the
label and role accurately describe each quote.

Create and print a candidate without changing `data.json`:

```sh
python3 importer.py \
  --html ./filing.html \
  --ticker ACME \
  --name "Acme Corporation" \
  --industry Aerospace \
  --url https://www.sec.gov/Archives/edgar/data/123/0000000123-26-000001/acme-20251231.htm \
  --date 2026-02-18 \
  --claims ./claims.json
```

To save the candidate for review, add `--output ./candidate.json`. Metadata
requires an ISO filing date and an HTTPS SEC Archives filing URL.

## Optional local Ollama extraction

Run Ollama locally, then replace `--claims ./claims.json` with
`--ollama http://127.0.0.1:11434/api/generate` (and optionally set
`--model MODEL`). The endpoint must resolve to a loopback address. Ollama output
passes the same quote and schema checks as manual claims; model output is only a
draft and still needs human review.

## Review and merge

To merge a reviewed candidate into `data.json`, add `--merge`. The command
prints the complete proposed record and prompts for the exact text `MERGE`.
Any other response cancels without changing the data file. The default target
is `data.json`; use `--data PATH` to select another file. A new ticker is
appended. For an existing ticker, activities are added without exact duplicates;
the existing company name and industry must match the supplied metadata.

Records have this shape:

```json
[
  {
    "ticker": "ACME",
    "name": "Acme Corporation",
    "industry": "Aerospace",
    "activities": [
      {
        "label": "Aircraft components",
        "role": "manufactures",
        "quote": "We manufacture components for commercial and military aircraft.",
        "url": "https://www.sec.gov/Archives/edgar/data/123/0000000123-26-000001/acme-20251231.htm",
        "date": "2026-02-18"
      }
    ]
  }
]
```

Run the standard-library test suite with:

```sh
python3 -m unittest -v test_importer.py
```

### Working with long reports

Local model extraction looks for a substantive Item 1 Business section ending
at Item 1A Risk Factors or Item 2 Properties. This heading heuristic can miss
unusual filings. Verify the boundaries or choose `--whole-filing` to process all
sections. Manual claims always use the entire local document.

The importer sends windows of up to 6,000 characters with 400 characters of
overlap. It discards claims missing a verbatim quote in the same window and
deduplicates repeated claims. Review warnings on stderr. A matching quote
alone does not validate the role, subsidiary, period, or product.

You can edit a single-company candidate file and pass it back via
`--claims candidate.json --merge` with the same metadata and source HTML.
Reuse existing activity labels from data.json to connect companies.
Run `python3 build.py` after merging. A merge appends evidence, so remove
outdated records during review if the product needs a latest-only snapshot.
