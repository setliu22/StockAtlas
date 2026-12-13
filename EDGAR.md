# SEC EDGAR 10-K downloader

`edgar.py` downloads the most recent exact `10-K` form for each explicitly
provided CIK. It reads the SEC company submissions JSON, then downloads the
primary filing document from SEC Archives. It does not search for companies by
ticker or download any CIK that was not supplied.

The SEC submissions endpoint uses a ten-digit, zero-padded CIK in
`https://data.sec.gov/submissions/CIK##########.json`. Its recent filing data is
stored in parallel arrays. The Archives URL uses the CIK without leading zeros
and the accession number without dashes. See the SEC's [EDGAR API
documentation](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)
and [Accessing EDGAR Data](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data).

## Download

Provide a contact email so each SEC request has an identifying User-Agent:

```sh
python3 edgar.py \
  --cik 0000320193 \
  --cik 0000789019 \
  --contact analyst@example.com \
  --output-dir ./sec-filings
```

The downloader waits at least 0.1 seconds between requests, including retries,
and retries transient network errors and HTTP 408, 429, 500, 502, 503, and 504
responses with backoff. The default is 0.12 seconds between requests and three
retries. SEC guidance currently caps automated traffic at 10 requests per
second; see [Developer Resources](https://www.sec.gov/about/developer-resources).
The downloader never raises the request rate above that limit, even if
`--delay` is set below 0.1.

Each downloaded filing is saved under a CIK and accession directory, with a
`.metadata.json` sidecar containing the SEC filing URL, date, accession number,
company name, ticker candidates, and an `importerMetadata` object. SEC
submissions do not provide industry labels, so `industry` is `null` unless a
shared `--industry` is supplied:

```sh
python3 edgar.py --cik 320193 --contact analyst@example.com \
  --industry Technology --output-dir ./sec-filings
```

The importer reads the sidecar directly. Set `SIDECAR` to its file path.

```sh
python3 importer.py --metadata "$SIDECAR" --industry Technology --claims claims.json
```

Where several tickers exist, specify `--ticker` explicitly. Use `--name` to match
the curated issuer name when needed. The sidecar supplies the date, URL and
adjacent HTML path. The downloader rate limit applies to one process. Use one
invocation with multiple CIKs to share the request budget.

## Cache and checkpoint

Submissions JSON is cached for 24 hours under `OUTPUT/.cache/submissions/`.
Downloaded HTML and its metadata sidecar are reused when the latest accession
still matches. `OUTPUT/.edgar-checkpoint.json` records each completed CIK and
filing path so interrupted batches can resume safely.

Use `--refresh` to fetch fresh submissions JSON before selecting the latest
filing. A still-current filing already on disk is reused. `--cache-hours 0`
disables submissions caching. The downloader writes each filing, sidecar, cache
entry, and checkpoint atomically; a failed download does not mark that CIK
complete.

The downloader selects form `10-K` and excludes amendments filed as `10-K/A`.
If no exact `10-K` appears in the submissions response's recent filing list, it
reports an error for that CIK and continues with the remaining requested CIKs.

## Tests

All tests use mocked responses and make no SEC requests:

```sh
python3 -m unittest -v test_edgar.py
```
