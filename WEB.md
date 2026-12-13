# StockAtlas web app

Run from this folder with Python 3.10+, SQLite with FTS5, and Node 20+.

```sh
python3 -m pip install -r requirements.txt
python3 server.py
```

Open [StockAtlas](http://127.0.0.1:8765/). The local development server binds to loopback. No API keys, accounts, database setup, or SEC downloads are required. Change the port with `--port 8766`. The web project ZIP includes the model in StockAtlas-Neural.html. If working from source without the HTML, prepare the pinned assets once with `python3 neural/bundle.py --download --prepare-only`. Keyword search and graph traversal also work without Node or the neural assets.

## Find similar companies

1. Open [NVIDIA](http://127.0.0.1:8765/?company=NVDA). Select AMD’s score to see which industries and filing topics they share. Select **Compare these two** to put them side by side, or select AMD’s name to see companies similar to AMD.
2. Check **With SEC filing text** to keep only companies whose annual report passages you can compare with NVIDIA’s. StockAtlas needs text for both companies. If it lacks text for NVIDIA, this option is unavailable and only industry categories contribute points.
3. Check **Microcaps** to include only companies with a reported market value above zero and below $300 million. The number next to an unchecked filter shows how many matches would remain. For example, [BZAI with both filters](http://127.0.0.1:8765/?company=BZAI&show=micro&show=filings) shows 32 of 111 companies in this sample.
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

## Full graph

[Market network](http://127.0.0.1:8765/network) displays all 4,803 distinct issuers in this snapshot. Switch to [Microcaps](http://127.0.0.1:8765/network?cap=micro) to see 1,823 with a positive reported cap below $300 million, including those below $50 million. This uses the upper end of [Investor.gov's description](https://www.investor.gov/introduction-investing/investing-basics/glossary/microcap-stock). The screener was captured on December 11, 2026. The 28 issuers without a positive reported cap are excluded from the microcap view. No live data or investment recommendations are provided.

- **Industries** groups companies by sector and industry. Small rings are industry groups. Cross-sector curves link groups that share at least one SEC industry description. A dot represents one issuer, with a compressed size scale and minimum radius for visibility. Unknown classifications are shown separately.
- **Filing topics** draws a link per distinct issuer and topic. It has 1,720 issuers and 7,713 links. In [microcap filing mode](http://127.0.0.1:8765/network?cap=micro&by=topics) there are 1,224 issuers with 4,818 automated mentions from reports filed March 2024 through December 2025. These are historical excerpts. Each company is placed near one of its less common topics. Other topic links are faint until selected. Select a company for quotes and direct source links.
- Combine the **Microcaps** and **With SEC filing text** checkboxes with the sector dropdown. The [industry graph with both filters](http://127.0.0.1:8765/network?cap=micro&show=filings) covers 1,224 companies. Grouping by filing topic requires filing text and automatically checks that box. Switching back to industries restores the previous choice. Search by ticker or name within the active selection. Zoom with the mouse wheel, pinch or + and −. Drag to pan. Press 0 to reset. The full screen button hides the header. Export PNG captures the current filters across the whole layout, regardless of pan or zoom. Labels are suppressed where they would collide.
- Every company links to Research. Use the bookmark in its panel to save it to the same watchlist. Graph search stays within the active filters. Research search covers the entire directory.

The [US stock universe directory](https://github.com/JANalytics/us-stock-universe/tree/6b18204fb85f95e4c877efa4e0018440bfd1c09d) supplies CIKs and SEC industry descriptions. The [Nasdaq screener snapshot](https://github.com/zyhe16/top-us-stock-tickers/tree/c5560fd3c80f6a5725f263ef478982cee198b829) supplies market caps and classifications matched by ticker. Dotted and slash-separated share classes are normalized. Multiple classes collapse to one CIK, preferring the original directory ticker, then a matched class. The market cap comes from that row. Known investment entities, certain funds, blank checks and acquisition companies are screened out heuristically. Ticker changes and incomplete directory coverage can cause omissions or mismatches.

The market data is served by GET /api/network and GET /api/network/{CIK}. The packaged JSON files work offline. Rebuild with `python3 -m pipeline.market --filings` after installing requests and lxml. The script verifies the two source CSV hashes, reuses the pinned filing archive below, and caches each successful microcap extraction by accession. It checks the first 450 KB of a filing, retrying with up to 1.4 MB if the initial parse fails. Of 1,255 eligible microcap reports, three lacked enough visible text and 28 had no retained topic. Review the output before updating the shipped snapshot. Restart the server after changes.

## How similarity scores work

`pipeline/peers.py` compares issuer profiles directly. Every score is the sum of three point contributions. It measures business overlap in this snapshot. It cannot establish a commercial relationship, predict returns or estimate the probability of a match.

| Signal | Points | Calculation |
| --- | ---: | --- |
| Classification | 0–50 | Matching market industry or SEC industry description earns 24, both earn 36. A matching subindustry starts at 42 and earns 4 for each additional matching classification. |
| Filing topics | 0–25 | Cosine of weighted topic profiles. A single shared topic earns half the usual credit. |
| Filing language | 0–25 | Positive cosine of mean excerpt embeddings, centered across covered issuers. All 384 BGE dimensions contribute. |

An automated mention has weight `min(1, log(1 + hits) / log(12))`. Reviewed excerpts receive 1.25. Topic vectors also multiply by inverse document frequency capped at 3.2. A candidate needs a shared classification, or both cosine similarities at least 0.35 and two shared topics each weighted at least 1 on both sides. Sector alone cannot qualify. Ties favor more matching classifications, then smaller absolute log market cap ratios and ticker order. Missing signals earn zero. Classification-only ties should be read as a group. The current snapshot has 17 issuers with no qualifying peer.

### Data and limitations

The shipped snapshot covers **4,803 distinct issuers**. Of those, **1,720 have indexed excerpts** and 3,083 have directory information only. Subindustry labels come from the smaller original directory. The index includes 40 reviewed claims and 7,675 automated mentions across 69 topics and 1,737 filing URLs. Two glossary or pre/post-Medicare windows were excluded at import. A fiscal year label denotes a reporting period. Calendar dates come from filing headers. The market snapshot and the filings can differ in age. There is no live market feed.

- [Company directory](https://github.com/datasets/s-and-p-500-companies/tree/a6de961f8a9623c120ecd31faa75b4ccfe50f108) from the datasets project, derived from [Wikipedia](https://en.wikipedia.org/wiki/List_of_S%26P_500_companies). Share classes with the same CIK are aliases. Original StockAtlas coverage adds Modine.
- [SEC submissions mirror](https://huggingface.co/datasets/juand-r/ai-sec-10k-filings-since-2020/tree/6f9d160c13a458decdf5d0ea80715e21db1109c0) by juand-r. The importer selects one candidate per CIK by accession year and accession string. It checks the CIK, accession and primary form, then parses a bounded initial range of the report. It prefers Item 1 and falls back to an early text window if headings are missing. This selection can miss later or additional filings.
- The extractor retains up to ten topic matches per report, ordered by frequency. Each excerpt is a contiguous window in the normalized visible text. A mention may describe a competitor, a risk or another party. Check the filing before attributing a role. Paths imply neither a contract nor future financial gains.
- [Company logos](https://github.com/davidepalazzo/ticker-logos) are used as identifiers. They belong to their respective owners and can become outdated. The frontend uses locally served [Inter](web/inter-LICENSE) and [Lucide](web/lucide-LICENSE). See [model and runtime credits](neural/README.md).

### Architecture

`pipeline/store.py` joins `pipeline/market.json`, `pipeline/snapshot.json`, `pipeline/micro.json` and the reviewed `data.json` by CIK and synchronizes the result into `instance/atlas.db` on startup. Issuer digests skip unchanged rows. In one SQLite transaction the importer replaces changed issuer subgraphs, removes absent rows and updates the FTS5 index. Stop the server before a data rebuild and restart afterward to refresh the in-memory graph.

The API runs weighted BM25 over issuer metadata and individual quotes, with exact ticker and company name checks. A persistent Node subprocess loads the local quantized BGE encoder, verifies asset checksums and encodes search queries. NumPy scores all normalized 384-dimensional excerpt vectors by dot product and keeps each issuer's best match. Combined search (API mode `hybrid`) sums reciprocal ranks with k = 60. Dense retrieval retains at most 100 issuers with scores above or equal to 0.48 and within 0.13 of the best hit. Combined search skips query encoding for exact company identities. The bundled excerpt index supports peer scoring without a query encoder.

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


The similarity test hides all subindustry labels from the scorer, restricts evaluation to the 496 labeled issuers with excerpts and queries the 464 with at least one same-subindustry peer. For each query it counts same-subindustry results in the first five and divides by the smaller of five or the number of available same-subindustry peers. The mean was **53.2% combined**, **45.1% classification only** and **34.7% language only**. This development check uses subindustry as a proxy for similarity. It does not measure real-world competition or validate the unlabeled microcap population.
