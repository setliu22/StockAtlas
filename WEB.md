# StockAtlas web app

Run from this folder with Python 3.10+, SQLite with FTS5, and Node 20+.

```sh
python3 -m pip install -r requirements.txt
python3 server.py
```

Open [StockAtlas](http://127.0.0.1:8765/). The local development server binds to loopback. No API keys, accounts, database setup, or SEC downloads are required. Change the port with `--port 8766`. The web project ZIP includes the model in StockAtlas-Neural.html. If working from source without the HTML, prepare the pinned assets once with `python3 neural/bundle.py --download --prepare-only`. Keyword search and graph traversal also work without Node or the neural assets.

## Trace business links

Open [the nuclear energy example](https://stockatlas.onrender.com/?trace=nuclear+energy&range=indirect&result=CRDO) or select **Business links** in the search box. You can also choose **Trace business links** on a company profile. Each step shows the reporting company, the named counterparty, the filing date, a passage and the original SEC link. The URL preserves the query, filters and selected destination.

- Search for **nuclear energy** and choose **2–3 steps**. Select **CRDO**. Constellation reports a power purchase agreement with Microsoft. Credo describes working with Microsoft on networking technology. Those are two separate disclosures. The filings do not say that nuclear demand drives Credo’s sales.
- Search for **WMT** and follow **Suppliers** to find companies that report selling to Walmart. **Customers** follows the opposite direction. Selecting **All links** also includes collaborations and agreements whose wording alone does not establish buyer and seller roles.
- Search for **CEG**, select **Direct only**, and set **Filed by** to 2025-12-31. Compare the disclosed counterparties with the results after clearing the date. Each date uses the latest indexed 10-K per filer on or before that day. A missing mention does not establish the end of an agreement.

### Coverage and retrieval

The separate business-link index includes **4,148 Form 10-K reports for 3,659 issuers**, filed from February 15, 2024 through May 29, 2026. Of these issuers, 489 have two reports. The 19,812 indexed excerpts include 367 relationship observations across all versions. Keeping one latest report per issuer leaves 16,976 excerpts and 325 observations. These counts refer to the packaged snapshot. Company comparisons, the directory filing filter, and the topic graph continue to use the smaller passage collection described below.

The [pinned filing archive](https://huggingface.co/datasets/juand-r/ai-sec-10k-filings-since-2020/tree/6f9d160c13a458decdf5d0ea80715e21db1109c0) supplies an initial filing window per issuer plus a prior year where available for the original S&P directory. Four of 4,152 candidates lacked sufficient visible text. The backfill chooses candidates by accession year and accession string. It does not cover all filings. It prefers Item 1 and falls back to an early text window. The extractor keeps up to ten topic excerpts per filing plus named relationship excerpts. The rule-based name resolver looks immediately after sales, sourcing, agreement, collaboration and dependency phrases. It rejects known ambiguities and some negated or conditional wording. It can miss later names in lists, misattribute a subsidiary, or pick up past agreements. Inspect the cited filing before relying on a match.

The API accepts `GET /api/relationships?q=nuclear+energy&minimum=2&hops=3&direction=any&asOf=2026-05-29`. The step range defaults to 1–3. Direction accepts `any`, `upstream` and `downstream`. Omit the date for the latest indexed reports. The response contains coverage, matching seed count and up to 40 destinations with the strongest path found for each.

1. Exact names and tickers start from that company. For text, the search engine uses SQLite full-text search. It ranks passages containing all retained query terms by BM25 with k1 = 1.2 and b = 0.75. It ignores common question words and considers up to 16 distinct terms.
2. Up to 25 connected starting companies receive weight 1 / (1 + 0.1 × zero-based rank). Each step multiplies that weight by 0.85 for sales, supply or dependency evidence and 0.70 for other links. After the first step, the score also divides by 1 + log₂(intermediate degree) / 4. Scores rank paths and have no probability interpretation.
3. The traversal keeps the 200 highest-scoring candidates per depth, avoids cycles and excludes starting companies and destinations reached below the minimum step count. The API preserves the filing direction separately from traversal order. Paths are approximate and need not represent a flow of goods, revenue or risk.

### Build, update and deploy

The web server initializes the SQLite index automatically. Recreate the packaged data from the pinned mirror with the following commands. The first can download several gigabytes. Review missing accessions in its output before publishing the compressed snapshot.

```sh
python3 -m pipeline.backfill --fetch
python3 -m pipeline.relationships
python3 -m benchmark.relationships
```

For incremental updates on persistent storage, set `SEC_CONTACT` to a real email address for the SEC User-Agent. Run one updater per database. The first example checks two issuers once and the second polls the directory six hours after each completed run.

```sh
python3 -m pipeline.refresh --ticker CEG --ticker MSFT
python3 -m pipeline.refresh --interval-hours 6
```

The updater checks each issuer’s latest unamended 10-K in recent submissions. Three workers share a request-start interval of 250 ms and retry transient errors. Known accessions skip document downloads. Each new filing, its postings and the graph version commit together. Failed issuers can be retried without reimporting successful ones. A read transaction keeps the postings and cached graph consistent while writes continue. The next business-link query sees committed changes without a server restart. The updater leaves the comparison and embedding snapshots unchanged.

The free Render service uses [render.yaml](render.yaml), one threaded Gunicorn worker and native ONNX Runtime with the pinned BGE model. The build prepares model assets and both indexes. The disk is disposable. Neon retains the reports needed to reconstruct the business-link index. Check [service health](https://stockatlas.onrender.com/healthz) after deployment.

### Automatic company discovery

[Discover SEC listings](https://github.com/setliu22/StockAtlas/actions/workflows/listings.yml) runs daily at **04:17 UTC**. It checks [SEC exchange listings](https://www.sec.gov/files/company_tickers_exchange.json) against the [Nasdaq symbol directories](https://www.nasdaqtrader.com/trader.aspx?id=symboldirdefs) and verifies the CIK, ticker, exchange, industry code and recent filing types in the issuer’s SEC submissions. This includes US-listed foreign issuers. The screen excludes OTC listings, test securities, funds, blank checks and common types of non-equity securities. Some listings may be missed while sources disagree or because of the screening rules.

The worker adds one primary ticker per new CIK. Existing tickers and aliases are reserved. The job leaves existing records intact, including listings that subsequently change tickers or delist. Postgres rejects duplicate CIKs and tickers. No market cap is inferred from the SEC filing. The separate 10-K job includes newly added issuers in the next rotation. A new issuer can appear in Industries, search, comparisons and watchlists before there are filing passages or business links. The filing-topic graph incorporates archived and refreshed annual-report excerpts.

On the first API request and at most once per hour thereafter, Render reads new issuer rows into a local SQLite cache and replaces its directory and peer index together. The packaged directory includes the first 430 verified additions, including ASML, ARM and TSM. Open pages need a reload. An unavailable database leaves the last local directory in use, with a retry after 15 minutes. For an existing deployment, apply [the issuer migration](pipeline/listings.sql) once as the database owner. Run `python -m pipeline.listings` with the same two ingest variables as the filing job or start the workflow manually.

### Hosted filing refresh

[Refresh SEC filings](https://github.com/setliu22/StockAtlas/actions/workflows/refresh.yml) runs daily at **05:37 UTC** on a standard Linux runner. The schedule is best effort. It looks for unamended 10-Ks in the last five calendar days of weekday [SEC daily indexes](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data) and checks a seventh of the directory each day. This weekly rotation covers gaps and blocked daily indexes. Each check reads the issuer’s latest unamended annual report (10-K, 20-F or 40-F) in recent submissions. For 40-F filings it can read the annual information form, annual report or management discussion within the same SEC submission. Excerpts link directly to the document that supplied them. The job can miss intermediate reports, amendments and filings outside the directory. Run the workflow manually with primary tickers to retry specific issuers. A warning indicates partial failures. At 10% failures the run fails, preserving batches already committed.

Neon holds compact JSON per accession, including the filing identity, passages, dates, links and supporting text. Full documents and embeddings stay out of Postgres. A single writer lock orders commits. Render downloads new SEC rows in batches of 250 on the first API request and checks again at most hourly. Profiles and business links use the same local copy. The refresh builds the Business Links index from that copy. Search continues to serve the available index while the refresh runs. A local transaction updates both the search index and the sequence cursor. If Neon is unavailable, the endpoint reports `sync: cached`, keeps serving the local index and retries on a request after 15 minutes. With no reader configured, `sync: packaged` indicates local-only operation. `sync: synced` means the last database pull succeeded, not that every issuer filed recently. Check the Actions log for SEC discovery failures. Refreshed reports also update company profiles, keyword search and the filing-topic graph. New excerpts join topic scoring immediately. Meaning search uses the available packaged embeddings.

For a fresh deployment, create two ordinary login roles named `atlas_ingest` and `atlas_reader` with separate random passwords and no elevated privileges. Set `ATLAS_OWNER_URL` temporarily to the direct owner connection and run `python -m pipeline.durable` to apply [the filing schema](pipeline/filings.sql) and [issuer schema](pipeline/listings.sql) and load the packaged history. Keep owner credentials out of both hosted services. Use TLS with hostname verification. Store the pooled ingest connection as the GitHub Actions secret `ATLAS_INGEST_URL` and the downloader email as `SEC_CONTACT`. Set Render’s `ATLAS_READER_URL` to the pooled reader connection. Run `python -m pipeline.scheduled` with the ingest variables to perform the same check locally. Set `ATLAS_TICKERS` to limit a manual run.

The two daily jobs each time out after 15 minutes, at most 930 scheduled runner minutes for a 31-day month. Manual runs, other workflows and other private repositories share the account’s [Actions allowance](https://docs.github.com/en/billing/concepts/product-billing/github-actions). Review [Neon limits](https://neon.com/pricing) as the history grows. No worker needs a continuously open database connection.

### Relationship benchmark

The relationship benchmark varies the traversal limit over seven development queries with 21 expected paths. It measures the mean fraction of each query’s expected paths recovered in the first five results and reports median and 95th-percentile local engine latency. The examples were chosen from this corpus. This diagnostic does not estimate extraction precision, economic causality or performance on unseen questions.

## Find similar companies

1. Open [NVIDIA](http://127.0.0.1:8765/?company=NVDA). Select AMD’s score to see which industries and filing topics they share. Select **Compare these two** to put them side by side, or select AMD’s name to see companies similar to AMD.
2. Check **With SEC filing text** to keep only companies whose annual report passages you can compare with NVIDIA’s. StockAtlas needs text for both companies. If it lacks text for NVIDIA, this option is unavailable and only industry categories contribute points.
3. Check **Microcaps** to include companies below $300 million and those with unknown market caps. The number next to an unchecked filter shows how many matches would remain. For example, [BZAI with both filters](http://127.0.0.1:8765/?company=BZAI&show=micro&show=filings) shows the intersection of both filters.
4. Open **Read passages** to see text from the selected company’s annual reports. Select a source link to open the original filing on SEC.gov. A company may mention a product as a competitor’s offering or a business risk. Check the surrounding text before assuming the company supplies it.

### Search the directory

| Search method | What it finds |
| --- | --- |
| Keywords | Names, tickers, industries and words in SEC filings. Try **liquid cooling**. |
| Meaning | Passages similar to a description, even if the words differ. Try **equipment that keeps servers cold**. |
| Combined | Companies found by keyword or meaning. Exact company names and tickers come first. |
| Related | Other companies that share a filing topic with a top keyword result. Open a result to see the passages linking the two companies. |

### Trace topics, save companies and compare

- From NVIDIA, choose **Find connections**, enter **VRT** and run the search. Check **Use only activities checked by a reviewer** to see how the chain changes. Each step shows a topic shared by two companies. A chain can pass through other companies.
- **Companies** and **Watchlist** let you combine sector, topic, size and filing text filters. Here **With SEC filing text** checks each listed company on its own. Remove an individual filter or select **Clear all**. The URL keeps the selected filters and page.
- Use the bookmark beside a company to save it in this browser. **Compare** lets you choose up to four companies. **Compare these two** replaces the current selection. **Save CSV** downloads company details and SEC filing passages with source links.

### Watchlist price charts

Bookmark a company, open [Watchlist](https://stockatlas.onrender.com/?view=saved) and select **Price charts**. The grid shows up to six saved symbols per page. Use each chart’s time ranges or open the full chart. Select **List** to return to company details. The same sorting and filters apply in both views.

The chart view embeds [TradingView Symbol Overview](https://www.tradingview.com/widget-docs/widgets/charts/symbol-overview/) for the displayed symbols. The browser contacts TradingView for those charts. The saved list stays in browser storage. Prices may be delayed and some securities may have no chart. These quotes do not update StockAtlas market caps.

## Full graph

[Market network](http://127.0.0.1:8765/network) starts with 5,233 packaged companies and includes newly discovered issuers when the Neon reader is configured. Choose [Microcaps only](http://127.0.0.1:8765/network?cap=micro) for values below $300 million **or unknown**. Choose [Exclude microcaps](http://127.0.0.1:8765/network?cap=exclude) for reported values of at least $300 million. The snapshot from December 11, 2026 has 1,823 reported microcaps and 28 missing caps. The unknown-size convention applies to filters only. Missing values still display as unknown.

- **Industries** groups companies by sector and industry. Small rings are industry groups. Cross-sector curves link groups that share at least one SEC industry description. A dot represents one issuer, with a compressed size scale and minimum radius for visibility. Unknown classifications are shown separately.
- **Filing topics** draws a link per distinct issuer and topic. It includes both archived and refreshed annual report excerpts. Each company is placed near one of its less common topics. Other topic links are faint until selected. Select a company for quotes and direct source links.
- Combine the size dropdown and **With SEC filing text** checkbox with the sector dropdown. The [industry graph with both filters](http://127.0.0.1:8765/network?cap=micro&show=filings) displays companies with indexed passages. Grouping by filing topic requires filing text and automatically checks that box. Switching back to industries restores the previous choice. Search by ticker or name within the active selection. Zoom with the mouse wheel, pinch or + and −. Drag to pan. Press 0 to reset. The full screen button hides the header. Export PNG captures the current filters across the whole layout, regardless of pan or zoom. Labels are suppressed where they would collide.
- Every company links to Research. Use the bookmark in its panel to save it to the same watchlist. Graph search stays within the active filters. Research search covers the entire directory.

The [US stock universe directory](https://github.com/JANalytics/us-stock-universe/tree/6b18204fb85f95e4c877efa4e0018440bfd1c09d) supplies CIKs and SEC industry descriptions. The [Nasdaq screener snapshot](https://github.com/zyhe16/top-us-stock-tickers/tree/c5560fd3c80f6a5725f263ef478982cee198b829) supplies market caps and fallback classifications matched by ticker. Dotted and slash-separated share classes are normalized. Multiple classes collapse to one CIK, preferring the original directory ticker, then a matched class. The market cap comes from that row. Known investment entities, certain funds, blank checks and acquisition companies are screened out heuristically. Ticker changes and incomplete directory coverage can cause omissions or mismatches.

### How industries are assigned

The graph, filters and peer search use the same [StockAtlas industry mapping](pipeline/industries.tsv). Each industry belongs to one sector. These are StockAtlas groups based on primary business. Companies may serve customers in several other sectors.

1. [Reviewed classifications](pipeline/industry_reviews.tsv) identify the issuer by SEC Central Index Key (CIK) and link to its filing. For example, [Weyco](https://www.sec.gov/Archives/edgar/data/106532/000110465926027690/weys-20251231x10k.htm) distributes footwear and [Ferguson](https://www.sec.gov/Archives/edgar/data/2011641/000201164126000044/ferg-20260930.htm) distributes plumbing and HVAC products.
2. Otherwise, use the [directory subindustry](pipeline/companies.csv) where available. A more specific footwear SIC can refine a broad apparel label. The original subindustry remains available for comparison.
3. Map the numeric SEC Standard Industrial Classification (SIC) code to an industry. If it is missing, accept only recognized screener labels. Leave unsupported cases unclassified and report them at build time. Broad codes can still misrepresent a diversified business.

Run `python3 -m pipeline.market` after changing either mapping. This rebuilds the checked-in directory from the pinned inputs. Scheduled filing refreshes update relationships separately. Run `python3 -m unittest test_web` and `node --test tests/network.test.js` to check the hierarchy and source coverage.

The market data is served by GET /api/network and GET /api/network/{CIK}. The packaged JSON files work offline. Rebuild with `python3 -m pipeline.market --filings` after installing requests and lxml. The script verifies the two source CSV hashes, reuses the pinned filing archive below, and caches each successful microcap extraction by accession. It checks the first 450 KB of a filing, retrying with up to 1.4 MB if the initial parse fails. Of 1,255 eligible microcap reports, three lacked enough visible text and 28 had no retained topic. Review the output before updating the shipped snapshot. Restart the server after changes.

## How similarity scores work

`pipeline/peers.py` compares issuer profiles directly. Every score is the sum of three point contributions. It measures business overlap in this snapshot. It cannot establish a commercial relationship, predict returns or estimate the probability of a match.

| Signal | Points | Calculation |
| --- | ---: | --- |
| Classification | 0–50 | Matching StockAtlas industry or SEC industry description earns 24, both earn 36. A matching subindustry starts at 42 and earns 4 for each additional matching classification. |
| Filing topics | 0–25 | Cosine of weighted topic profiles. A single shared topic earns half the usual credit. |
| Filing language | 0–25 | Positive cosine of mean excerpt embeddings, centered across covered issuers. All 384 BGE dimensions contribute. |

An automated mention has weight `min(1, log(1 + hits) / log(12))`. Reviewed excerpts receive 1.25. Topic vectors also multiply by inverse document frequency capped at 3.2. A candidate needs a shared classification, or both cosine similarities at least 0.35 and two shared topics each weighted at least 1 on both sides. Sector alone cannot qualify. Ties favor more matching classifications, then smaller absolute log market cap ratios and ticker order. Missing signals earn zero. Classification-only ties should be read as a group. StockAtlas industry and SEC industry can come from the same code. The higher score rewards a more specific match. All issuers in this snapshot have at least one qualifying peer.

### Data and limitations

The comparison snapshot covers **4,803 distinct issuers**. The original packaged comparison data covers 1,721 issuers with excerpts. The annual report archive raises offline coverage to 3,609 issuers before hosted refreshes. Subindustry labels come from the smaller original directory. The original comparison data includes 40 reviewed claims and 7,678 automated mentions across 69 topics and 1,738 filing URLs. Two glossary or pre/post-Medicare windows were excluded at import. A fiscal year label denotes a reporting period. Calendar dates come from filing headers. The market snapshot and the filings can differ in age. There is no live market feed.

- [Company directory](https://github.com/datasets/s-and-p-500-companies/tree/a6de961f8a9623c120ecd31faa75b4ccfe50f108) from the datasets project, derived from [Wikipedia](https://en.wikipedia.org/wiki/List_of_S%26P_500_companies). Share classes with the same CIK are aliases. Original StockAtlas coverage adds Modine.
- [SEC submissions mirror](https://huggingface.co/datasets/juand-r/ai-sec-10k-filings-since-2020/tree/6f9d160c13a458decdf5d0ea80715e21db1109c0) by juand-r. The importer selects one candidate per CIK by accession year and accession string. It checks the CIK, accession and primary form, then parses a bounded initial range of the report. It prefers Item 1 and falls back to an early text window if headings are missing. This selection can miss later or additional filings.
- The extractor retains up to ten topic matches per report, ordered by frequency. Each excerpt is a contiguous window in the normalized visible text. A mention may describe a competitor, a risk or another party. Check the filing before attributing a role. Paths imply neither a contract nor future financial gains.
- [Company logos](https://github.com/davidepalazzo/ticker-logos) are used as identifiers. They belong to their respective owners and can become outdated. The frontend uses locally served [Inter](web/inter-LICENSE) and [Lucide](web/lucide-LICENSE). See [model and runtime credits](neural/README.md).

### Architecture

`pipeline/store.py` joins `pipeline/market.json`, `pipeline/snapshot.json`, `pipeline/micro.json` and the reviewed `data.json` by CIK and synchronizes the result into `instance/atlas.db` on startup. Issuer digests skip unchanged rows. In one SQLite transaction the importer replaces changed issuer subgraphs, removes absent rows and updates the FTS5 index. Stop the server before a data rebuild and restart afterward to refresh the in-memory graph.

The API runs weighted BM25 over issuer metadata and individual quotes, with exact ticker and company name checks. In the default local configuration, a persistent Node subprocess loads the local quantized BGE encoder, verifies asset checksums and encodes search queries. NumPy scores all normalized 384-dimensional excerpt vectors by dot product and keeps each issuer's best match. Combined search (API mode `hybrid`) sums reciprocal ranks with k = 60. Dense retrieval retains at most 100 issuers with scores above or equal to 0.48 and within 0.13 of the best hit. Combined search skips query encoding for exact company identities. The bundled excerpt index supports peer scoring without a query encoder.

Find connections and Related search (API route `/api/discover`) require a reviewed activity or at least two matching phrases at each end of a link. Dijkstra traversal uses a bipartite graph of companies and topics. A step through a topic costs 2 plus log₂ of its issuer count and 1 for each unreviewed endpoint. Indirect search expands up to five lexical seeds through different topics, penalizes broad topics and automated claims, and excludes all direct keyword candidates. Scores are ranking heuristics, never probabilities.

| Local GET endpoint | Output |
| --- | --- |
| `/api/catalog` | Company directory, topic membership and coverage |
| `/api/company/NVDA` | Metadata, source filings and excerpts |
| `/api/search?q=cooling&mode=hybrid` | Ranked issuers and matching evidence for keyword, hybrid or meaning |
| `/api/discover?q=liquid%20cooling` | Additional issuers with an evidence trail |
| `/api/path?from=NVDA&to=VRT&reviewed=1` | Pairs of evidence records for each hop |
| `/api/peers/NVDA` | Ranked tickers, total and component scores, matching classifications and shared topics |

## Refresh and verify

Use [EDGAR.md](EDGAR.md) and [IMPORT.md](IMPORT.md) to add new reviewed claims. After updating data.json, run `python3 -m pipeline.store --embed`. Only unseen passage texts require inference. If the stored index is incomplete the app disables semantic options until the index is rebuilt.

To reproduce the mirrored snapshot, use the following commands. The first two download dependencies and filing portions. The archive command caches parsed text by accession, uses four workers with a shared request interval and retries, and writes the input manifest after a successful batch. A new mirror revision requires updating REV and refreshing the metadata cache.

```sh
python3 -m pip install requests lxml
python3 -m pipeline.archive
python3 -m pipeline.extract
python3 -m pipeline.store --embed
```

Run the automated checks locally.

```sh
python3 -m unittest discover
node --test tests/*.test.js
python3 -m benchmark.web
# With the server running, Playwright installed and Chromium available
node web-smoke.cjs
```

The expanded benchmark measures how many of the original top-graded companies appear in the first five results, averaged over 14 development queries. It also reports median local engine time. The original judgments cover only 12 issuers. The two original no-match queries can now have relevant results. Independent judgments for the larger corpus remain necessary.


The similarity test hides subindustry labels and rebuilds the industry field from SEC codes alone to avoid leaking the answers. It restricts evaluation to the 496 labeled issuers with excerpts and queries the 464 with at least one same-subindustry peer. For each query it counts same-subindustry results in the first five and divides by the smaller of five or the number of available same-subindustry peers. The mean was **59.3% combined**, **52.2% classification only** and **34.7% language only**. This development check uses subindustry as a proxy for similarity. It does not measure real-world competition or validate the unlabeled microcap population.
