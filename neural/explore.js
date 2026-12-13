// Similarity is a discovery aid. Keep this list distinct from normal search.
function setupDiscovery(index, data, engine, open) {
  const dialog = $('discovery'),
    form = $('meaningForm'),
    status = $('meaningStatus'),
    list = $('neighbors');
  let worker,
    sequence = 0,
    last;
  const bundle = $('modelBundle');
  const full = !!(index && bundle);
  $('semantic').hidden = !full;
  form.hidden = !full;
  function reset() {
    sequence++;
    list.replaceChildren();
    status.textContent = '';
    $('runMeaning').disabled = false;
  }
  function show() {
    if (!dialog.open) dialog.showModal();
  }
  function render(hits, labels) {
    list.replaceChildren();
    for (const hit of hits) {
      const company = data.find((c) => c.ticker === hit.ticker);
      const button = document.createElement('button');
      button.className = 'row';
      button.innerHTML =
        '<span><b>' +
        esc(company.name) +
        '</b> · ' +
        esc(company.ticker) +
        '<small>' +
        esc(title(hit.activity.label)) +
        ' · ' +
        esc(hit.activity.role) +
        '</small>' +
        '<span class="excerpt">“' +
        esc(hit.activity.quote) +
        '”</span></span><small>' +
        esc(labels(hit)) +
        '</small>';
      button.onclick = () => {
        dialog.close();
        open(company, hit.activity);
      };
      list.append(button);
    }
    if (!hits.length) status.textContent = 'No other companies in this sample.';
  }
  function fail() {
    if (worker) worker.terminate();
    worker = null;
    reset();
    status.textContent =
      'The search model could not start in this browser. Try the main search or update your browser.';
  }
  function displayQuery(query, vector) {
    const lexical = engine.search(query);
    const ranked = index.rank(vector);
    const byTicker = new Map(ranked.map((r) => [r.ticker, r]));
    const hybrid = $('meaningMethod').value === 'hybrid';
    const order = hybrid
      ? ActivityVectors.fuse(
          lexical,
          ranked.map((r) => r.ticker),
        )
      : ranked.map((r) => r.ticker);
    const results = order.slice(0, 5).map((t) => {
      const hit = byTicker.get(t);
      const evidence = hybrid && engine.evidence(query, t);
      return evidence ? { ...hit, activity: evidence } : hit;
    });
    status.textContent =
      'Top suggestions for “' +
      query +
      '” across all companies in the sample. ' +
      (hybrid
        ? 'The labels show whether keyword search also found the company.'
        : 'A higher number means the passages are closer in meaning.');
    render(results, (h) =>
      hybrid
        ? lexical.includes(h.ticker)
          ? 'Keywords + meaning'
          : 'Meaning only'
        : 'Similarity ' + h.score.toFixed(2),
    );
  }
  function search() {
    const query = $('meaningQuery').value.trim();
    reset();
    if (!query) return;
    if (last?.query === query) {
      displayQuery(query, last.vector);
      return;
    }
    status.textContent = worker ? 'Searching locally…' : 'Loading the search model in your browser…';
    $('runMeaning').disabled = true;
    try {
      if (!worker) {
        const assets = JSON.parse(bundle.textContent);
        const url = URL.createObjectURL(new Blob([assets.worker], { type: 'text/javascript' }));
        worker = new Worker(url);
        URL.revokeObjectURL(url);
        worker.onerror = fail;
        worker.onmessage = ({ data: response }) => {
          if (response.error) {
            fail();
            return;
          }
          if (response.id !== sequence) return;
          $('runMeaning').disabled = false;
          last = { query: $('meaningQuery').value.trim(), vector: response.vector };
          displayQuery(last.query, last.vector);
        };
        worker.postMessage({ assets });
      }
      worker.postMessage({ query, id: sequence });
    } catch (err) {
      fail();
    }
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    search();
  };
  $('meaningQuery').oninput = reset;
  $('meaningMethod').onchange = search;
  dialog.onclose = reset;
  $('semantic').onclick = () => {
    reset();
    $('discoveryTitle').textContent = 'Explore by meaning';
    $('meaningQuery').value = $('query').value.trim();
    show();
    $('meaningQuery').focus();
    if ($('meaningQuery').value) search();
  };
  return (company, activity) => {
    if (!index) return;
    const button = document.createElement('button');
    button.id = 'similar';
    button.textContent = 'Find similar activities';
    button.onclick = () => {
      reset();
      $('discoveryTitle').textContent = 'Similar to ' + company.ticker + ' · ' + title(activity.label);
      $('meaningQuery').value = '';
      const hits = index
        .similar(activity)
        .filter((h) => h.ticker !== company.ticker)
        .slice(0, 5);
      status.textContent =
        'Activities at other companies with similar descriptions. A higher number means the passages are closer in meaning.';
      render(hits, (h) => 'Similarity ' + h.score.toFixed(2));
      show();
    };
    $('detail').querySelector('.evidence').append(button);
  };
}
