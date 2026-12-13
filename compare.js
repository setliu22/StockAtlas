// Local research shortlist. The export always includes original quotes and URLs.
function setupComparison(data, link, openCompany) {
  const companies = new Map(data.map((c) => [c.ticker, c]));
  const key = 'stockatlas.comparison.v1';
  const dialog = $('comparison');
  let saved = [];
  try {
    const loaded = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(loaded)) saved = uniq(loaded.filter((t) => companies.has(t))).slice(0, 4);
  } catch (_) {
    /* Some file:// environments disable local storage. */
  }

  function update() {
    $('compareCount').textContent = saved.length;
    const pin = $('pin');
    if (pin) {
      const selected = saved.includes(pin.dataset.ticker);
      pin.textContent = selected ? '✓ In comparison' : '+ Compare';
      pin.setAttribute('aria-pressed', selected);
      if (!selected && saved.length === 4) pin.textContent = 'Edit comparison';
    }
  }
  function toggle(ticker) {
    if (saved.includes(ticker)) saved = saved.filter((t) => t !== ticker);
    else if (saved.length < 4) saved.push(ticker);
    else {
      show();
      return;
    }
    try {
      localStorage.setItem(key, JSON.stringify(saved));
    } catch (_) {}
    update();
    if (dialog.open) render();
  }
  function render() {
    const choices = data
      .filter((c) => !saved.includes(c.ticker))
      .sort((a, b) => a.name.localeCompare(b.name));
    $('addPick').replaceChildren(new Option('Add a company…', ''));
    choices.forEach((c) => $('addPick').add(new Option(c.name + ' (' + c.ticker + ')', c.ticker)));
    $('addPick').disabled = saved.length === 4;
    $('download').disabled = !saved.length;
    const items = saved.map((t) => companies.get(t));
    const labels = uniq(items.flatMap((c) => c.activities.map((a) => a.label)));
    const matches = (c, l) => c.activities.filter((a) => a.label === l);
    const freq = (l) => items.filter((c) => matches(c, l).length).length;
    labels.sort((a, b) => freq(b) - freq(a) || a.localeCompare(b));
    const table = $('matrix');
    if (!items.length) {
      table.textContent =
        'Choose up to four companies to compare their activities and SEC filing passages.';
      return;
    }
    const headers = items
      .map(
        (c) =>
          '<th scope="col"><button class="remove" aria-label="Remove ' +
          esc(c.ticker) +
          '" data-remove="' +
          esc(c.ticker) +
          '">×</button><button class="opener" data-open="' +
          esc(c.ticker) +
          '">' +
          esc(c.ticker) +
          '</button><small>' +
          esc(c.name) +
          '</small></th>',
      )
      .join('');
    table.innerHTML =
      '<table><thead><tr><th scope="col">Activity</th>' +
      headers +
      '</tr></thead><tbody>' +
      labels
        .map(
          (l) =>
            '<tr><th scope="row">' +
            esc(title(l)) +
            (freq(l) > 1 ? '<small>Shared by ' + freq(l) + '</small>' : '') +
            '</th>' +
            items
              .map(
                (c) =>
                  '<td>' +
                  (matches(c, l)
                    .map(
                      (a) =>
                        '<b>' +
                        esc(a.role) +
                        '</b><blockquote>“' +
                        esc(a.quote) +
                        '”</blockquote>' +
                        link(a, '10-K · ' + a.date),
                    )
                    .join('<hr>') || '<small>No passage</small>') +
                  '</td>',
              )
              .join('') +
            '</tr>',
        )
        .join('') +
      '</tbody></table>';
    table.scrollTop = 0;
  }
  function show() {
    render();
    if (!dialog.open) dialog.showModal();
  }
  $('compare').onclick = show;
  $('addPick').onchange = (e) => {
    if (e.target.value) toggle(e.target.value);
  };
  $('matrix').onclick = (e) => {
    const { remove, open } = e.target.dataset;
    if (remove) toggle(remove);
    if (open) {
      dialog.close();
      openCompany(open);
    }
  };
  $('download').onclick = () => {
    const file = new Blob(
      [
        JSON.stringify(
          saved.map((t) => companies.get(t)),
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    );
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = 'StockAtlas-evidence.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  update();
  return (ticker) => {
    $('pin').dataset.ticker = ticker;
    $('pin').onclick = () => toggle(ticker);
    update();
  };
}
