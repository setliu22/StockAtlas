// English BERT basic tokenization followed by greedy WordPiece for the pinned vocabulary.
function tokenizer(vocabulary) {
  const ids = new Map(vocabulary.split(/\r?\n/).map((s, i) => [s, i]));
  return function encode(text) {
    const words = text
      .normalize('NFD')
      .toLowerCase()
      .replace(/\p{Mn}/gu, '')
      .replace(/[\t\n\r]/g, ' ')
      .replace(/[\p{Cc}\p{Cf}]/gu, '')
      .replace(/([\p{P}\p{Script=Han}!-/:-@\[-`{-~])/gu, ' $1 ')
      .split(/\s+/);
    const result = [ids.get('[CLS]')];
    for (const word of words) {
      if (!word) continue;
      const chars = Array.from(word),
        tokens = [];
      let i = 0;
      while (i < chars.length && chars.length <= 100) {
        let end = chars.length;
        while (end > i) {
          const key = (i ? '##' : '') + chars.slice(i, end).join('');
          if (ids.has(key)) {
            tokens.push(ids.get(key));
            break;
          }
          end--;
        }
        if (end === i) break;
        i = end;
      }
      if (i === chars.length) result.push(...tokens);
      else result.push(ids.get('[UNK]'));
      if (result.length >= 511) break;
    }
    return [...result.slice(0, 511), ids.get('[SEP]')];
  };
}

async function createEncoder(runtime, assets) {
  const encode = tokenizer(assets.vocab);
  runtime.env.wasm.numThreads = 1;
  runtime.env.wasm.wasmPaths = {
    'ort-wasm-simd.wasm': 'data:application/octet-stream;base64,' + assets.wasm,
  };
  const session = await runtime.InferenceSession.create(assets.model, { executionProviders: ['wasm'] });
  return async function embed(text, query = false) {
    const ids = encode(
      (query ? 'Represent this sentence for searching relevant passages: ' : '') + text,
    );
    const tensor = (xs) => new runtime.Tensor('int64', BigInt64Array.from(xs, BigInt), [1, ids.length]);
    const inputs = {
      input_ids: tensor(ids),
      attention_mask: tensor(ids.map(() => 1)),
      token_type_ids: tensor(ids.map(() => 0)),
    };
    const output = (await session.run(inputs)).last_hidden_state;
    if (output.dims[2] !== 384) throw Error('Unexpected encoder shape');
    const cls = output.data.slice(0, 384);
    const norm = Math.hypot(...cls);
    if (!Number.isFinite(norm) || !norm) throw Error('Invalid embedding');
    return Array.from(cls, (x) => +(x / norm).toFixed(7));
  };
}
if (typeof module !== 'undefined') module.exports = { createEncoder, tokenizer };
