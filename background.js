// フリマツール - バックグラウンド（マルチプラットフォーム対応）

// service worker 内では window が存在しないため importScripts でロード
try {
  importScripts(
    'platforms/yahoo.js',
    'platforms/mercari.js',
    'platforms/rakuma.js'
  );
} catch (e) {
  console.error('platform load failed', e);
}

const PLATFORMS = {};
[self.__YahooPlatform, self.__MercariPlatform, self.__RakumaPlatform]
  .filter(Boolean)
  .forEach((p) => { PLATFORMS[p.id] = p; });

function getPlatform(id) { return PLATFORMS[id]; }

function broadcast(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {});
}

async function logToPopup(text, level = 'info', platformId = null) {
  broadcast({ type: 'LOG', text, level, platformId });
}

async function notifyProgress() {
  broadcast({ type: 'PROGRESS' });
}

// プラットフォーム別の状態を取得
async function getPlatformState(platformId) {
  const keys = [
    `${platformId}_itemIds`,
    `${platformId}_queue`,
    `${platformId}_processed`,
    `${platformId}_failed`,
    `${platformId}_skipped`,
    'running', 'config', 'currentItemId', 'currentTabId', 'currentPlatform',
  ];
  const data = await chrome.storage.local.get(keys);
  return {
    queue: data[`${platformId}_queue`] || [],
    processed: data[`${platformId}_processed`] || [],
    failed: data[`${platformId}_failed`] || [],
    skipped: data[`${platformId}_skipped`] || [],
    running: !!data.running,
    config: data.config || {},
    currentItemId: data.currentItemId,
    currentTabId: data.currentTabId,
    currentPlatform: data.currentPlatform,
  };
}

async function setPlatformField(platformId, field, value) {
  await chrome.storage.local.set({ [`${platformId}_${field}`]: value });
}

async function processNext(platformId) {
  const platform = getPlatform(platformId);
  if (!platform) {
    logToPopup(`未知のプラットフォーム: ${platformId}`, 'error');
    return;
  }

  const s = await getPlatformState(platformId);
  if (!s.running) {
    logToPopup('停止フラグ検出。処理終了。', 'info', platformId);
    return;
  }
  if (s.currentPlatform !== platformId) {
    return;
  }
  if (!s.queue || s.queue.length === 0) {
    await chrome.storage.local.set({ running: false, currentItemId: null });
    logToPopup(
      `✅ 全件完了 (成功${s.processed.length}/失敗${s.failed.length}/スキップ${s.skipped.length})`,
      'success',
      platformId
    );
    notifyProgress();
    return;
  }

  const nextId = s.queue[0];
  await chrome.storage.local.set({ currentItemId: nextId });

  const editUrl = platform.buildEditUrl(nextId);

  // 既存タブを再利用、なければ新規作成
  let tab;
  if (s.currentTabId) {
    try {
      tab = await chrome.tabs.get(s.currentTabId);
    } catch {
      tab = null;
    }
  }
  if (!tab) {
    const platformDomainMap = {
      yahoo: 'paypayfleamarket.yahoo.co.jp',
      mercari: 'jp.mercari.com',
      rakuma: 'fril.jp',
    };
    const domain = platformDomainMap[platformId];
    const allTabs = await chrome.tabs.query({ url: `https://${domain}/*` });
    if (allTabs.length > 0) {
      tab = allTabs[0];
    } else {
      tab = await chrome.tabs.create({ url: editUrl });
      await chrome.storage.local.set({ currentTabId: tab.id });
      return;
    }
  }

  await chrome.storage.local.set({ currentTabId: tab.id });
  await chrome.tabs.update(tab.id, { url: editUrl, active: true });
  logToPopup(`▶ ${nextId} 処理開始`, 'info', platformId);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.type === 'START') {
      const platformId = msg.platformId;
      logToPopup(`[${getPlatform(platformId)?.name || platformId}] 処理開始`, 'info', platformId);
      await processNext(platformId);
      return;
    }
    if (msg.type === 'STOP') {
      await chrome.storage.local.set({ running: false });
      return;
    }
    if (msg.type === 'CONTENT_RESULT') {
      const { itemId, platformId, success, oldPrice, newPrice, error, skipped } = msg;
      const s = await getPlatformState(platformId);
      // 既にキューから取り除かれている = 重複処理防止
      if (!s.queue.includes(itemId)) return;
      const newQueue = s.queue.filter((id) => id !== itemId);
      const updates = {};
      updates[`${platformId}_queue`] = newQueue;

      if (skipped) {
        updates[`${platformId}_skipped`] = [...(s.skipped || []), { itemId, reason: error, oldPrice }];
        logToPopup(`⏭ ${itemId} スキップ (${error}) ¥${oldPrice}`, 'skip', platformId);
      } else if (success) {
        updates[`${platformId}_processed`] = [...(s.processed || []), { itemId, oldPrice, newPrice }];
        logToPopup(`✓ ${itemId} ¥${oldPrice} → ¥${newPrice}`, 'success', platformId);
      } else {
        updates[`${platformId}_failed`] = [...(s.failed || []), { itemId, error, oldPrice }];
        logToPopup(`✗ ${itemId} 失敗: ${error}`, 'error', platformId);
      }

      await chrome.storage.local.set(updates);
      notifyProgress();

      const interval = (s.config && s.config.intervalMs) || 3000;
      if (s.running) {
        setTimeout(() => processNext(platformId), interval);
      }
    }
  })();
  return true;
});

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.storage.local.set({
    running: false,
    config: { reduceAmount: 100, minPrice: 300, intervalMs: 3000 },
  });
});

// タブの URL 変化を監視してフェイルセーフ
// /edit から離れたら、CONTENT_RESULT が届かなかった場合でも成功と見なす
const tabPrevUrl = new Map();
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!changeInfo.url) return;
  const prev = tabPrevUrl.get(tabId);
  tabPrevUrl.set(tabId, changeInfo.url);

  const s = await chrome.storage.local.get([
    'running', 'currentItemId', 'currentTabId', 'currentPlatform',
  ]);
  if (!s.running) return;
  if (s.currentTabId !== tabId) return;
  if (!s.currentItemId) return;

  // URL が編集ページから離れた → 保存完了とみなす
  const platformId = s.currentPlatform;
  const wasEdit = prev && /\/edit/.test(prev);
  const isEdit = /\/edit/.test(changeInfo.url);
  if (wasEdit && !isEdit) {
    // 5秒待ってから CONTENT_RESULT 待ち（先に来るかもしれない）
    setTimeout(async () => {
      const s2 = await chrome.storage.local.get([
        `${platformId}_queue`, `${platformId}_processed`, 'running'
      ]);
      const queue = s2[`${platformId}_queue`] || [];
      // まだキューに残ってる = CONTENT_RESULT 未受信 → フェイルセーフ起動
      if (queue.includes(s.currentItemId) && s2.running) {
        const processed = s2[`${platformId}_processed`] || [];
        const newQueue = queue.filter((id) => id !== s.currentItemId);
        const updates = {};
        updates[`${platformId}_queue`] = newQueue;
        updates[`${platformId}_processed`] = [
          ...processed,
          { itemId: s.currentItemId, oldPrice: 0, newPrice: 0, viaFailsafe: true },
        ];
        await chrome.storage.local.set(updates);
        logToPopup(`✓ ${s.currentItemId} 完了（フェイルセーフ検知）`, 'success', platformId);
        broadcast({ type: 'PROGRESS' });
        const intervalMs = (await chrome.storage.local.get(['config']))?.config?.intervalMs || 3000;
        setTimeout(() => processNext(platformId), intervalMs);
      }
    }, 5000);
  }
});
