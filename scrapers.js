// フリマツール - 商品リスト取得（ポップアップ／バックグラウンド共有）
// scrapeMercariItems / scrapeRakumaItems は chrome.scripting.executeScript で
// ページ内に注入される自己完結関数（この中から外の関数は呼べない）

// メルカリの商品ID＋タイトルをDOMから収集（content script context で実行）
function scrapeMercariItems() {
  return new Promise(async (resolve) => {
    const ids = new Set();
    const titleMap = new Map();
    // 出品管理画面のリンク形式はメルカリ側の更新で変わることがある。
    // 商品詳細、編集画面の新旧URLのどれからでも商品IDを取り出す。
    const extractId = (value) => {
      const text = String(value || '');
      const patterns = [
        /\/item\/(m\d+)(?:[/?#]|$)/,
        /\/sell\/edit\/(m\d+)(?:[/?#]|$)/,
        /\/sell\/(m\d+)\/edit(?:[/?#]|$)/,
      ];
      for (const pattern of patterns) {
        const match = text.match(pattern);
        if (match) return match[1];
      }
      return null;
    };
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
      // 現在は商品詳細リンクではなく編集リンクがカードに付く場合もある。
      document.querySelectorAll('a[href]').forEach((a) => {
        const id = extractId(a.getAttribute('href')) || extractId(a.href);
        if (!id) return;
        ids.add(id);
        const title = pickTitle(a);
        if (title && !titleMap.get(id)) titleMap.set(id, title);
      });

      // URLを持たず、商品IDをdata属性に持つ新しいカード表示にも対応する。
      document.querySelectorAll('[data-item-id], [data-itemid]').forEach((el) => {
        const raw = el.getAttribute('data-item-id') || el.getAttribute('data-itemid') || '';
        const match = String(raw).match(/m\d+/);
        if (!match) return;
        const id = match[0];
        ids.add(id);
        const title = pickTitle(el.closest('a') || el);
        if (title && !titleMap.get(id)) titleMap.set(id, title);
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
      const links = [...document.querySelectorAll('a[href]')].filter((a) =>
        extractId(a.getAttribute('href')) || extractId(a.href)
      );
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

// Yahoo!フリマ: ページ内でfetch+DOMParserを回してID＋タイトルを取得（ページ文脈で実行）
function scrapeYahooInPage() {
  return new Promise(async (resolve) => {
    const seen = new Set();
    const items = [];
    const isJunk = (t) => !t || /^(商品)?画像$|^(no\s?)?image$|^写真$|^thumbnail$/i.test(t.trim());
    for (let page = 1; page <= 10; page++) {
      let html = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const res = await fetch(`/my/item/selling?page=${page}`, { credentials: 'include' });
          if (res.ok) { html = await res.text(); break; }
        } catch (e) {}
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
      if (html === null) break;
      let found = 0;
      try {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        doc.querySelectorAll('a[href*="/item/z"]').forEach((a) => {
          const m = (a.getAttribute('href') || '').match(/\/item\/(z\d+)/);
          if (!m || seen.has(m[1])) return;
          const img = a.querySelector('img');
          let title = '';
          for (const c of [
            (a.textContent || '').replace(/\s+/g, ' ').trim(),
            a.getAttribute('aria-label') || '',
            (img && img.getAttribute('alt')) || '',
          ]) {
            const t = (c || '').trim();
            if (t && !isJunk(t)) { title = t; break; }
          }
          seen.add(m[1]);
          items.push({ id: m[1], title });
          found++;
        });
      } catch (e) {}
      if (found === 0) {
        for (const m of html.matchAll(/\/item\/(z\d+)/g)) {
          if (seen.has(m[1])) continue;
          seen.add(m[1]);
          items.push({ id: m[1], title: '' });
          found++;
        }
      }
      if (found === 0) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    resolve(items);
  });
}

// ===== 以下はバックグラウンド（自動実行）用のタブ操作オーケストレーション =====

async function bgWaitForTabLoad(tabId, maxMs) {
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

// 対象ドメインのタブを用意（既存再利用 or 新規作成）して目的URLへ
async function bgPrepareTab(listingUrl, domain, log) {
  const targetBase = listingUrl.split('?')[0];
  const tabs = await chrome.tabs.query({ url: `https://${domain}/*` });
  // ユーザーが編集・出品作業中のタブは絶対に使わない
  // （タブを乗っ取ると書きかけの出品が消えるため）
  const isBusyUrl = (u) =>
    /\/edit/.test(u || '') ||
    (domain === 'jp.mercari.com' && /\/sell\//.test(u || ''));
  const safe = tabs
    .filter((t) => !isBusyUrl(t.url))
    .sort((a, b) => (a.active ? 1 : 0) - (b.active ? 1 : 0)); // 非アクティブ優先
  let tab;
  let createdNew = false;
  if (safe.length > 0) {
    tab = safe[0];
  } else {
    tab = await chrome.tabs.create({ url: listingUrl, active: false });
    createdNew = true;
  }
  // 目的URLと完全一致でなければ必ず移動する。
  // （/mypage/listings/sold 等のサブページを startsWith で誤判定して
  //  売却済みページをスクレイプ→0件になる問題を防ぐ）
  const currentBase = (tab.url ? tab.url.split('?')[0] : '').replace(/\/$/, '');
  const wantBase = targetBase.replace(/\/$/, '');
  if (currentBase !== wantBase || createdNew) {
    if (!createdNew) {
      await chrome.tabs.update(tab.id, { url: listingUrl, active: false });
    }
    await bgWaitForTabLoad(tab.id, 25000);
    await new Promise((r) => setTimeout(r, 5000));
  } else {
    await new Promise((r) => setTimeout(r, 1500));
  }
  return tab;
}

// 商品リンクが描画されるまで待つ。バックグラウンドタブだとメルカリは
// 一切描画されず0件になるため、描画の確認が取れてからスクレイプする。
async function waitForItemsRendered(tabId, log = () => {}) {
  for (let i = 0; i < 15; i++) {
    try {
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          const selectors = [
            'a[href*="/item/m"]',
            'a[href*="/sell/edit/m"]',
            'a[href*="/sell/m"][href*="/edit"]',
            '[data-item-id^="m"]',
            '[data-itemid^="m"]',
          ];
          return document.querySelectorAll(selectors.join(',')).length;
        },
      });
      if (result > 0) return true;
    } catch (e) {}
    if (i === 3) log('描画待ち中...（タブを前面のままにしてください）');
    await new Promise((r) => setTimeout(r, 2000));
  }
  log('⚠ 商品リンクが描画されませんでした');
  return false;
}

// タブを前面に保ってスクレイプ実行→元のタブに戻す
async function bgScrapeFromTab(listingUrl, domain, scrapeFunc, log) {
  const tab = await bgPrepareTab(listingUrl, domain, log);
  let beforeActiveId = null;
  try {
    const beforeActiveTabs = await chrome.tabs.query({ active: true, currentWindow: true });
    beforeActiveId = beforeActiveTabs[0]?.id;
    // メルカリ等は「タブが実際に画面に見えている」状態でないと描画されない。
    // タブのアクティブ化だけでなくウィンドウ自体も前面にする必要がある。
    await chrome.tabs.update(tab.id, { active: true });
    try {
      const t = await chrome.tabs.get(tab.id);
      await chrome.windows.update(t.windowId, { focused: true, state: 'normal' });
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 2000));
    // 商品リンクが実際に描画されるまで待つ（最大30秒）
    await waitForItemsRendered(tab.id, log);
  } catch (e) {}
  log('スクロール＆DOM取得実行中...');
  let result;
  try {
    [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scrapeFunc,
    });
    // 0件はレンダリング未完了（スケルトン）の可能性。再読込＋長め待機で1回だけ再試行
    if (!result || result.length === 0) {
      log('0件だったため再読込してリトライします...');
      await chrome.tabs.reload(tab.id);
      await bgWaitForTabLoad(tab.id, 25000);
      await chrome.tabs.update(tab.id, { active: true });
      try {
        const t2 = await chrome.tabs.get(tab.id);
        await chrome.windows.update(t2.windowId, { focused: true, state: 'normal' });
      } catch (e) {}
      await waitForItemsRendered(tab.id, log);
      await new Promise((r) => setTimeout(r, 3000));
      [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: scrapeFunc,
      });
    }
  } finally {
    if (beforeActiveId && beforeActiveId !== tab.id) {
      try { await chrome.tabs.update(beforeActiveId, { active: true }); } catch (e) {}
    }
  }
  return result || [];
}

// ラクマ: ショップhash取得→ページ毎に遷移してスクレイプ（バックグラウンド版）
async function bgScrapeRakumaPaginated(log) {
  let shopHash = null;
  try {
    const res = await fetch('https://fril.jp/sell', { credentials: 'include' });
    const html = await res.text();
    const m = html.match(/\/shop\/([a-f0-9]{32})/);
    if (m) shopHash = m[1];
  } catch (e) {
    log(`ショップURL取得エラー: ${e.message}`);
  }
  if (!shopHash) {
    log('ショップURL取得失敗。/sell スクレイプにフォールバック');
    return await bgScrapeFromTab('https://fril.jp/sell', 'fril.jp', scrapeRakumaItems, log);
  }
  const shopBase = `https://fril.jp/shop/${shopHash}`;
  const tabs = await chrome.tabs.query({ url: 'https://fril.jp/*' });
  // 編集・出品作業中のタブは使わない（非アクティブ優先）
  const safe = tabs
    .filter((t) => !/\/edit|\/sell\/create/.test(t.url || ''))
    .sort((a, b) => (a.active ? 1 : 0) - (b.active ? 1 : 0));
  let tab;
  if (safe.length > 0) {
    tab = safe[0];
  } else {
    tab = await chrome.tabs.create({ url: `${shopBase}?transaction=selling`, active: false });
    await new Promise((r) => setTimeout(r, 8000));
  }

  const allIds = new Set();
  const titleMap = new Map();
  for (let page = 1; page <= 30; page++) {
    const pageUrl = `${shopBase}?transaction=selling&page=${page}`;
    await chrome.tabs.update(tab.id, { url: pageUrl, active: false });
    await bgWaitForTabLoad(tab.id, 15000);
    await new Promise((r) => setTimeout(r, 2000));

    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const map = {};
        document.querySelectorAll('a[href*="fril.jp"]').forEach((a) => {
          const m = (a.getAttribute('href') || '').match(/([a-f0-9]{32})/);
          if (!m) return;
          const id = m[1];
          const img = a.querySelector('img');
          const title = (
            a.getAttribute('aria-label') ||
            (img && img.getAttribute('alt')) ||
            a.textContent ||
            ''
          ).trim();
          if (!(id in map) || (!map[id] && title)) map[id] = title;
        });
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
      if (id === shopHash) continue;
      if (!allIds.has(id)) {
        allIds.add(id);
        foundOnPage++;
      }
      if (title && !titleMap.get(id)) titleMap.set(id, title);
    }
    log(`page=${page}: +${foundOnPage}件 (累計${allIds.size})`);
    if (foundOnPage === 0) break;
  }
  return [...allIds].map((id) => ({ id, title: titleMap.get(id) || '' }));
}

// Yahoo: SSRのHTMLに商品IDが含まれるため、background(SW)から直接fetchで取得する。
// （ページ注入方式はタブが裏だと間引かれて0件になるため使わない）
async function bgScrapeYahoo(log) {
  const seen = new Set();
  const items = [];
  const isJunk = (t) => !t || /^(商品)?画像$|^(no\s?)?image$|^写真$|^thumbnail$/i.test(t.trim());
  for (let page = 1; page <= 10; page++) {
    let html = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(
          `https://paypayfleamarket.yahoo.co.jp/my/item/selling?page=${page}`,
          { credentials: 'include' }
        );
        if (res.ok) { html = await res.text(); break; }
        log(`ヤフ ページ${page} 取得失敗(${res.status})${attempt < 3 ? ' リトライ' : ''}`);
      } catch (e) {
        log(`ヤフ ページ${page} 通信エラー${attempt < 3 ? ' リトライ' : ''}`);
      }
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
    if (html === null) break;

    let found = 0;
    // DOMParserはSWで使えないため、正規表現でアンカー単位に切り出してID＋alt/テキストを拾う
    const anchorRe = /<a\b[^>]*href="[^"]*\/item\/(z\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = anchorRe.exec(html)) !== null) {
      const id = m[1];
      if (seen.has(id)) continue;
      const inner = m[2] || '';
      const altMatch = inner.match(/alt="([^"]+)"/);
      const text = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      let title = (altMatch ? altMatch[1] : '') || text;
      if (isJunk(title)) title = text && !isJunk(text) ? text : '';
      seen.add(id);
      items.push({ id, title: title || '' });
      found++;
    }
    // アンカーが取れない構造でもIDだけは確保（フォールバック）
    if (found === 0) {
      for (const mm of html.matchAll(/\/item\/(z\d+)/g)) {
        if (seen.has(mm[1])) continue;
        seen.add(mm[1]);
        items.push({ id: mm[1], title: '' });
        found++;
      }
    }
    log(`ヤフ ページ${page}: ${found}件（累計${items.length}）`);
    if (found === 0) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  return items;
}

// 自動実行用: プラットフォーム別に商品リストを取得して [{id,title}] を返す
async function autoFetchPlatformItems(platformId, log = () => {}) {
  if (platformId === 'yahoo') {
    return await bgScrapeYahoo(log);
  }
  if (platformId === 'mercari') {
    return await bgScrapeFromTab(
      'https://jp.mercari.com/mypage/listings',
      'jp.mercari.com',
      scrapeMercariItems,
      log
    );
  }
  if (platformId === 'rakuma') {
    return await bgScrapeRakumaPaginated(log);
  }
  return [];
}

// popup / service worker 両方から参照できるようにエクスポート
if (typeof self !== 'undefined') {
  self.__Scrapers = { scrapeMercariItems, scrapeRakumaItems, autoFetchPlatformItems };
}
