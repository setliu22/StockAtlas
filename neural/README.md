# Local semantic retrieval

Download and open the full **StockAtlas-Neural.html** in a modern desktop browser supporting WebAssembly SIMD and workers. The one-file build includes the model, runtime and notices. It needs more memory than the lightweight build. There are no queries to a remote inference service. Source links deliberately leave the app for SEC.gov.

## Rebuild

Use Python 3.9+ and Node 20. From the project root run

```sh
python3 neural/bundle.py --download --prepare-only
node neural/generate.cjs
node benchmark/run.cjs
python3 neural/bundle.py
```

The first command fetches the pinned model, vocabulary, ONNX Runtime Web 1.17.3 and notices into .models and verifies SHA-256 digests. Use ATLAS_MODELS to change the directory for both Python and Node. The other commands work offline with that cache. The full build also creates the lightweight StockAtlas.html. After changing the data, rerun the last three commands. Unchanged activity texts reuse their vectors. Delete the generated neural/index.json before changing the encoder or tokenizer. The packaged source contains the precomputed index and evaluation query vectors, so the small build and benchmark need no model download.

For regression checks run `node --test tests/*.test.js` and, after building both HTML files, `node neural/browser.cjs` with Playwright and Chromium installed. The browser suite disables networking and loads each HTML file directly.

## How retrieval works

The same WordPiece tokenizer and WebAssembly inference code run in Node and a browser worker. Each record is embedded as role, normalized activity label and source excerpt. The tokenizer handles English BERT casing, accents, punctuation and subwords. Longer inputs are truncated to 510 content tokens. Query inputs use the model's retrieval instruction. The encoder returns the first token representation, normalized to length one, with 384 dimensions.

Each query is compared to every activity by dot product. The best activity determines each company's score and excerpt. **Keywords + meaning** sums reciprocal ranks with a constant of 60 across lexical and neural lists. When the lexical engine identifies an exact activity, the combined search shows its quote. A lexical result can also be a company name or ticker match. Similarity and rank are discovery cues. They cannot establish a business role, satisfy an exclusion, or measure the probability that a filing supports a claim. Both neural methods can return neighbors for an unsupported query.

The map uses the first two principal axes of normalized company means. Topic overlap can be lost when business lines are averaged. Use the excerpt-level **Find similar activities** control for niche business lines. The compact app uses TF-IDF if any required embeddings are absent.

## Sources

- [BAAI BGE small English v1.5 model card](https://huggingface.co/BAAI/bge-small-en-v1.5)
- [Quantized ONNX conversion by Xenova](https://huggingface.co/Xenova/bge-small-en-v1.5/tree/ea104dacec62c0de699686887e3f920caeb4f3e3)
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime/tree/v1.17.3/js/web)

Open Sources in the full app for license texts and third-party notices.
