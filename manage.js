// フリマツール - 商品ごとの個別設定ページ
// 3サービス連動: R番号（無ければタイトル一致）で同一商品を束ね、設定を自動で相互反映する
const $$ = (id) => document.getElementById(id);

const PIDS = ['yahoo', 'mercari', 'rakuma'];
const PID_LABEL = { yahoo: 'ヤフ', mercari: 'メル', rakuma: 'ラク' };

let pid = 'yahoo';
let items = [];        // 現在タブの [{id, title}]
let itemCfg = {};      // 現在タブの {id: {start, floor, step}}
let meta = {};         // 現在タブの {id: {n, cyc, ...}}
let all = {};          // 全サービス {pid: {ids, titles}}
let keyIndex = {};     // {pid: Map(連動キー -> [ids])}
let dirty = new Set(); // 保存待ちの編集済みid
let saveTimer = null;

// タイトル正規化（空白除去＋小文字化）
function normTitle(title) {
  return String(title || '').replace(/\s+/g, '').toLowerCase();
}

// R番号抽出
function rNumOf(title) {
  const m = String(title || '').match(/R(\d{2,4})(?!\d)/);
  return m ? m[1] : null;
}

// 他サービス p の中から title と同一商品とみなせる商品IDを探す。
// 優先順: ①R番号一致 ②正規化タイトル完全一致 ③片方がもう片方を含む
// （ヤフはタイトルに検索ワードを付け足す運用のため、包含も同一とみなす。
//   誤マッチ防止のため包含判定は16文字以上のタイトル同士に限定）
function matchIdsIn(p, title) {
  const r = rNumOf(title);
  if (r) return keyIndex[p].r.get(r) || [];
  const norm = normTitle(title);
  if (!norm) return [];
  const exact = keyIndex[p].t.get(norm) || [];
  if (exact.length > 0) return exact;
  if (norm.length >= 16) {
    return keyIndex[p].list
      .filter((e) => !e.r && e.norm.length >= 16 && (e.norm.includes(norm) || norm.includes(e.norm)))
      .map((e) => e.id);
  }
  return [];
}

async function loadAll() {
  const keys = [];
  for (const p of PIDS) keys.push(`${p}_allItemIds`, `${p}_titles`);
  const data = await chrome.storage.local.get(keys);
  all = {};
  keyIndex = {};
  for (const p of PIDS) {
    const ids = data[`${p}_allItemIds`] || [];
    const titles = data[`${p}_titles`] || {};
    all[p] = { ids, titles };
    const r = new Map();
    const t = new Map();
    const list = [];
    for (const id of ids) {
      const title = titles[id];
      const rn = rNumOf(title);
      const norm = normTitle(title);
      if (rn) {
        if (!r.has(rn)) r.set(rn, []);
        r.get(rn).push(id);
      }
      if (norm) {
        if (!t.has(norm)) t.set(norm, []);
        t.get(norm).push(id);
      }
      list.push({ id, norm, r: rn });
    }
    keyIndex[p] = { r, t, list };
  }
}

async function loadPlatform(platformId) {
  pid = platformId;
  await loadAll();
  const data = await chrome.storage.local.get([`${pid}_itemCfg`, `${pid}_meta`]);
  itemCfg = data[`${pid}_itemCfg`] || {};
  meta = data[`${pid}_meta`] || {};
  items = all[pid].ids.map((id) => ({ id, title: all[pid].titles[id] || '(タイトル不明)' }));
  items.sort((a, b) => {
    const ca = itemCfg[a.id] ? 0 : 1;
    const cb = itemCfg[b.id] ? 0 : 1;
    if (ca !== cb) return ca - cb;
    return a.title.localeCompare(b.title, 'ja');
  });
  dirty.clear();
  render();
}

function effectiveFloor(cfg, cyc) {
  // 実効下限の表示は「深追い」ONの商品のみ（OFFは下限固定なので表示不要）
  if (!cfg || !cfg.deep) return null;
  const base = cfg.floor || (cfg.start ? cfg.start - 1500 : null);
  if (!base) return null;
  return Math.max(300, Math.round((base * Math.pow(0.9, Math.max(0, (cyc || 0) - 1))) / 10) * 10);
}

// この商品と連動する他サービスのラベル（例: "メル・ラク"）
function linkedLabel(title) {
  const others = [];
  for (const p of PIDS) {
    if (p === pid) continue;
    if (matchIdsIn(p, title).length > 0) others.push(PID_LABEL[p]);
  }
  return others.length > 0 ? `⇄${others.join('・')}` : '';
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
    if (shown > 500) break;

    const m = meta[it.id] || {};
    const tr = document.createElement('tr');
    if (cfg) tr.className = 'configured';

    const tdTitle = document.createElement('td');
    tdTitle.className = 'title';
    tdTitle.title = it.title;
    const link = linkedLabel(it.title);
    tdTitle.innerHTML = '';
    tdTitle.textContent = it.title;
    if (link) {
      const badge = document.createElement('span');
      badge.className = 'link-badge';
      badge.textContent = link;
      tdTitle.appendChild(badge);
    }
    tr.appendChild(tdTitle);

    // 実際に使われる自動値（空欄時のプレースホルダとして表示）
    const autoStart = (cfg && cfg.start) || m.sp || null;
    const autoFloor = (cfg && cfg.floor) || (autoStart ? Math.max(300, autoStart - 1500) : null);
    const autoHints = {
      start: m.sp ? `自動:${m.sp}` : '未記録',
      floor: autoFloor ? `自動:${autoFloor}` : '—',
      step: '自動:100',
    };
    for (const field of ['start', 'floor', 'step']) {
      const td = document.createElement('td');
      const input = document.createElement('input');
      input.type = 'number';
      input.className = 'num';
      input.step = field === 'step' ? 50 : 100;
      input.placeholder = autoHints[field];
      input.value = cfg && cfg[field] ? cfg[field] : '';
      input.addEventListener('input', () => onEdit(it.id, field, input.value));
      td.appendChild(input);
      tr.appendChild(td);
    }

    // 深追いチェック（3周目以降に下限を10%ずつ下げるか）
    const tdDeep = document.createElement('td');
    const deepCb = document.createElement('input');
    deepCb.type = 'checkbox';
    deepCb.checked = !!(cfg && cfg.deep);
    deepCb.addEventListener('change', () => onEditDeep(it.id, deepCb.checked));
    tdDeep.appendChild(deepCb);
    tr.appendChild(tdDeep);

    const tdCyc = document.createElement('td');
    tdCyc.className = 'cyc';
    // 周回数＋現在の価格レンジ（開始⇄実効下限）を円で表示
    const eff = effectiveFloor(cfg, m.cyc);
    const dispFloor = eff || autoFloor;
    tdCyc.textContent = autoStart
      ? `${(m.cyc || 0) + 1}周目 ¥${autoStart.toLocaleString()}⇄¥${(dispFloor || 300).toLocaleString()}`
      : '—';
    tr.appendChild(tdCyc);

    const tdClear = document.createElement('td');
    const btn = document.createElement('button');
    btn.className = 'clear';
    btn.textContent = '解除';
    btn.addEventListener('click', async () => {
      delete itemCfg[it.id];
      dirty.add(it.id);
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
  if (!itemCfg[id].start && !itemCfg[id].floor && !itemCfg[id].step && !itemCfg[id].deep) {
    delete itemCfg[id];
  }
  dirty.add(id);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 600);
}

// 深追いフラグの切替（他の欄が空でもフラグ単独で保存できる）
function onEditDeep(id, checked) {
  if (!itemCfg[id]) itemCfg[id] = {};
  if (checked) {
    itemCfg[id].deep = true;
  } else {
    delete itemCfg[id].deep;
  }
  if (!itemCfg[id].start && !itemCfg[id].floor && !itemCfg[id].step && !itemCfg[id].deep) {
    delete itemCfg[id];
  }
  dirty.add(id);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 600);
}

async function persist() {
  // 全サービスの設定を読み、編集分を連動反映して書き戻す
  const data = await chrome.storage.local.get(PIDS.map((p) => `${p}_itemCfg`));
  const cfgs = {};
  for (const p of PIDS) cfgs[p] = data[`${p}_itemCfg`] || {};
  cfgs[pid] = itemCfg;

  const linkOn = $$('link-platforms').checked;
  if (linkOn) {
    for (const id of dirty) {
      const title = all[pid].titles[id];
      const cfg = itemCfg[id] || null;
      for (const other of PIDS) {
        if (other === pid) continue;
        for (const oid of matchIdsIn(other, title)) {
          if (cfg) {
            cfgs[other][oid] = { ...cfg };
          } else {
            delete cfgs[other][oid];
          }
        }
      }
    }
  }

  const updates = {};
  for (const p of PIDS) updates[`${p}_itemCfg`] = cfgs[p];
  await chrome.storage.local.set(updates);
  dirty.clear();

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
