// フリマツール - 商品ごとの個別設定ページ
const $$ = (id) => document.getElementById(id);

let pid = 'yahoo';
let items = [];      // [{id, title}]
let itemCfg = {};    // {id: {start, floor, step}}
let meta = {};       // {id: {n, cyc, last, ...}}
let saveTimer = null;

async function loadPlatform(platformId) {
  pid = platformId;
  const data = await chrome.storage.local.get([
    `${pid}_allItemIds`, `${pid}_titles`, `${pid}_itemCfg`, `${pid}_meta`,
  ]);
  const ids = data[`${pid}_allItemIds`] || [];
  const titles = data[`${pid}_titles`] || {};
  itemCfg = data[`${pid}_itemCfg`] || {};
  meta = data[`${pid}_meta`] || {};
  items = ids.map((id) => ({ id, title: titles[id] || '(タイトル不明)' }));
  // 設定済みを先頭に、あとはタイトル順
  items.sort((a, b) => {
    const ca = itemCfg[a.id] ? 0 : 1;
    const cb = itemCfg[b.id] ? 0 : 1;
    if (ca !== cb) return ca - cb;
    return a.title.localeCompare(b.title, 'ja');
  });
  render();
}

function effectiveFloor(cfg, cyc) {
  if (!cfg || !cfg.floor) return null;
  return Math.max(300, Math.round((cfg.floor * Math.pow(0.9, Math.max(0, (cyc || 0) - 1))) / 10) * 10);
}

function render() {
  const q = ($$('search').value || '').toLowerCase();
  const onlyCfg = $$('only-configured').checked;
  const tbody = $$('rows');
  tbody.innerHTML = '';
  let shown = 0;

  for (const it of items) {
    if (q && !it.title.toLowerCase().includes(q)) continue;
    const cfg = itemCfg[it.id];
    if (onlyCfg && !cfg) continue;
    shown++;
    if (shown > 500) break; // 表示上限

    const m = meta[it.id] || {};
    const tr = document.createElement('tr');
    if (cfg) tr.className = 'configured';

    const tdTitle = document.createElement('td');
    tdTitle.className = 'title';
    tdTitle.title = it.title;
    tdTitle.textContent = it.title;
    tr.appendChild(tdTitle);

    for (const field of ['start', 'floor', 'step']) {
      const td = document.createElement('td');
      const input = document.createElement('input');
      input.type = 'number';
      input.className = 'num';
      input.step = field === 'step' ? 50 : 100;
      input.placeholder = field === 'start' ? '例:2980' : field === 'floor' ? '例:2000' : '例:100';
      input.value = cfg && cfg[field] ? cfg[field] : '';
      input.addEventListener('input', () => onEdit(it.id, field, input.value));
      td.appendChild(input);
      tr.appendChild(td);
    }

    const tdCyc = document.createElement('td');
    tdCyc.className = 'cyc';
    const eff = effectiveFloor(cfg, m.cyc);
    tdCyc.textContent = cfg
      ? `${(m.cyc || 0) + 1}周目${eff && eff !== cfg.floor ? `（現下限¥${eff}）` : ''}`
      : '—';
    tr.appendChild(tdCyc);

    const tdClear = document.createElement('td');
    const btn = document.createElement('button');
    btn.className = 'clear';
    btn.textContent = '解除';
    btn.addEventListener('click', async () => {
      delete itemCfg[it.id];
      await persist();
      render();
    });
    tdClear.appendChild(btn);
    tr.appendChild(tdClear);

    tbody.appendChild(tr);
  }

  const cfgCount = Object.keys(itemCfg).length;
  $$('count').textContent = `${shown}件表示 ／ 個別設定 ${cfgCount}件 ／ 全${items.length}件`;
}

function onEdit(id, field, value) {
  const v = parseInt(value);
  if (!itemCfg[id]) itemCfg[id] = {};
  if (v > 0) {
    itemCfg[id][field] = v;
  } else {
    delete itemCfg[id][field];
  }
  // 全フィールド空なら設定自体を削除
  if (!itemCfg[id].start && !itemCfg[id].floor && !itemCfg[id].step) {
    delete itemCfg[id];
  }
  // 入力が落ち着いてから保存（自動保存）
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 600);
}

async function persist() {
  await chrome.storage.local.set({ [`${pid}_itemCfg`]: itemCfg });
  const el = $$('saved');
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 1500);
}

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
    loadPlatform(tab.dataset.platform);
  });
});
$$('search').addEventListener('input', render);
$$('only-configured').addEventListener('change', render);

loadPlatform('yahoo');
