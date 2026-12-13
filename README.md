# StockAtlas

[Open StockAtlas](https://stockatlas.onrender.com/) · [Try a two-step search](https://stockatlas.onrender.com/?trace=nuclear+energy&range=indirect&result=CRDO)

**Business links** starts with 4,148 annual reports for 3,659 issuers and adds new SEC disclosures. Search a topic or ticker, follow up to three named relationships and check the SEC passage for each step. Filter by filing date to inspect earlier disclosures. A relationship path can suggest a research question. It does not establish a financial benefit.

See [the search and deployment guide](WEB.md#trace-business-links) for the inverted index, ranking, benchmark and incremental SEC updater. GitHub Actions [discovers newly listed issuers](WEB.md#automatic-company-discovery) and checks for new 10-Ks daily. Neon Postgres persists filing excerpts for Business links, and Render serves a local search index.

## Web application

Run `python3 -m pip install -r requirements.txt` and `python3 server.py`, then open [Research](http://127.0.0.1:8765/). Search for a company and select a similarity score to see what it has in common with another business.

**With SEC filing text** means StockAtlas has at least one passage from a company’s annual report. On Research, this filter keeps only comparisons with passages for the selected company and the other company. **Industry match only** means at least one company is missing filing text in StockAtlas. You can still look for its reports on SEC.gov.

The [directory](http://127.0.0.1:8765/?view=directory), [full graph](http://127.0.0.1:8765/network), comparisons and watchlist start with 5,233 companies. The hosted service adds new issuers from Neon. [Exclude microcaps](https://stockatlas.onrender.com/network?cap=exclude) shows only known market caps of $300 million or more. The microcap filter includes unknown sizes. Open [Watchlist](https://stockatlas.onrender.com/?view=saved) and choose **Price charts** for interactive TradingView charts of saved stocks. Profiles and the filing-topic graph combine packaged excerpts with the annual report archive and recurring SEC imports. See the [web app guide](WEB.md) for examples, sources and tests.

## Portable application

[Open the portable app](StockAtlas.html) in a recent browser. Search, graph traversal, comparison and export work locally. Filing links open SEC.gov. On systems that block scripts in downloaded HTML, serve this directory with `python3 -m http.server 8000 --bind 127.0.0.1` and open http://127.0.0.1:8000/.

### Two offline builds

**StockAtlas.html** includes a similarity map based on how companies describe their activities. Select **Find similar activities** below a filing passage to see related descriptions. Both offline demos cover the same 20 companies.

**StockAtlas-Neural.html** also lets you describe what you’re looking for in your own words. Use **Explore by meaning** and try “equipment that keeps servers cold”. Choose **Meaning only** to search by description or **Keywords + meaning** to include keyword matches. Both search the whole sample, even when you filter the graph. The first query loads the model into a browser worker. No server, account or paid API is needed. The large build is distributed separately. See [neural setup](neural/README.md) to reproduce it from source.

## Try one research task

1. Search for **cooling**. In Results, check the excerpt under each company. Select Modine, then **+ Compare**. Add Vertiv and Super Micro Computer from **Compare**.
2. Check which firms have evidence for both liquid cooling and data center cooling. Shared labels appear first. **No passage** means the sample lacks filing text for that activity. Select **Save as JSON** to download the passages, roles, dates and source links. Your browser can save up to four companies for comparison.
3. Click **VRT** in the comparison table to explore nearby companies. Select a line for its quote. The source link asks supporting browsers to highlight the quoted words. Search the filing manually if formatting prevents a highlight.
4. Under **Find links through shared activities**, choose NVIDIA. Each step shows an activity two companies share. A shared activity does not establish a supplier contract. Choose **All activities** to include activities mentioned by a single company, or **Shared activities** to hide them.
5. Switch to **Similarity map** for a view of text similarity. Drag nodes or the background, scroll to zoom and click the percentage to fit. Press / to search.

## Data and methods

This research snapshot covers 20 issuers and 40 curated activity records from FY2024 and FY2025 SEC 10-Ks. Fiscal period labels describe the source period. ISO dates on newly imported records are filing dates. The app does not track later changes, current listings, business materiality or investment returns. Short excerpts facilitate navigation. Review surrounding text and confirm the issuer's role before relying on an inferred relationship.

- The browser uses weighted BM25, activity text, domain synonyms and limited role rules. A negative token such as `-cooling` suppresses matches in this sample. Absence cannot prove a business never performs an activity. Use the role and activity filters to restrict displayed relationships.
- Activity labels form graph hubs. Breadth-first traversal finds shortest paths. The opening desktop overview uses curated node positions. For other networks, a deterministic spring layout tests multiple starting positions and penalizes edge crossings and occluded nodes. Shared mode hides activities found at only one issuer. The detail pane still lists all available activities under the active filters.
- The map projects normalized company averages of BGE activity embeddings (TF-IDF fallback for unindexed snapshots) onto two principal axes of a centered similarity matrix. Small label adjustments reduce overlap. Distances are approximate. Dot colors are assigned by industry and can repeat. Both the projection and layout have quadratic costs. This browser implementation targets small collections.

## Expand the snapshot

See [EDGAR.md](EDGAR.md) for downloading 10-Ks using explicit CIKs and your real contact address. [IMPORT.md](IMPORT.md) describes manual and optional local Ollama extraction. The commands below illustrate one review cycle.

```sh
python3 edgar.py --cik 320193 --contact "$SEC_CONTACT" --industry Technology
# Set SIDECAR to the downloaded .metadata.json path.
python3 importer.py --metadata "$SIDECAR" --ollama http://127.0.0.1:11434/api/generate --output candidate.json
# Review activity labels, roles, source identity and excerpts before merging.
python3 importer.py --metadata "$SIDECAR" --claims candidate.json --merge
python3 build.py
```

The downloader caches filings. Running the app never initiates a download. Only the importer writes reviewed records to data.json. The build validates required fields, ticker uniqueness and SEC URL structure before embedding the snapshot, CSS and JavaScript in StockAtlas.html.

## Verification

The portable build uses the Python standard library. Install requirements.txt before running the full test suite. Run JavaScript tests with Node 20. Browser tests require Playwright and its Chromium browser. They assume the shipped sample and an empty browser profile.

```sh
python3 -m unittest discover
node --test tests/*.test.js
python3 build.py
node benchmark/run.cjs
node smoke.cjs
```

[CompanyBench report](benchmark/report.html) compares word overlap, lexical retrieval, BGE and reciprocal rank fusion on 14 development queries and two no-match checks. The reference set covers the original 12 issuers so later additions cannot silently change it. Expand the judgments and use independent reviewers before treating this as a general retrieval benchmark.
