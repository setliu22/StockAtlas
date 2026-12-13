let ready;
self.onmessage = async ({ data }) => {
  try {
    if (data.assets) {
      const { runtime, vocab, wasm, model } = data.assets;
      const url = URL.createObjectURL(new Blob([runtime], { type: 'text/javascript' }));
      try {
        importScripts(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      const bytes = atob(model);
      const buffer = new Uint8Array(bytes.length);
      for (let i = 0; i < bytes.length; i++) buffer[i] = bytes.charCodeAt(i);
      ready = createEncoder(ort, { vocab, wasm, model: buffer });
      await ready;
      return;
    }
    const embed = await ready;
    self.postMessage({ id: data.id, vector: await embed(data.query, true) });
  } catch (err) {
    self.postMessage({ error: String(err) });
  }
};
