# Graph industry audit

## Scope

The December 15, 2026 pass covered the 5,233 issuers in the packaged graph, including 430 from the archived listing scan. The automated check compared every graph company with the company catalog, checked ticker and SEC issuer ID uniqueness, and checked each industry against its parent sector. It also checked that SIC-based placements match the taxonomy and that filing-reviewed placements carry their review citation. Live issuer additions can change the totals.

For the manual pass, we grouped SIC-based issuers by their raw code, source description and assigned industry. We looked for business-model mismatches across codes and compared companies inside broad groups. We read SEC filings or their locally archived business descriptions for the selected cases. The review used primary activities and segment disclosures where available. Filing-topic mentions can describe suppliers, competitors or risks and did not determine industry.

## Changes

| Change | Issuers | Evidence |
| --- | ---: | --- |
| Commercial furniture and fixtures get their own industry | 3 | [MillerKnoll annual report](https://www.sec.gov/Archives/edgar/data/66382/000006638226000092/mlkn-20260530.htm), [HNI annual report](https://www.sec.gov/Archives/edgar/data/48287/000004828725000084/hni-20241228.htm), [Virco annual report](https://www.sec.gov/Archives/edgar/data/751365/000162828026029849/virc_10k26ars.pdf) |
| Miscellaneous wholesale codes default to Wholesale Distributors | 3 | [SEC SIC 5090 and 5190 definitions](https://www.sec.gov/search-filings/standard-industrial-classification-sic-code-list), [Pool annual report](https://www.sec.gov/Archives/edgar/data/945841/000119312526074833/pool-20251231.htm), [Central Garden & Pet annual report](https://www.sec.gov/Archives/edgar/data/887733/000088773325000041/cent-20250927.htm), [Hydrofarm annual report](https://www.sec.gov/Archives/edgar/data/1695295/000162828025010266/hyfm-20241231.htm) |
| Five reactor developers move out of industrial machinery | 5 | [Terrestrial Energy annual report](https://www.sec.gov/Archives/edgar/data/2019804/000110465926036846/tmb-20251231x10k.htm), [NuScale quarterly report](https://www.sec.gov/Archives/edgar/data/1822966/000182296626000085/smr-20260630.htm), [Terra Innovatum quarterly report](https://www.sec.gov/Archives/edgar/data/2067627/000121390026120810/ea0312348-10q_terra.htm), [newcleo registration](https://www.sec.gov/Archives/edgar/data/2131813/000114036126038802/ny20082989x1_f1.htm), [X-energy quarterly report](https://www.sec.gov/Archives/edgar/data/2088896/000119312526456659/xe-20260930.htm) |
| Other issuer-specific corrections | 19 | Each filing URL is recorded by CIK in [industry_reviews.tsv](pipeline/industry_reviews.tsv) and is exposed on the issuer's graph popup and profile. |

The pass changes 30 classifications. All five reactor developers use filing-backed overrides because SIC 3443 also covers ordinary fabricated plate work. Vestis and One & One Green Technologies are examples of documented exceptions to the wholesale default. They provide uniform rental services and scrap recycling, respectively.

## Still open

There are 64 issuers with a recorded filing review after this pass. The rest carry directory, SIC or screener classifications. The automated checks verify consistency and provenance. The available evidence does not establish that every issuer sits with its closest economic peers.

Remaining review candidates include diversified platforms such as Instacart, issuers in broad finance, digital services and pharmaceutical codes, and companies with no annual report excerpts in the index. Instacart's filing describes a grocery marketplace, retail technology and advertising. Those activities cross the current taxonomy, so its placement needs a taxonomy decision for online marketplaces. An upstream label conflict also remains for SIC 1220. The SEC describes bituminous coal and lignite mining, which matches the graph's Coal group, while the directory's raw SIC description on these records says Silver Ores.

Run the whole-graph checks with `python -m unittest test_web.WebAPI.test_all_graph_classifications_use_catalog_taxonomy test_web.WebAPI.test_audited_groups_have_actual_peers`.
