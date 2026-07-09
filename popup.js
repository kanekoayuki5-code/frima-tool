// フリマツール - ポップアップ制御（マルチプラットフォーム対応）
const $ = (id) => document.getElementById(id);

const els = {
  fetchBtn: $('btn-fetch-list'),
  startBtn: $('btn-start'),
  stopBtn: $('btn-stop'),
  resetBtn: $('btn-reset'),
  reduceAmt: $('reduce-amount'),
  minPrice: $('min-price'),
  intervalMs: $('interval-ms'),
  filterCat: $('filter-category'),
  filterKw: $('filter-keyword'),
  filterEx: $('filter-exclude'),
  presetWinterBtn: $('btn-preset-winter'),
  applyFilterBtn: $('btn-apply-filter'),
  autoEnabled: $('auto-enabled'),
  autoTime: $('auto-time'),
  autoCycle: $('auto-cycle'),
  autoSeason: $('auto-season'),
  autoSaveBtn: $('btn-auto-save'),
  autoStatus: $('auto-status'),
  relistCopyBtn: $('btn-relist-copy'),
  relistMeta: $('relist-meta'),
  filterMeta: $('filter-meta'),
  listMeta: $('list-meta'),
  progress: $('progress'),
  progressText: $('progress-text'),
  log: $('log'),
  headerStatus: $('header-status'),
};

// プラットフォームレジストリ
const PLATFORMS = {};
function registerPlatform(p) { PLATFORMS[p.id] = p; }
if (window.__YahooPlatform) registerPlatform(window.__YahooPlatform);
if (window.__MercariPlatform) registerPlatform(window.__MercariPlatform);
if (window.__RakumaPlatform) registerPlatform(window.__RakumaPlatform);

let currentPlatformId = 'yahoo';

function getPlatform() {
  return PLATFORMS[currentPlatformId];
}

// アンカー要素から商品名を抽出（"商品画像"等の汎用altは除外し、テキストを優先）
function pickTitleFromAnchor(a) {
  const img = a.querySelector('img');
  const isJunk = (t) => !t || /^(商品)?画像$|^(no\s?)?image$|^写真$|^thumbnail$/i.test(t.trim());
  const cands = [
    (a.textContent || '').replace(/\s+/g, ' ').trim(),
    a.getAttribute('aria-label') || '',
    (img && img.getAttribute('alt')) || '',
  ];
  for (const c of cands) {
    const t = (c || '').trim();
    if (t && !isJunk(t)) return t;
  }
  return '';
}

// メルカリのカテゴリ階層に沿ったカテゴリ → タイトル照合キーワード群。
// あるカテゴリは「words のいずれかがタイトルに含まれれば一致（OR）」で判定する。
const CATEGORY_GROUPS = [
  {
    group: 'トップス',
    items: [
      { label: 'Tシャツ/カットソー', words: ['tシャツ', 'ｔシャツ', 'カットソー', '半袖t', 'ロンt', '長袖t'] },
      { label: 'シャツ/ブラウス', words: ['シャツ', 'ブラウス', 'ワイシャツ', 'yシャツ', 'ネルシャツ', 'bdシャツ', 'ボタンダウン', '開襟', 'デニムシャツ', 'チェックシャツ'], exclude: ['tシャツ', 'ｔシャツ', 'ポロシャツ', 'カットソー', 'スウェットシャツ'] },
      { label: 'ポロシャツ', words: ['ポロシャツ', 'ポロ'] },
      { label: 'パーカー', words: ['パーカー', 'フーディ', 'プルオーバー'] },
      { label: 'スウェット/トレーナー', words: ['スウェット', 'スエット', 'トレーナー'] },
      { label: 'ニット/セーター', words: ['ニット', 'セーター'], exclude: ['カットソー'] },
      { label: 'カーディガン', words: ['カーディガン', 'カーデ'] },
      { label: 'ベスト', words: ['ベスト', 'ジレ'] },
      { label: 'タンクトップ', words: ['タンクトップ', 'タンク'] },
    ],
  },
  {
    group: 'アウター',
    items: [
      { label: 'ジャケット', words: ['ジャケット', 'テーラード', 'gジャン', 'デニムジャケット'] },
      { label: 'ブルゾン/ジャンパー', words: ['ブルゾン', 'ジャンパー', 'ma-1', 'スカジャン'] },
      { label: 'コート', words: ['コート', 'トレンチ', 'チェスター', 'ステンカラー'] },
      { label: 'ダウン', words: ['ダウン', 'ダウンジャケット', 'ダウンベスト'] },
    ],
  },
  {
    group: 'ボトムス',
    items: [
      { label: 'パンツ/スラックス', words: ['パンツ', 'スラックス', 'チノパン', 'カーゴ', 'ワイドパンツ'] },
      { label: 'ジーンズ/デニム', words: ['ジーンズ', 'デニム', 'ジーパン', 'ジーンズ'] },
      { label: 'スカート', words: ['スカート'] },
      { label: 'ショートパンツ', words: ['ショートパンツ', 'ハーフパンツ', '短パン'] },
    ],
  },
  {
    group: 'ワンピース/その他衣類',
    items: [
      { label: 'ワンピース', words: ['ワンピース', 'ワンピ'] },
      { label: 'オールインワン/つなぎ', words: ['オールインワン', 'サロペット', 'つなぎ', 'オーバーオール'] },
      { label: 'スーツ/セットアップ', words: ['スーツ', 'セットアップ'] },
    ],
  },
  {
    group: '靴',
    items: [
      { label: 'スニーカー', words: ['スニーカー'] },
      { label: 'ブーツ', words: ['ブーツ'] },
      { label: 'パンプス/ヒール', words: ['パンプス', 'ヒール'] },
      { label: 'サンダル', words: ['サンダル'] },
      { label: '革靴/ローファー', words: ['革靴', 'ローファー', 'ドレスシューズ'] },
    ],
  },
  {
    group: 'ブランド',
    items: [
      { label: 'Carhartt', words: ['carhartt', 'カーハート'] },
      { label: 'Ralph Lauren', words: ['ralph lauren', 'ralph', 'ラルフローレン', 'ポロラルフ'] },
      { label: 'Polo (POLO/POLO GOLF)', words: ['polo golf', 'polo sport', ' polo ', 'ポロゴルフ'], exclude: ['ralph'] },
      { label: 'Nike', words: ['nike', 'ナイキ', 'air jordan', 'エアジョーダン'] },
      { label: 'Jordan', words: ['jordan', 'ジョーダン'] },
      { label: 'adidas', words: ['adidas', 'アディダス'] },
      { label: 'New Balance', words: ['new balance', 'ニューバランス'] },
      { label: 'PUMA', words: ['puma', 'プーマ'] },
      { label: 'Reebok', words: ['reebok', 'リーボック'] },
      { label: 'Champion', words: ['champion', 'チャンピオン'] },
      { label: 'FILA', words: ['fila', 'フィラ'] },
      { label: 'CONVERSE', words: ['converse', 'コンバース'] },
      { label: 'VANS', words: ['vans', 'バンズ'] },
      { label: 'The North Face', words: ['north face', 'ノースフェイス'] },
      { label: 'Columbia', words: ['columbia', 'コロンビア'] },
      { label: 'mont-bell', words: ['mont-bell', 'montbell', 'モンベル'] },
      { label: 'Patagonia', words: ['patagonia', 'パタゴニア'] },
      { label: 'Helly Hansen', words: ['helly hansen', 'ヘリーハンセン'] },
      { label: 'snow peak', words: ['snow peak', 'スノーピーク'] },
      { label: "ARC'TERYX", words: ['arc’teryx', 'arcteryx', 'アークテリクス'] },
      { label: 'MAMMUT', words: ['mammut', 'マムート'] },
      { label: 'Harley-Davidson', words: ['harley', 'ハーレー'] },
      { label: 'Tommy Hilfiger', words: ['tommy hilfiger', 'tommy', 'トミーヒルフィガー'] },
      { label: 'Calvin Klein', words: ['calvin klein', ' ck ', 'カルバンクライン'] },
      { label: 'Paul Smith', words: ['paul smith', 'ポールスミス'] },
      { label: 'Brooks Brothers', words: ['brooks brothers', 'ブルックスブラザーズ'] },
      { label: 'LACOSTE', words: ['lacoste', 'ラコステ'] },
      { label: 'Fred Perry', words: ['fred perry', 'フレッドペリー'] },
      { label: 'ETRO', words: ['etro', 'エトロ'] },
      { label: 'EMPORIO ARMANI', words: ['armani', 'アルマーニ'] },
      { label: 'DIESEL', words: ['diesel', 'ディーゼル'] },
      { label: "LEVI'S", words: ["levi's", 'levis', 'levi’s', 'リーバイス'] },
      { label: 'Wrangler', words: ['wrangler', 'ラングラー'] },
      { label: 'Lee', words: ['lee'] },
      { label: 'Dickies', words: ['dickies', 'ディッキーズ'] },
      { label: 'RED WING', words: ['red wing', 'レッドウィング'] },
      { label: 'BURBERRY', words: ['burberry', 'バーバリー'] },
      { label: 'GUCCI', words: ['gucci', 'グッチ'] },
      { label: 'PRADA', words: ['prada', 'プラダ'] },
      { label: 'COACH', words: ['coach', 'コーチ'] },
      { label: 'PORTER', words: ['porter', 'ポーター', '吉田カバン'] },
      { label: 'KITH', words: ['kith'] },
      { label: 'STUSSY', words: ['stussy', 'stüssy', 'ステューシー'] },
      { label: 'Supreme', words: ['supreme', 'シュプリーム'] },
      { label: 'WTAPS', words: ['wtaps'] },
      { label: 'NEIGHBORHOOD', words: ['neighborhood', 'ネイバーフッド'] },
      { label: 'A BATHING APE / BAPE', words: ['bathing ape', 'bape', 'ベイプ'] },
      { label: 'XLARGE', words: ['xlarge', 'エクストララージ'] },
      { label: 'FR2', words: ['fr2', '#fr2'] },
      { label: 'RATS', words: ['rats'] },
      { label: 'sacai', words: ['sacai', 'サカイ'] },
      { label: 'MHL.', words: ['mhl.', 'mhl '] },
      { label: 'Ron Herman', words: ['ron herman', 'rhc', 'ロンハーマン'] },
      { label: 'BEAUTY&YOUTH / UNITED ARROWS', words: ['beauty&youth', 'beauty & youth', 'united arrows', 'ユナイテッドアローズ'] },
      { label: 'URBAN RESEARCH', words: ['urban research', 'アーバンリサーチ'] },
      { label: 'nano・universe', words: ['nano・universe', 'nano universe', 'ナノユニバース'] },
      { label: 'BALR.', words: ['balr.', 'balr '] },
      { label: 'GRAMICCI', words: ['gramicci', 'グラミチ'] },
      { label: 'PEARLY GATES', words: ['pearly gates', 'パーリーゲイツ'] },
      { label: 'le coq sportif', words: ['le coq sportif', 'ルコックスポルティフ'] },
      { label: '鎌倉シャツ', words: ['鎌倉シャツ'] },
      { label: 'SHIPS', words: ['ships'] },
      { label: 'graniph', words: ['graniph', 'グラニフ'] },
      { label: 'HYSTERIC GLAMOUR', words: ['hysteric glamour', 'ヒステリックグラマー'] },
      { label: 'DSQUARED2', words: ['dsquared2', 'dsquared', 'ディースクエアード'] },
    ],
  },
  {
    group: 'バッグ/小物',
    items: [
      { label: 'バッグ', words: ['バッグ', 'バック', 'トート', 'リュック', 'ショルダー', 'ボストン'] },
      { label: '帽子', words: ['帽子', 'キャップ', 'ハット', 'ニット帽', 'cap'] },
      { label: '財布', words: ['財布', 'ウォレット'] },
      { label: 'ベルト', words: ['ベルト'] },
      { label: 'マフラー/ストール', words: ['マフラー', 'ストール', 'スカーフ'] },
      { label: '時計', words: ['時計', 'ウォッチ', 'watch'] },
      { label: 'アクセサリー', words: ['ネックレス', 'ブレスレット', 'ピアス', 'イヤリング', 'リング', '指輪'] },
    ],
  },
];

// label → {words, exclude} の逆引き（小文字化）
const CATEGORY_DEF = {};
for (const g of CATEGORY_GROUPS) {
  for (const it of g.items) {
    CATEGORY_DEF[it.label] = {
      words: (it.words || []).map((w) => w.toLowerCase()),
      exclude: (it.exclude || []).map((w) => w.toLowerCase()),
    };
  }
}

// タイトルが指定カテゴリに該当するか（words のいずれかを含み、exclude を含まない）
function titleMatchesCategory(lowerTitle, label) {
  const def = CATEGORY_DEF[label];
  if (!def) return false;
  if (def.exclude.some((w) => lowerTitle.includes(w))) return false;
  return def.words.some((w) => lowerTitle.includes(w));
}

// カテゴリ選択をチェックボックス（複数選択可）で生成
function buildCategoryDropdown() {
  if (!els.filterCat) return;
  els.filterCat.innerHTML = '';
  for (const g of CATEGORY_GROUPS) {
    const gl = document.createElement('div');
    gl.className = 'cat-group-label';
    gl.textContent = g.group;
    els.filterCat.appendChild(gl);
    for (const it of g.items) {
      const label = document.createElement('label');
      label.className = 'cat-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'cat-cb';
      cb.value = it.label;
      const span = document.createElement('span');
      span.textContent = it.label;
      label.appendChild(cb);
      label.appendChild(span);
      els.filterCat.appendChild(label);
    }
  }
}

// チェックされているカテゴリのラベル配列を返す
function getCheckedCategories() {
  if (!els.filterCat) return [];
  return [...els.filterCat.querySelectorAll('.cat-cb:checked')].map((cb) => cb.value);
}

function setAllCategories(checked) {
  if (!els.filterCat) return;
  els.filterCat.querySelectorAll('.cat-cb').forEach((cb) => { cb.checked = checked; });
}

function logMsg(msg, type = 'info') {
  const line = document.createElement('div');
  line.className = `log-${type}`;
  const ts = new Date().toLocaleTimeString('ja-JP', { hour12: false });
  line.textContent = `[${ts}] ${msg}`;
  els.log.appendChild(line);
  els.log.scrollTop = els.log.scrollHeight;
  while (els.log.children.length > 100) {
    els.log.removeChild(els.log.firstChild);
  }
}

// プラットフォームごとに状態を分離
function getStateKeys(platformId) {
  return [
    `${platformId}_itemIds`,
    `${platformId}_allItemIds`,
    `${platformId}_titles`,
    `${platformId}_queue`,
    `${platformId}_processed`,
    `${platformId}_failed`,
    `${platformId}_skipped`,
    `${platformId}_log`,
  ];
}

async function getState() {
  const keys = [
    ...getStateKeys(currentPlatformId),
    'running', 'currentPlatform', 'config',
  ];
  const data = await chrome.storage.local.get(keys);
  return {
    itemIds: data[`${currentPlatformId}_itemIds`] || [],
    allItemIds: data[`${currentPlatformId}_allItemIds`] || [],
    titles: data[`${currentPlatformId}_titles`] || {},
    queue: data[`${currentPlatformId}_queue`] || [],
    processed: data[`${currentPlatformId}_processed`] || [],
    failed: data[`${currentPlatformId}_failed`] || [],
    skipped: data[`${currentPlatformId}_skipped`] || [],
    running: !!data.running,
    currentPlatform: data.currentPlatform,
    config: data.config || {},
  };
}

async function setState(updates) {
  const prefixed = {};
  for (const [k, v] of Object.entries(updates)) {
    if (['running', 'currentPlatform', 'config', 'currentItemId'].includes(k)) {
      prefixed[k] = v;
    } else {
      prefixed[`${currentPlatformId}_${k}`] = v;
    }
  }
  await chrome.storage.local.set(prefixed);
}

async function refreshUI() {
  const s = await getState();
  const total = s.itemIds.length;
  const done = s.processed.length + s.failed.length + s.skipped.length;
  els.progress.max = Math.max(total, 1);
  els.progress.value = done;
  els.progressText.textContent = `${done} / ${total}（成功 ${s.processed.length} / 失敗 ${s.failed.length} / スキップ ${s.skipped.length}）`;
  els.listMeta.textContent = total > 0
    ? `${total}件取得済み（残り${s.queue.length}件）`
    : '未取得';

  const running = s.running && s.currentPlatform === currentPlatformId;
  els.startBtn.disabled = s.running || s.queue.length === 0;
  els.stopBtn.disabled = !running;
  els.fetchBtn.disabled = s.running;
  els.applyFilterBtn.disabled = s.running || s.allItemIds.length === 0;

  const titleCount = Object.values(s.titles).filter((t) => t && t.trim()).length;
  if (s.allItemIds.length > 0) {
    const filtered = s.itemIds.length < s.allItemIds.length;
    els.filterMeta.textContent = filtered
      ? `絞込中: ${s.itemIds.length} / ${s.allItemIds.length}件（タイトル取得 ${titleCount}件）`
      : `全${s.allItemIds.length}件が対象（タイトル取得 ${titleCount}件）`;
  } else {
    els.filterMeta.textContent = '';
  }

  if (running) {
    els.headerStatus.textContent = '実行中';
    els.headerStatus.className = 'status-pill running';
  } else if (s.running) {
    els.headerStatus.textContent = `${PLATFORMS[s.currentPlatform]?.name || s.currentPlatform}実行中`;
    els.headerStatus.className = 'status-pill running';
  } else {
    els.headerStatus.textContent = total > 0 ? '準備完了' : '待機中';
    els.headerStatus.className = 'status-pill';
  }
}

// テーマ切替
function applyTheme(platformId) {
  const map = {
    yahoo: ['#ff4757', '#ff6348'],
    mercari: ['#ff0211', '#ff5050'],
    rakuma: ['#bf0000', '#e63946'],
  };
  const [c1, c2] = map[platformId] || map.yahoo;
  document.documentElement.style.setProperty('--theme-color-1', c1);
  document.documentElement.style.setProperty('--theme-color-2', c2);
}

// タブ切替
async function switchPlatform(platformId) {
  currentPlatformId = platformId;
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.platform === platformId);
  });
  applyTheme(platformId);
  els.log.innerHTML = '';
  await refreshUI();
  // タブ切替時に再出品推奨リストの表示も更新
  const { autoConfig, lastAutoRun } = await chrome.storage.local.get(['autoConfig', 'lastAutoRun']);
  await updateAutoStatus(autoConfig || {}, lastAutoRun);
  const s = await getState();
  if (s.processed.length > 0 || s.failed.length > 0) {
    logMsg(`前回処理: 成功${s.processed.length} / 失敗${s.failed.length} / スキップ${s.skipped.length}`, 'info');
  }
}

// 商品リスト取得（プラットフォーム別の戦略）
async function fetchItemList() {
  const platform = getPlatform();
  if (!platform) {
    logMsg('プラットフォーム未選択', 'error');
    return;
  }
  logMsg(`[${platform.name}] 商品リスト取得開始...`, 'info');
  els.fetchBtn.disabled = true;
  try {
    let items = [];
    if (currentPlatformId === 'yahoo') {
      items = await fetchYahooItems();
    } else if (currentPlatformId === 'mercari') {
      items = await scrapeFromTab(
        'https://jp.mercari.com/mypage/listings',
        'jp.mercari.com',
        scrapeMercariItems
      );
    } else if (currentPlatformId === 'rakuma') {
      items = await scrapeRakumaPaginated();
    }
    // items: [{id, title}] へ正規化（後方互換で文字列も許容）
    const norm = items.map((it) =>
      typeof it === 'string' ? { id: it, title: '' } : it
    );
    const ids = norm.map((it) => it.id);
    const titles = {};
    for (const it of norm) titles[it.id] = it.title || '';

    // 前回より大幅に少ない場合は取りこぼしの可能性を警告
    const prev = await getState();
    if (prev.allItemIds.length > 0 && ids.length < prev.allItemIds.length) {
      logMsg(
        `⚠ 前回${prev.allItemIds.length}件 → 今回${ids.length}件。売れた分でなければ取りこぼしの可能性。もう一度「商品リスト取得」を推奨`,
        'skip'
      );
    }

    await setState({
      itemIds: ids,
      allItemIds: ids,
      titles,
      queue: [...ids],
      processed: [],
      failed: [],
      skipped: [],
    });
    const titleCount = Object.values(titles).filter((t) => t && t.trim()).length;
    logMsg(`合計${ids.length}件をキューに追加（タイトル取得 ${titleCount}件）`, 'success');
  } catch (e) {
    logMsg(`エラー: ${e.message}`, 'error');
  }
  await refreshUI();
}

// 冬物の定番ワード（除外欄プリセット用）
const WINTER_WORDS = [
  'ダウン', 'コート', 'ニット', 'セーター', 'フリース', 'ボア',
  '中綿', '裏起毛', 'ウール', 'マフラー', '手袋', 'ニット帽',
];

// 現在のUI選択（カテゴリ＋キーワード＋除外）から絞込条件を取得
function getCurrentFilter() {
  const checkedCats = getCheckedCategories();
  const kw = (els.filterKw.value || '').trim().toLowerCase();
  const kwWords = kw.split(/[\s　]+/).filter(Boolean); // 追加キーワード（AND）
  const ex = els.filterEx ? (els.filterEx.value || '').trim().toLowerCase() : '';
  const exWords = ex.split(/[\s　]+/).filter(Boolean); // 除外キーワード（いずれか含めば除外）
  const condParts = [];
  if (checkedCats.length > 0) condParts.push(`カテゴリ「${checkedCats.join('・')}」`);
  if (kw) condParts.push(`キーワード「${kw}」`);
  if (ex) condParts.push(`除外「${ex}」`);
  return {
    checkedCats,
    kw,
    kwWords,
    exWords,
    hasFilter: checkedCats.length > 0 || kwWords.length > 0 || exWords.length > 0,
    condLabel: condParts.join(' + '),
  };
}

// 絞込条件を allItemIds に適用して対象IDを返す
function computeTargetIds(state, f) {
  if (!f.hasFilter) return [...state.allItemIds];
  const hasPositive = f.checkedCats.length > 0 || f.kwWords.length > 0;
  return state.allItemIds.filter((id) => {
    const title = (state.titles[id] || '').toLowerCase();
    // タイトル不明: 「含む」条件があるなら判定不能なので除外。
    // 除外条件だけなら（冬物以外を値下げ等）判定不能でも対象に残す。
    if (!title) return !hasPositive;
    // カテゴリ: 選択したいずれかのカテゴリに該当（各カテゴリ内でexclude考慮）
    if (
      f.checkedCats.length > 0 &&
      !f.checkedCats.some((label) => titleMatchesCategory(title, label))
    ) {
      return false;
    }
    // 追加キーワード: すべて含む（AND）
    if (f.kwWords.length > 0 && !f.kwWords.every((w) => title.includes(w))) return false;
    // 除外キーワード: いずれか含めば除外
    if (f.exWords.length > 0 && f.exWords.some((w) => title.includes(w))) return false;
    return true;
  });
}

// キーワード／カテゴリで対象を絞り込み、キューを再構築する
async function applyFilter() {
  const s = await getState();
  if (s.allItemIds.length === 0) {
    logMsg('先に商品リストを取得してください', 'error');
    return;
  }
  const f = getCurrentFilter();
  const targetIds = computeTargetIds(s, f);

  if (f.hasFilter && targetIds.length === 0) {
    logMsg(`${f.condLabel} に一致する商品は0件でした（タイトル未取得の可能性あり）`, 'error');
  }

  await setState({
    itemIds: targetIds,
    queue: [...targetIds],
    processed: [],
    failed: [],
    skipped: [],
  });
  logMsg(
    f.hasFilter
      ? `絞込 ${f.condLabel}: ${targetIds.length}件を対象に設定`
      : `絞込解除: 全${targetIds.length}件を対象に設定`,
    'success'
  );
  await refreshUI();
}

// Yahoo!フリマ: SSRでHTMLにIDが含まれるためfetchで取得可能
async function fetchYahooItems() {
  const seen = new Set();
  const items = [];
  for (let page = 1; page <= 10; page++) {
    // 一時的な失敗（ネットワーク・レート制限等）に備えて最大3回リトライ
    let html = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(`https://paypayfleamarket.yahoo.co.jp/my/item/selling?page=${page}`, {
          credentials: 'include',
        });
        if (res.ok) {
          html = await res.text();
          break;
        }
        logMsg(`ページ${page}取得失敗 (${res.status}) ${attempt < 3 ? 'リトライします' : ''}`, 'error');
      } catch (e) {
        logMsg(`ページ${page}通信エラー: ${e.message} ${attempt < 3 ? 'リトライします' : ''}`, 'error');
      }
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
    if (html === null) break;

    // DOMParserでアンカーからID＋タイトルを取得
    let foundOnPage = 0;
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('a[href*="/item/z"]').forEach((a) => {
        const m = (a.getAttribute('href') || '').match(/\/item\/(z\d+)/);
        if (!m || seen.has(m[1])) return;
        const id = m[1];
        const title = pickTitleFromAnchor(a);
        seen.add(id);
        items.push({ id, title });
        foundOnPage++;
      });
    } catch (e) {
      // DOMParser失敗時はID正規表現にフォールバック
    }

    // フォールバック: アンカーが取れない場合は正規表現でIDのみ
    if (foundOnPage === 0) {
      const matches = [...html.matchAll(/\/item\/(z\d+)/g)];
      for (const m of matches) {
        if (seen.has(m[1])) continue;
        seen.add(m[1]);
        items.push({ id: m[1], title: '' });
        foundOnPage++;
      }
    }

    if (foundOnPage === 0) break;
    logMsg(`ページ${page}: ${foundOnPage}件発見`, 'info');
    await new Promise((r) => setTimeout(r, 500));
  }
  if (items.length === 0) {
    logMsg('0件でした。Yahoo!フリマにログインしているか確認してください', 'error');
  }
  return items;
}

// ラクマ: ショップURLを取得 → 各ページに実タブを遷移 → DOMスクレイプ
async function scrapeRakumaPaginated() {
  // Step 1: ショップhash取得
  logMsg('ショップURL検出中...', 'info');
  let shopHash = null;
  try {
    const res = await fetch('https://fril.jp/sell', { credentials: 'include' });
    const html = await res.text();
    const m = html.match(/\/shop\/([a-f0-9]{32})/);
    if (m) shopHash = m[1];
  } catch (e) {
    logMsg(`ショップURL取得エラー: ${e.message}`, 'error');
  }

  if (!shopHash) {
    logMsg('ショップURL取得失敗。/sell をスクレイプにフォールバック', 'error');
    return await scrapeFromTab('https://fril.jp/sell', 'fril.jp', scrapeRakumaItems);
  }

  const shopBase = `https://fril.jp/shop/${shopHash}`;
  logMsg(`ショップURL: ${shopBase}`, 'info');

  // Step 2: 既存タブ取得 or 新規作成
  const tabs = await chrome.tabs.query({ url: `https://fril.jp/*` });
  let tab;
  if (tabs.length > 0) {
    tab = tabs[0];
  } else {
    tab = await chrome.tabs.create({ url: `${shopBase}?transaction=selling`, active: false });
    await new Promise((r) => setTimeout(r, 8000));
  }

  // Step 3: 各ページに遷移してDOMスクレイプ
  const allIds = new Set();
  const titleMap = new Map();
  for (let page = 1; page <= 30; page++) {
    const pageUrl = `${shopBase}?transaction=selling&page=${page}`;
    logMsg(`page=${page} 取得中...`, 'info');
    await chrome.tabs.update(tab.id, { url: pageUrl, active: false });
    await waitForTabLoad(tab.id, 15000);
    await new Promise((r) => setTimeout(r, 2000)); // SPAレンダリング待ち

    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const isJunk = (t) => !t || /^(商品)?画像$|^(no\s?)?image$|^写真$|^thumbnail$/i.test(t.trim());
        const pickTitle = (a) => {
          const img = a.querySelector('img');
          const cands = [
            (a.textContent || '').replace(/\s+/g, ' ').trim(),
            a.getAttribute('aria-label') || '',
            (img && img.getAttribute('alt')) || '',
          ];
          for (const c of cands) { const t = (c || '').trim(); if (t && !isJunk(t)) return t; }
          return '';
        };
        const map = {};
        // まずDOMアンカーからID＋タイトルを取得
        document.querySelectorAll('a[href*="fril.jp"]').forEach((a) => {
          const m = (a.getAttribute('href') || '').match(/([a-f0-9]{32})/);
          if (!m) return;
          const id = m[1];
          const title = pickTitle(a);
          if (!(id in map) || (!map[id] && title)) map[id] = title;
        });
        // 補完: HTML全体からIDのみ（タイトル不明分）
        const html = document.body.outerHTML;
        const reList = [
          /item\.fril\.jp\/([a-f0-9]{32})/g,
          /\/(?:item\/)?([a-f0-9]{32})(?:[/?#"]|\\)/g,
        ];
        for (const re of reList) {
          for (const m of html.matchAll(re)) {
            if (!(m[1] in map)) map[m[1]] = '';
          }
        }
        return map;
      },
    });

    const pageMap = result || {};
    let foundOnPage = 0;
    for (const [id, title] of Object.entries(pageMap)) {
      // 自分のショップhashは除外
      if (id === shopHash) continue;
      if (!allIds.has(id)) {
        allIds.add(id);
        foundOnPage++;
      }
      if (title && !titleMap.get(id)) titleMap.set(id, title);
    }
    logMsg(`page=${page}: +${foundOnPage}件 (累計${allIds.size})`, 'info');
    if (foundOnPage === 0) break; // このページに新規なし → 終端
  }

  return [...allIds].map((id) => ({ id, title: titleMap.get(id) || '' }));
}

// ラクマ: ショップページからページネーションでfetch
async function fetchRakumaItems() {
  const ids = new Set();

  // Step 1: /sell ページから自分のショップURLを取得
  logMsg('ショップURL検出中...', 'info');
  let shopUrl = null;
  try {
    const res = await fetch('https://fril.jp/sell', { credentials: 'include' });
    const html = await res.text();
    const m = html.match(/\/shop\/([a-f0-9]{32}|\w+)/);
    if (m) {
      shopUrl = `https://fril.jp/shop/${m[1]}`;
      logMsg(`ショップURL: ${shopUrl}`, 'info');
    }
  } catch (e) {
    logMsg(`ショップURL取得エラー: ${e.message}`, 'error');
  }

  if (!shopUrl) {
    logMsg('ショップURLが取得できませんでした', 'error');
    return [];
  }

  // ID パターン候補
  const idPatterns = [
    /fril\.jp\/(\d{8,})(?:[/?#"\\]|$)/g,
    /\/item\/(\d{8,})/g,
    /\/sell\/articles\/(\d{8,})/g,
    /"id":"?(\d{8,})/g,
  ];

  // Step 2: ショップページを page=1, 2, ... で取得
  for (let page = 1; page <= 30; page++) {
    const url = `${shopUrl}?page=${page}&transaction=selling`;
    try {
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) {
        logMsg(`page=${page} 失敗 (${res.status})`, 'error');
        break;
      }
      const html = await res.text();
      let foundOnPage = 0;
      for (const p of idPatterns) {
        const matches = [...html.matchAll(p)];
        for (const m of matches) {
          // 自分のshop hash（32桁）と区別。8桁以上の数字のみ
          if (!ids.has(m[1]) && /^\d{8,}$/.test(m[1])) {
            ids.add(m[1]);
            foundOnPage++;
          }
        }
      }
      logMsg(`page=${page}: +${foundOnPage}件 (累計${ids.size})`, 'info');
      if (foundOnPage === 0) break;
      await new Promise((r) => setTimeout(r, 400));
    } catch (e) {
      logMsg(`fetch エラー: ${e.message}`, 'error');
      break;
    }
  }

  return [...ids];
}

// メルカリ・ラクマ: 仮想スクロールのため実タブから DOM 経由で取得
async function scrapeFromTab(listingUrl, domain, scrapeFunc) {
  const targetBase = listingUrl.split('?')[0];

  const tabs = await chrome.tabs.query({ url: `https://${domain}/*` });
  let tab;
  let createdNew = false;
  if (tabs.length > 0) {
    tab = tabs[0];
    logMsg(`既存${domain}タブを使用 (tabId:${tab.id})`, 'info');
  } else {
    logMsg(`${domain}タブを新規作成（バックグラウンド）`, 'info');
    tab = await chrome.tabs.create({ url: listingUrl, active: false });
    createdNew = true;
  }

  // 目的URLへ移動
  const currentBase = tab.url ? tab.url.split('?')[0] : '';
  if (!currentBase.startsWith(targetBase) || createdNew) {
    logMsg(`目的URLへ移動（バックグラウンド）: ${listingUrl}`, 'info');
    if (!createdNew) {
      await chrome.tabs.update(tab.id, { url: listingUrl, active: false });
    }
    await waitForTabLoad(tab.id, 25000);
    // バックグラウンドタブはChromeが描画を遅延するので長めに待つ
    await new Promise((r) => setTimeout(r, 5000));
  } else {
    await new Promise((r) => setTimeout(r, 1500));
  }

  // バックグラウンドタブはChromeが描画・タイマーを間引くため、
  // 仮想スクロールが進まず取りこぼしの原因になる。
  // スクレイプ中はタブを前面に保ち、終わったら元のタブに戻す。
  let beforeActiveId = null;
  try {
    const beforeActiveTabs = await chrome.tabs.query({ active: true, currentWindow: true });
    beforeActiveId = beforeActiveTabs[0]?.id;
    await chrome.tabs.update(tab.id, { active: true });
    await new Promise((r) => setTimeout(r, 2000)); // 描画待ち
  } catch (e) {
    // タブ切替に失敗してもスクレイプは試行
  }

  logMsg('スクロール＆DOM取得実行中（30-60秒・タブは触らないでください）...', 'info');
  let result;
  try {
    [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scrapeFunc,
    });
  } finally {
    // 元のタブに戻す
    if (beforeActiveId && beforeActiveId !== tab.id) {
      try { await chrome.tabs.update(beforeActiveId, { active: true }); } catch (e) {}
    }
  }
  return result || [];
}

// タブのロード完了を待つ
async function waitForTabLoad(tabId, maxMs) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    try {
      const t = await chrome.tabs.get(tabId);
      if (t.status === 'complete') return;
    } catch (e) {
      return;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

// メルカリの商品IDをDOMから収集（content script context で実行）
function scrapeMercariItems() {
  return new Promise(async (resolve) => {
    const ids = new Set();
    const titleMap = new Map();
    // ページ文脈用のタイトル抽出（"商品画像"等の汎用altは除外・テキスト優先）
    const pickTitle = (a) => {
      const img = a.querySelector('img');
      const isJunk = (t) => !t || /^(商品)?画像$|^(no\s?)?image$|^写真$|^thumbnail$/i.test(t.trim());
      const cands = [
        (a.textContent || '').replace(/\s+/g, ' ').trim(),
        a.getAttribute('aria-label') || '',
        (img && img.getAttribute('alt')) || '',
      ];
      for (const c of cands) { const t = (c || '').trim(); if (t && !isJunk(t)) return t; }
      return '';
    };
    const capture = () => {
      document.querySelectorAll('a[href*="/item/m"]').forEach((a) => {
        const m = a.href.match(/\/item\/(m\d+)/);
        if (!m) return;
        ids.add(m[1]);
        const title = pickTitle(a);
        if (title && !titleMap.get(m[1])) titleMap.set(m[1], title);
      });
    };

    // 「もっと見る」系ボタンを探してクリック（厳密マッチ）
    const clickMoreButton = () => {
      const candidates = [...document.querySelectorAll('button')];
      const moreBtn = candidates.find((b) => {
        const txt = ((b.textContent || '') + '').replace(/\s+/g, '').trim();
        // 厳密：完全一致するもののみ
        return ['もっと見る', 'さらに表示', 'もっと表示'].includes(txt);
      });
      if (moreBtn && !moreBtn.disabled) {
        moreBtn.scrollIntoView({ block: 'center' });
        try { moreBtn.click(); } catch (e) {}
        return true;
      }
      return false;
    };

    // 全スクロール可能要素を取得
    const findScrollables = () => {
      const all = [document.documentElement, document.body, ...document.querySelectorAll('*')];
      return all.filter((el) => {
        const cs = getComputedStyle(el);
        const isScrollable = ['auto', 'scroll'].includes(cs.overflowY) ||
                             ['auto', 'scroll'].includes(cs.overflow);
        return isScrollable && el.scrollHeight > el.clientHeight + 50;
      });
    };

    // 最後の商品リンクを viewport に表示
    const scrollLastItemIntoView = () => {
      const links = document.querySelectorAll('a[href*="/item/m"]');
      if (links.length > 0) {
        links[links.length - 1].scrollIntoView({ block: 'end', behavior: 'instant' });
      }
    };

    const obs = new MutationObserver(capture);
    obs.observe(document.body, { childList: true, subtree: true });
    const pollTimer = setInterval(capture, 200);

    // 初期化
    capture();
    window.scrollTo({ top: 0, behavior: 'instant' });
    await new Promise((r) => setTimeout(r, 1500));
    capture();

    let prevCount = 0;
    let stable = 0;
    const maxIters = 300;

    for (let i = 0; i < maxIters; i++) {
      // 戦略0: 「もっと見る」ボタンを最優先でクリック
      if (clickMoreButton()) {
        await new Promise((r) => setTimeout(r, 1500)); // 新規アイテムロード待ち
        capture();
      }

      // 戦略1: 最後の商品 scrollIntoView（仮想スクロール対策で最有効）
      scrollLastItemIntoView();
      await new Promise((r) => setTimeout(r, 800));
      capture();

      // 戦略2: window scroll
      window.scrollBy({ top: 800, behavior: 'instant' });
      await new Promise((r) => setTimeout(r, 400));

      // 戦略3: 全スクロール可能要素をスクロール
      const scrollables = findScrollables();
      for (const el of scrollables) {
        if (el === document.documentElement || el === document.body) continue;
        el.scrollTop = el.scrollHeight;
      }
      await new Promise((r) => setTimeout(r, 600));
      capture();

      // 戦略4: WheelEvent 発火
      window.dispatchEvent(new WheelEvent('wheel', {
        deltaY: 1500,
        bubbles: true,
        cancelable: true,
      }));
      document.documentElement.dispatchEvent(new WheelEvent('wheel', {
        deltaY: 1500,
        bubbles: true,
      }));
      await new Promise((r) => setTimeout(r, 600));
      capture();

      // 戦略5: PageDown キー押下
      document.body.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'PageDown',
        bubbles: true,
      }));
      await new Promise((r) => setTimeout(r, 400));

      // 進捗判定
      if (ids.size === prevCount) {
        stable++;
      } else {
        stable = 0;
        prevCount = ids.size;
      }

      // 進捗をコンソールに出力（デバッグ用）
      if (i % 5 === 0) {
        console.log(`[scrape] iter=${i} ids=${ids.size} stable=${stable}`);
      }

      if (stable >= 8) break;
    }

    await new Promise((r) => setTimeout(r, 1500));
    capture();

    clearInterval(pollTimer);
    obs.disconnect();
    resolve([...ids].map((id) => ({ id, title: titleMap.get(id) || '' })));
  });
}

// ラクマの商品IDをDOMから収集（メルカリと同じ多段戦略）
function scrapeRakumaItems() {
  return new Promise(async (resolve) => {
    const ids = new Set();

    // ラクマの商品IDパターン候補（複数試す）
    const patterns = [
      /fril\.jp\/(\d{8,})(?:[/?#]|$)/,  // /12345678
      /fril\.jp\/item\/(\d{8,})/,        // /item/12345678
      /\/sell\/articles\/(\d{8,})/,      // /sell/articles/12345678
    ];

    const titleMap = new Map();
    const isJunk = (t) => !t || /^(商品)?画像$|^(no\s?)?image$|^写真$|^thumbnail$/i.test(t.trim());
    const pickTitle = (a) => {
      const img = a.querySelector('img');
      const cands = [
        (a.textContent || '').replace(/\s+/g, ' ').trim(),
        a.getAttribute('aria-label') || '',
        (img && img.getAttribute('alt')) || '',
      ];
      for (const c of cands) { const t = (c || '').trim(); if (t && !isJunk(t)) return t; }
      return '';
    };
    const capture = () => {
      document.querySelectorAll('a[href*="fril.jp"]').forEach((a) => {
        for (const p of patterns) {
          const m = a.href.match(p);
          if (m) {
            ids.add(m[1]);
            const title = pickTitle(a);
            if (title && !titleMap.get(m[1])) titleMap.set(m[1], title);
            break;
          }
        }
      });
    };

    const scrollLastItemIntoView = () => {
      // ラクマの商品リンクっぽいもの最後をviewport内に
      const links = [...document.querySelectorAll('a[href*="fril.jp"]')].filter((a) =>
        patterns.some((p) => p.test(a.href))
      );
      if (links.length > 0) {
        links[links.length - 1].scrollIntoView({ block: 'end', behavior: 'instant' });
      }
    };

    const obs = new MutationObserver(capture);
    obs.observe(document.body, { childList: true, subtree: true });
    const pollTimer = setInterval(capture, 200);

    capture();
    window.scrollTo({ top: 0, behavior: 'instant' });
    await new Promise((r) => setTimeout(r, 1500));
    capture();

    let prevCount = 0;
    let stable = 0;

    for (let i = 0; i < 200; i++) {
      scrollLastItemIntoView();
      await new Promise((r) => setTimeout(r, 600));
      capture();

      window.scrollBy({ top: 800, behavior: 'instant' });
      await new Promise((r) => setTimeout(r, 400));

      // 全overflow要素をスクロール
      const all = [document.documentElement, ...document.querySelectorAll('*')];
      const scrollables = all.filter((el) => {
        const cs = getComputedStyle(el);
        return (
          (cs.overflowY === 'auto' || cs.overflowY === 'scroll') &&
          el.scrollHeight > el.clientHeight + 50
        );
      });
      for (const el of scrollables) {
        if (el === document.documentElement) continue;
        el.scrollTop = el.scrollHeight;
      }
      await new Promise((r) => setTimeout(r, 500));
      capture();

      window.dispatchEvent(new WheelEvent('wheel', { deltaY: 1500, bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
      capture();

      if (ids.size === prevCount) {
        stable++;
      } else {
        stable = 0;
        prevCount = ids.size;
      }

      if (i % 5 === 0) {
        console.log(`[rakuma scrape] iter=${i} ids=${ids.size} stable=${stable}`);
      }

      if (stable >= 8) break;
    }

    await new Promise((r) => setTimeout(r, 1500));
    capture();

    clearInterval(pollTimer);
    obs.disconnect();
    resolve([...ids].map((id) => ({ id, title: titleMap.get(id) || '' })));
  });
}

async function startProcessing() {
  // 実行直前に「今のチェック状態」を必ず反映する（適用ボタン押し忘れ対策）
  const s = await getState();
  const f = getCurrentFilter();

  // 未処理が残っている途中再開かどうか
  const doneCount = s.processed.length + s.failed.length + s.skipped.length;
  const isResume = doneCount > 0 && s.queue.length > 0;

  if (!isResume) {
    // 新規実行: 現在の絞込条件で対象を作り直す
    const targetIds = computeTargetIds(s, f);
    if (f.hasFilter && targetIds.length === 0) {
      logMsg(`${f.condLabel} に一致する商品が0件のため中止（タイトル未取得の可能性）`, 'error');
      return;
    }
    await setState({
      itemIds: targetIds,
      queue: [...targetIds],
      processed: [],
      failed: [],
      skipped: [],
    });
    logMsg(
      f.hasFilter
        ? `絞込 ${f.condLabel}: ${targetIds.length}件を対象に値下げ`
        : `絞込なし: 全${targetIds.length}件を対象に値下げ`,
      'info'
    );
  }

  const config = {
    reduceAmount: parseInt(els.reduceAmt.value),
    minPrice: parseInt(els.minPrice.value),
    intervalMs: parseInt(els.intervalMs.value),
  };
  await chrome.storage.local.set({
    running: true,
    currentPlatform: currentPlatformId,
    config,
  });
  logMsg(`[${getPlatform().name}] 値下げ開始 (-¥${config.reduceAmount}、最低¥${config.minPrice})`, 'success');
  await refreshUI();
  chrome.runtime.sendMessage({ type: 'START', platformId: currentPlatformId });
}

async function stopProcessing() {
  await chrome.storage.local.set({ running: false });
  logMsg('停止しました', 'info');
  chrome.runtime.sendMessage({ type: 'STOP' });
  await refreshUI();
}

async function resetProgress() {
  if (!confirm(`${getPlatform().name}の進捗をリセットしますか？`)) return;
  await setState({
    queue: [],
    processed: [],
    failed: [],
    skipped: [],
    itemIds: [],
    allItemIds: [],
    titles: {},
  });
  els.log.innerHTML = '';
  logMsg('進捗リセット完了', 'info');
  await refreshUI();
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'LOG') {
    if (!msg.platformId || msg.platformId === currentPlatformId) {
      logMsg(msg.text, msg.level || 'info');
    }
  }
  if (msg.type === 'PROGRESS') {
    refreshUI();
  }
});

els.fetchBtn.addEventListener('click', fetchItemList);
els.startBtn.addEventListener('click', startProcessing);
els.stopBtn.addEventListener('click', stopProcessing);
els.resetBtn.addEventListener('click', resetProgress);
// ===== 自動値下げ設定 =====

async function loadAutoConfig() {
  const { autoConfig, lastAutoRun } = await chrome.storage.local.get(['autoConfig', 'lastAutoRun']);
  const cfg = autoConfig || {};
  els.autoEnabled.checked = !!cfg.enabled;
  els.autoTime.value = cfg.time || '20:00';
  els.autoCycle.value = cfg.cycleDays || 20;
  els.autoSeason.checked = cfg.seasonAuto !== false;
  const pfs = cfg.platforms || ['yahoo', 'mercari', 'rakuma'];
  document.querySelectorAll('.auto-pf').forEach((cb) => {
    cb.checked = pfs.includes(cb.value);
  });
  await updateAutoStatus(cfg, lastAutoRun);
}

async function updateAutoStatus(cfg, lastAutoRun) {
  const parts = [];
  if (cfg && cfg.enabled) {
    parts.push(`毎日 ${cfg.time || '20:00'} に自動実行`);
    const alarm = await chrome.alarms.get('daily-auto-reduce');
    if (alarm) {
      const next = new Date(alarm.scheduledTime);
      parts.push(`次回: ${next.getMonth() + 1}/${next.getDate()} ${String(next.getHours()).padStart(2, '0')}:${String(next.getMinutes()).padStart(2, '0')}`);
    }
  } else {
    parts.push('自動実行: オフ');
  }
  if (lastAutoRun && lastAutoRun.date) {
    const r = lastAutoRun.results || {};
    const summary = Object.entries(r)
      .map(([pid, v]) => `${PLATFORMS[pid]?.name || pid}: 成${v.ok}/失${v.fail}/ス${v.skip}`)
      .join('、');
    parts.push(`前回(${lastAutoRun.date}): ${summary || '対象なし'}`);
  }
  els.autoStatus.textContent = parts.join(' ／ ');

  // 再出品推奨（現在タブのプラットフォーム）
  const relistData = await chrome.storage.local.get([`${currentPlatformId}_relist`]);
  const relist = relistData[`${currentPlatformId}_relist`] || [];
  els.relistMeta.textContent = relist.length > 0
    ? `サイクル満了（再出品推奨）: ${relist.length}件`
    : '再出品推奨: なし';
}

async function saveAutoConfig() {
  const platforms = [...document.querySelectorAll('.auto-pf:checked')].map((cb) => cb.value);
  const cfg = {
    enabled: els.autoEnabled.checked,
    time: els.autoTime.value || '20:00',
    platforms,
    reduceAmount: parseInt(els.reduceAmt.value) || 100,
    minPrice: parseInt(els.minPrice.value) || 300,
    intervalMs: Math.max(parseInt(els.intervalMs.value) || 4000, 3000),
    cycleDays: parseInt(els.autoCycle.value) || 20,
    seasonAuto: els.autoSeason.checked,
  };
  await chrome.storage.local.set({ autoConfig: cfg });
  logMsg(
    cfg.enabled
      ? `自動値下げON: 毎日${cfg.time} -¥${cfg.reduceAmount} ${cfg.platforms.join('/')} サイクル${cfg.cycleDays}日`
      : '自動値下げをOFFにしました',
    'success'
  );
  // アラーム反映を待ってからステータス更新
  setTimeout(async () => {
    const { autoConfig, lastAutoRun } = await chrome.storage.local.get(['autoConfig', 'lastAutoRun']);
    await updateAutoStatus(autoConfig, lastAutoRun);
  }, 300);
}

async function copyRelistList() {
  const relistData = await chrome.storage.local.get([`${currentPlatformId}_relist`]);
  const relist = relistData[`${currentPlatformId}_relist`] || [];
  if (relist.length === 0) {
    logMsg('再出品推奨リストは空です', 'info');
    return;
  }
  const text = relist
    .map((r) => `${r.id}\t${r.title || '(タイトル不明)'}\t値下げ${r.n}回`)
    .join('\n');
  await navigator.clipboard.writeText(text);
  logMsg(`${relist.length}件をクリップボードにコピーしました`, 'success');
}

els.autoSaveBtn.addEventListener('click', saveAutoConfig);
els.relistCopyBtn.addEventListener('click', copyRelistList);

els.applyFilterBtn.addEventListener('click', applyFilter);
els.presetWinterBtn.addEventListener('click', () => {
  // 既存の除外欄の内容と重複しないようにマージ
  const cur = (els.filterEx.value || '').split(/[\s　]+/).filter(Boolean);
  const merged = [...new Set([...cur, ...WINTER_WORDS])];
  els.filterEx.value = merged.join(' ');
  logMsg('除外欄に冬物ワードをセットしました。「絞込を適用」を押してください', 'info');
});

const catAllLink = $('cat-all');
const catNoneLink = $('cat-none');
if (catAllLink) catAllLink.addEventListener('click', (e) => { e.preventDefault(); setAllCategories(true); });
if (catNoneLink) catNoneLink.addEventListener('click', (e) => { e.preventDefault(); setAllCategories(false); });

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => switchPlatform(tab.dataset.platform));
});

(async () => {
  buildCategoryDropdown();
  applyTheme(currentPlatformId);
  await loadAutoConfig();
  await refreshUI();
  const s = await getState();
  if (s.processed.length > 0 || s.failed.length > 0) {
    logMsg(`前回処理: 成功${s.processed.length} / 失敗${s.failed.length} / スキップ${s.skipped.length}`, 'info');
  }
})();
