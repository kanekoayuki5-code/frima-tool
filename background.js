// フリマツール - バックグラウンド（マルチプラットフォーム対応）

// service worker 内では window が存在しないため importScripts でロード
try {
  importScripts(
    'platforms/yahoo.js',
    'platforms/mercari.js',
    'platforms/rakuma.js',
    'scrapers.js'
  );
} catch (e) {
  console.error('platform load failed', e);
}

// LINE通知設定（ローカル専用ファイル・無ければ通知なしで動作）
try {
  importScripts('line_config.local.js');
} catch (e) {
  console.log('LINE config not found — LINE通知はスキップされます');
}

const PLATFORMS = {};
[self.__YahooPlatform, self.__MercariPlatform, self.__RakumaPlatform]
  .filter(Boolean)
  .forEach((p) => { PLATFORMS[p.id] = p; });

function getPlatform(id) { return PLATFORMS[id]; }

// ===== 自動値下げ（毎日実行）=====

// 季節除外ワード（popup.js と対で管理）
const AUTO_WINTER_WORDS = [
  'ダウン', 'コート', 'ニット', 'セーター', 'フリース', 'ボア',
  '中綿', '裏起毛', 'ウール', 'マフラー', '手袋', 'ニット帽', 'ヌプシ', 'ブーツ', 'ムートン',
];
const AUTO_SUMMER_WORDS = [
  '半袖', 'ハーフパンツ', 'ショートパンツ', 'サンダル', 'アロハ',
  'タンクトップ', '短パン', 'ショーツ',
];
// 値下げカレンダー:
//   冬物: 9月に解禁（秋の需要期に向けサイクル開始）〜2月末まで。3〜8月は寝かせる
//   夏物: 4月に解禁〜9月末（処分期）まで。10〜3月は寝かせる
//   春秋物・オールシーズン（ロンT/パーカー/ジーンズ等）: 通年対象
const WINTER_EXCLUDE_MONTHS = [3, 4, 5, 6, 7, 8];
const SUMMER_EXCLUDE_MONTHS = [10, 11, 12, 1, 2, 3];

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ===== Service Worker キープアライブ =====
// MV3のSWはイベントが無いと約30秒で停止される。メルカリ等のリスト取得は
// 数分間の長いawaitになるため、その間20秒ごとにAPIを叩いて延命する。
let keepAliveTimer = null;
let runnerActive = false; // このSWインスタンスが自動実行の実行主体か

function startKeepAlive() {
  if (keepAliveTimer) return;
  keepAliveTimer = setInterval(async () => {
    chrome.runtime.getPlatformInfo(() => {}); // 延命用のAPIコール
    if (runnerActive) {
      // 実行主体はハートビートを更新（停止検知用）
      const { autoRun } = await chrome.storage.local.get(['autoRun']);
      if (autoRun && autoRun.active) {
        autoRun.hb = Date.now();
        await chrome.storage.local.set({ autoRun });
      } else {
        stopKeepAlive();
      }
      // 1商品で固まっていないか監視（エラーダイアログ・離脱確認等で停止するケース）
      await checkItemStall();
    }
  }, 20000);
}

function stopKeepAlive() {
  if (keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
  runnerActive = false;
}

// 1商品の処理が2分以上進まない場合、失敗扱いにしてタブを閉じ、次の商品へ進む。
// メルカリのエラーモーダルや「サイトを離れますか？」ダイアログで
// タブが固まり、ユーザーがボタンを押すまで止まる問題への自動復旧。
const ITEM_STALL_MS = 120000;

async function checkItemStall() {
  const st = await chrome.storage.local.get([
    'running', 'currentItemId', 'currentTabId', 'currentPlatform', 'lastProgressAt', 'paused',
  ]);
  // 一時停止中は停滞と見なさない（タイマーも進めない）
  if (st.paused) {
    await chrome.storage.local.set({ lastProgressAt: Date.now() });
    return;
  }
  if (!st.running || !st.currentItemId) return;
  if (Date.now() - (st.lastProgressAt || 0) < ITEM_STALL_MS) return;

  const pid = st.currentPlatform;
  const itemId = st.currentItemId;
  logToPopup(`⚠ ${itemId} 2分間応答なし（エラーダイアログ等の可能性）→ 失敗扱いで次へ進みます`, 'error', pid);

  const s = await getPlatformState(pid);
  if (s.queue.includes(itemId)) {
    const updates = {};
    updates[`${pid}_queue`] = s.queue.filter((id) => id !== itemId);
    updates[`${pid}_failed`] = [
      ...(s.failed || []),
      { itemId, error: 'タイムアウト（エラーダイアログ等で停止）' },
    ];
    await chrome.storage.local.set(updates);
  }

  // 固まったタブは閉じる（ダイアログごと消える）。次はまっさらなタブで進む
  if (st.currentTabId) {
    try { await chrome.tabs.remove(st.currentTabId); } catch (e) {}
  }
  await chrome.storage.local.set({
    currentTabId: null,
    currentItemId: null,
    lastProgressAt: Date.now(),
  });
  notifyProgress();
  setTimeout(() => processNext(pid), 2000);
}

// SWが再起動した時、自動実行が中断されたままなら再開する
// （ハートビートが2分以上止まっていたら前のSWは死んだと判断）
async function watchAutoStall() {
  const { autoRun, paused } = await chrome.storage.local.get(['autoRun', 'paused']);
  if (!autoRun || !autoRun.active) {
    if (!runnerActive) stopKeepAlive();
    return;
  }
  // 一時停止中は「中断」と誤検知して勝手に再開しない
  if (paused) {
    setTimeout(watchAutoStall, 30000);
    return;
  }
  if (!runnerActive && Date.now() - (autoRun.hb || 0) > 120000) {
    logToPopup('[自動] 中断を検知したため再開します', 'info');
    runnerActive = true;
    await chrome.storage.local.set({ running: false, currentItemId: null });
    const remaining = [autoRun.current, ...(autoRun.remaining || [])].filter(Boolean);
    await chrome.storage.local.set({
      autoRun: { ...autoRun, remaining, current: null, hb: Date.now() },
    });
    await advanceAutoRun();
    return;
  }
  setTimeout(watchAutoStall, 30000);
}

// SW起動時: 自動実行が中断状態なら監視開始
(async () => {
  try {
    const { autoRun } = await chrome.storage.local.get(['autoRun']);
    if (autoRun && autoRun.active) {
      startKeepAlive();
      watchAutoStall();
    }
  } catch (e) {}
})();

const DEFAULT_AUTO_CONFIG = {
  enabled: false,
  time: '20:00',
  platforms: ['yahoo', 'mercari', 'rakuma'],
  reduceAmount: 100,
  minPrice: 300,
  skipAtOrBelow: 1000,
  intervalMs: 4000,
  cycleDays: 20,
  seasonAuto: true,
};

// 保存済みリスト＋サイクル状態＋季節ルールから今日のキューを作る
// itemCfgAll に個別設定がある商品は、20日停止・季節除外の対象外（設定が最優先）
function buildAutoQueue(ids, titles, meta, cfg, itemCfgAll = {}) {
  const today = todayStr();
  const month = new Date().getMonth() + 1;
  let seasonEx = [];
  if (cfg.seasonAuto) {
    if (WINTER_EXCLUDE_MONTHS.includes(month)) seasonEx = seasonEx.concat(AUTO_WINTER_WORDS);
    if (SUMMER_EXCLUDE_MONTHS.includes(month)) seasonEx = seasonEx.concat(AUTO_SUMMER_WORDS);
  }
  const seasonExLower = seasonEx.map((w) => w.toLowerCase());
  const queue = [];
  const relist = [];
  let seasonSkip = 0;
  let doneToday = 0;
  for (const id of ids) {
    const m = meta[id];
    const hasItemCfg = !!itemCfgAll[id];
    // 自動周回サイクルの対象（sp>=2000）は日数満了で止めない
    const autoCycles = (m?.sp || 0) >= 2000;
    // サイクル満了 → 再出品推奨（周回制の商品は対象外）
    if (!hasItemCfg && !autoCycles && (m?.n || 0) >= cfg.cycleDays) {
      relist.push({ id, title: titles[id] || '', n: m.n, total: m.n * cfg.reduceAmount });
      continue;
    }
    // 今日すでに値下げ済み（手動含む）はスキップ
    if (m?.last === today) { doneToday++; continue; }
    // 季節除外（個別設定商品は対象外）
    const t = (titles[id] || '').toLowerCase();
    if (!hasItemCfg && t && seasonExLower.some((w) => t.includes(w))) { seasonSkip++; continue; }
    queue.push(id);
  }
  return { queue, relist, seasonSkip, doneToday };
}

async function startAutoForPlatform(platformId) {
  // Step 1: 商品リストを自動取得（新規出品を取り込み・売れた商品を除外）
  try {
    logToPopup(`[自動] ${platformId}: 商品リスト取得中...`, 'info', platformId);
    const items = await autoFetchPlatformItems(
      platformId,
      (t) => logToPopup(`[自動] ${t}`, 'info', platformId)
    );
    if (items.length > 0) {
      const prevData = await chrome.storage.local.get([`${platformId}_titles`]);
      const prevTitles = prevData[`${platformId}_titles`] || {};
      const newIds = items.map((it) => it.id);
      const newTitles = {};
      for (const it of items) {
        // 新規取得でタイトルが取れなかったIDは前回のタイトルを引き継ぐ
        newTitles[it.id] = it.title || prevTitles[it.id] || '';
      }
      await chrome.storage.local.set({
        [`${platformId}_allItemIds`]: newIds,
        [`${platformId}_titles`]: newTitles,
      });
      logToPopup(`[自動] ${platformId}: リスト更新 ${newIds.length}件`, 'success', platformId);
    } else {
      logToPopup(`[自動] ${platformId}: リスト取得0件→前回のリストを使用`, 'error', platformId);
    }
  } catch (e) {
    logToPopup(`[自動] ${platformId}: リスト取得失敗(${e.message})→前回のリストを使用`, 'error', platformId);
  }

  // Step 2: サイクル・季節ルールを適用してキュー構築
  const data = await chrome.storage.local.get([
    `${platformId}_allItemIds`, `${platformId}_titles`, `${platformId}_meta`,
    `${platformId}_itemCfg`, 'autoConfig',
  ]);
  const cfg = { ...DEFAULT_AUTO_CONFIG, ...(data.autoConfig || {}) };
  const ids = data[`${platformId}_allItemIds`] || [];
  const titles = data[`${platformId}_titles`] || {};
  const meta = data[`${platformId}_meta`] || {};

  if (ids.length === 0) {
    logToPopup(`[自動] ${platformId}: 商品リストが空のためスキップ`, 'error', platformId);
    return false;
  }

  // 売れた・削除された商品のサイクル記録を掃除（リストに無いIDのmetaを削除）
  const idSet = new Set(ids);
  let pruned = 0;
  for (const key of Object.keys(meta)) {
    if (!idSet.has(key)) { delete meta[key]; pruned++; }
  }
  if (pruned > 0) {
    await chrome.storage.local.set({ [`${platformId}_meta`]: meta });
  }

  const { queue, relist, seasonSkip, doneToday } = buildAutoQueue(
    ids, titles, meta, cfg, data[`${platformId}_itemCfg`] || {}
  );
  await chrome.storage.local.set({ [`${platformId}_relist`]: relist });

  if (queue.length === 0) {
    logToPopup(`[自動] ${platformId}: 対象0件（済${doneToday}/季節除外${seasonSkip}/満了${relist.length}）`, 'info', platformId);
    return false;
  }

  logToPopup(
    `[自動] ${platformId}: ${queue.length}件を値下げ開始（季節除外${seasonSkip}件・サイクル満了${relist.length}件）`,
    'info', platformId
  );
  await chrome.storage.local.set({
    [`${platformId}_itemIds`]: queue,
    [`${platformId}_queue`]: [...queue],
    [`${platformId}_processed`]: [],
    [`${platformId}_failed`]: [],
    [`${platformId}_skipped`]: [],
    running: true,
    currentPlatform: platformId,
    config: { reduceAmount: cfg.reduceAmount, minPrice: cfg.minPrice, skipAtOrBelow: cfg.skipAtOrBelow || 0, intervalMs: cfg.intervalMs },
  });
  processNext(platformId);
  return true;
}

// 3サービスの商品リストを順番に一括取得（値下げはしない）
async function fetchAllPlatformLists() {
  const { running } = await chrome.storage.local.get(['running']);
  if (running) {
    logToPopup('値下げ実行中のため一括取得はスキップしました', 'error');
    return;
  }
  startKeepAlive(); // 長時間処理でSWが落ちないように延命
  try {
    for (const pid of ['yahoo', 'mercari', 'rakuma']) {
      try {
        logToPopup(`[一括取得] ${pid}: 商品リスト取得中...`, 'info', pid);
        const items = await autoFetchPlatformItems(
          pid,
          (t) => logToPopup(`[一括取得] ${t}`, 'info', pid)
        );
        if (items.length > 0) {
          const prevData = await chrome.storage.local.get([`${pid}_titles`]);
          const prevTitles = prevData[`${pid}_titles`] || {};
          const newIds = items.map((it) => it.id);
          const newTitles = {};
          for (const it of items) {
            newTitles[it.id] = it.title || prevTitles[it.id] || '';
          }
          await chrome.storage.local.set({
            [`${pid}_allItemIds`]: newIds,
            [`${pid}_titles`]: newTitles,
            [`${pid}_itemIds`]: newIds,
            [`${pid}_queue`]: [...newIds],
            [`${pid}_processed`]: [],
            [`${pid}_failed`]: [],
            [`${pid}_skipped`]: [],
          });
          logToPopup(`[一括取得] ${pid}: ${newIds.length}件を取得しました`, 'success', pid);
        } else {
          logToPopup(`[一括取得] ${pid}: 0件（前回のリストを維持）`, 'error', pid);
        }
      } catch (e) {
        logToPopup(`[一括取得] ${pid}: 失敗 (${e.message})`, 'error', pid);
      }
      notifyProgress();
    }
    logToPopup('✅ 一括リスト取得が完了しました', 'success');
  } finally {
    const { autoRun } = await chrome.storage.local.get(['autoRun']);
    if (!autoRun || !autoRun.active) stopKeepAlive();
  }
}

async function runDailyAuto(force = false) {
  const data = await chrome.storage.local.get(['autoConfig', 'running', 'paused']);
  const cfg = { ...DEFAULT_AUTO_CONFIG, ...(data.autoConfig || {}) };
  if (!cfg.enabled && !force) return;
  if (data.paused && !force) {
    logToPopup('[自動] 一時停止中のため今日の自動値下げをスキップ（再開ボタンで解除できます）', 'error');
    return;
  }
  if (data.running) {
    logToPopup('[自動] 手動実行中のため今日の自動値下げをスキップ', 'error');
    return;
  }
  runnerActive = true;
  startKeepAlive();
  await chrome.storage.local.set({
    autoRun: {
      active: true,
      remaining: [...cfg.platforms],
      current: null,
      results: {},
      date: todayStr(),
      hb: Date.now(),
    },
  });
  await advanceAutoRun();
}

// 次のプラットフォームへ進む（全部終わったらサマリ保存）
async function advanceAutoRun() {
  const data = await chrome.storage.local.get(['autoRun']);
  const ar = data.autoRun;
  if (!ar || !ar.active) return;
  const remaining = [...(ar.remaining || [])];
  while (remaining.length > 0) {
    const pid = remaining.shift();
    // current に処理中プラットフォームを記録（SW死亡時の再開用）
    await chrome.storage.local.set({
      autoRun: { ...ar, remaining, current: pid, hb: Date.now() },
    });
    const started = await startAutoForPlatform(pid);
    if (started) return; // 完了時に processNext 側から再度 advanceAutoRun が呼ばれる
  }
  // 全プラットフォーム終了
  await chrome.storage.local.set({
    autoRun: { ...ar, active: false, remaining: [], current: null },
    lastAutoRun: { date: ar.date, finishedAt: new Date().toISOString(), results: ar.results || {} },
  });
  stopKeepAlive();
  logToPopup('✅ [自動] 本日の自動値下げが完了しました', 'success');
  // LINEに結果と再出品推奨URLを送信
  await sendAutoRunReport(ar);
}

// 商品ページURL（スマホでそのまま開ける）
function buildItemUrl(platformId, itemId) {
  const map = {
    yahoo: `https://paypayfleamarket.yahoo.co.jp/item/${itemId}`,
    mercari: `https://jp.mercari.com/item/${itemId}`,
    rakuma: `https://item.fril.jp/${itemId}`,
  };
  return map[platformId] || itemId;
}

// LINE push送信
async function sendLineMessage(text) {
  const cfg = self.__LINE_CONFIG;
  if (!cfg || !cfg.token || !cfg.to) return false;
  try {
    const res = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.token}`,
      },
      body: JSON.stringify({
        to: cfg.to,
        messages: [{ type: 'text', text: text.slice(0, 4900) }],
      }),
    });
    return res.ok;
  } catch (e) {
    console.error('LINE送信失敗', e);
    return false;
  }
}

// 自動実行完了後のLINEレポート（結果サマリ＋再出品推奨URL）
async function sendAutoRunReport(ar) {
  const names = { yahoo: 'ヤフ', mercari: 'メル', rakuma: 'ラクマ' };
  const lines = [`🏷 自動値下げ完了 (${ar.date})`];

  const results = ar.results || {};
  let anyResult = false;
  for (const [pid, v] of Object.entries(results)) {
    lines.push(`${names[pid] || pid}: 成功${v.ok} 失敗${v.fail} スキップ${v.skip}`);
    if (v.ok + v.fail + v.skip > 0) anyResult = true;
  }

  // 失敗の理由を添付（各サービス最大5件）
  const failKeys = ['yahoo_failed', 'mercari_failed', 'rakuma_failed'];
  const failData = await chrome.storage.local.get(failKeys);
  const failLines = [];
  for (const pid of ['yahoo', 'mercari', 'rakuma']) {
    const failed = failData[`${pid}_failed`] || [];
    if (failed.length === 0) continue;
    failLines.push(`▼${names[pid]}の失敗 ${failed.length}件`);
    for (const f of failed.slice(0, 5)) {
      failLines.push(`${f.itemId}: ${(f.error || '理由不明').slice(0, 40)}`);
    }
    if (failed.length > 5) failLines.push(`…他${failed.length - 5}件`);
  }
  if (failLines.length > 0) {
    lines.push('');
    lines.push(...failLines);
  }

  // 再出品推奨（サイクル満了）をURL付きで
  const relistKeys = ['yahoo_relist', 'mercari_relist', 'rakuma_relist'];
  const relistData = await chrome.storage.local.get(relistKeys);
  let relistTotal = 0;
  const relistLines = [];
  for (const pid of ['yahoo', 'mercari', 'rakuma']) {
    const relist = relistData[`${pid}_relist`] || [];
    if (relist.length === 0) continue;
    relistTotal += relist.length;
    relistLines.push(`▼${names[pid]} ${relist.length}件`);
    // 1通に収めるため各サービス最大10件
    for (const r of relist.slice(0, 10)) {
      const title = (r.title || '').slice(0, 25);
      relistLines.push(`${title}`);
      relistLines.push(buildItemUrl(pid, r.id));
    }
    if (relist.length > 10) relistLines.push(`…他${relist.length - 10}件（ツールでコピー可）`);
  }

  if (relistTotal > 0) {
    lines.push('');
    lines.push(`📦 サイクル満了・再出品推奨 ${relistTotal}件`);
    lines.push(...relistLines);
  }

  // 2周以上売れ残り（要判断）: 深追いONにするか・再出品するか・まとめ売りか
  const stuckLines = [];
  let stuckTotal = 0;
  for (const pid of ['yahoo', 'mercari', 'rakuma']) {
    const d = await chrome.storage.local.get([
      `${pid}_allItemIds`, `${pid}_titles`, `${pid}_meta`, `${pid}_itemCfg`,
    ]);
    const metaAll = d[`${pid}_meta`] || {};
    const cfgAll = d[`${pid}_itemCfg`] || {};
    const titles = d[`${pid}_titles`] || {};
    const stuck = (d[`${pid}_allItemIds`] || []).filter(
      (id) => (metaAll[id]?.cyc || 0) >= 2 && !cfgAll[id]?.deep
    );
    if (stuck.length === 0) continue;
    stuckTotal += stuck.length;
    stuckLines.push(`▼${names[pid]} ${stuck.length}件`);
    for (const id of stuck.slice(0, 5)) {
      stuckLines.push((titles[id] || '').slice(0, 25));
      stuckLines.push(buildItemUrl(pid, id));
    }
    if (stuck.length > 5) stuckLines.push(`…他${stuck.length - 5}件`);
  }
  if (stuckTotal > 0) {
    lines.push('');
    lines.push(`🔁 2周売れ残り・要判断 ${stuckTotal}件`);
    lines.push('（管理ページで「深追い」ONにすると下限が周回ごとに10%下がります。再出品やまとめ売りもあり）');
    lines.push(...stuckLines);
  }

  if (!anyResult && relistTotal === 0) return; // 何もなければ通知しない
  await sendLineMessage(lines.join('\n'));
}

// 自動実行中のプラットフォームが完了した時に呼ぶ
async function onPlatformFinished(platformId) {
  const data = await chrome.storage.local.get([
    'autoRun', `${platformId}_processed`, `${platformId}_failed`, `${platformId}_skipped`,
  ]);
  const ar = data.autoRun;
  if (!ar || !ar.active) return;
  ar.results = ar.results || {};
  ar.results[platformId] = {
    ok: (data[`${platformId}_processed`] || []).length,
    fail: (data[`${platformId}_failed`] || []).length,
    skip: (data[`${platformId}_skipped`] || []).length,
  };
  await chrome.storage.local.set({ autoRun: ar });
  await advanceAutoRun();
}

// アラーム登録
function scheduleDailyAlarm(timeStr) {
  const [h, mnt] = (timeStr || '06:00').split(':').map(Number);
  const now = new Date();
  const next = new Date(now);
  next.setHours(h, mnt || 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  chrome.alarms.create('daily-auto-reduce', { when: next.getTime(), periodInMinutes: 1440 });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'daily-auto-reduce') runDailyAuto();
});

// 設定変更を監視してアラームを張り直す
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.autoConfig) return;
  const cfg = changes.autoConfig.newValue;
  if (cfg && cfg.enabled) {
    scheduleDailyAlarm(cfg.time);
  } else {
    chrome.alarms.clear('daily-auto-reduce');
  }
});

// アラームが消えていたら復元（拡張の再読み込み・更新でchrome.alarmsは消えるため、
// service worker が起きるたびにチェックする）
async function ensureAlarm() {
  const { autoConfig } = await chrome.storage.local.get(['autoConfig']);
  if (!autoConfig || !autoConfig.enabled) return;
  const alarm = await chrome.alarms.get('daily-auto-reduce');
  if (!alarm) {
    scheduleDailyAlarm(autoConfig.time);
    console.log('daily-auto-reduce アラームを復元しました');
  }
}

// ブラウザ起動時・拡張更新時・SW起動時にアラーム復元
chrome.runtime.onStartup.addListener(ensureAlarm);
ensureAlarm();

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
  const { paused } = await chrome.storage.local.get(['paused']);
  if (paused) {
    logToPopup('⏸ 一時停止中（▶再開ボタンで続きから処理します）', 'info', platformId);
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
    // 自動実行中なら次のプラットフォームへ
    onPlatformFinished(platformId);
    return;
  }

  const nextId = s.queue[0];
  await chrome.storage.local.set({ currentItemId: nextId });

  // 個別設定（開始/下限/幅）を解決。3周目以降は下限を周回ごとに10%ずつ下げる
  const cfgData = await chrome.storage.local.get([
    `${platformId}_itemCfg`, `${platformId}_meta`,
  ]);
  const rawCfg = (cfgData[`${platformId}_itemCfg`] || {})[nextId];
  let currentItemCfg = null;
  if (rawCfg && rawCfg.start) {
    // 入力は開始価格だけでOK:
    //   下限 = 開始 - 1500円（手入力で上書き可）
    //   幅   = 1周15日で下限に着く額（既定1500円幅なら100円/日、上書き可）
    const baseFloor = Math.max(300, rawCfg.floor || rawCfg.start - 1500);
    const cyc = ((cfgData[`${platformId}_meta`] || {})[nextId] || {}).cyc || 0;
    // 「深追い」ONの商品だけ、3周目以降は下限を周回ごとに10%ずつ下げる
    const effFloor = rawCfg.deep
      ? Math.max(300, Math.round((baseFloor * Math.pow(0.9, Math.max(0, cyc - 1))) / 10) * 10)
      : baseFloor;
    const autoStep = Math.max(
      50,
      Math.ceil((rawCfg.start - baseFloor) / 15 / 10) * 10
    );
    currentItemCfg = {
      itemId: nextId,
      start: rawCfg.start,
      floor: effFloor,
      step: rawCfg.step || autoStep,
    };
  } else {
    // ===== 入力ゼロの自動サイクル（既定動作）=====
    // 記録済みの初回価格(sp)を開始価格として、下限=開始-1500・100円/日で周回。
    // 2000円未満の商品は周回させず従来ルール（1000円以下で停止）に任せる
    const m = (cfgData[`${platformId}_meta`] || {})[nextId];
    if (m && m.sp && m.sp >= 2000) {
      const baseFloor = Math.max(300, m.sp - 1500);
      const cyc = m.cyc || 0;
      const deep = !!(rawCfg && rawCfg.deep); // 深追いフラグだけの設定も可
      const effFloor = deep
        ? Math.max(300, Math.round((baseFloor * Math.pow(0.9, Math.max(0, cyc - 1))) / 10) * 10)
        : baseFloor;
      currentItemCfg = { itemId: nextId, start: m.sp, floor: effFloor, step: 100 };
    }
  }
  await chrome.storage.local.set({ currentItemCfg });

  const editUrl = platform.buildEditUrl(nextId);

  // 既存タブを再利用、なければ新規作成
  const { tabUseCount = 0 } = await chrome.storage.local.get(['tabUseCount']);
  let tab;
  if (s.currentTabId) {
    try {
      tab = await chrome.tabs.get(s.currentTabId);
    } catch {
      tab = null;
    }
  }

  // メモリ肥大によるタブクラッシュ（エラーコード5）対策:
  // 15件処理するごとにタブを閉じて新品に作り直す
  if (tab && tabUseCount >= 15) {
    logToPopup('🔄 タブをリフレッシュ（メモリ対策）', 'info', platformId);
    try { await chrome.tabs.remove(tab.id); } catch (e) {}
    tab = null;
    await chrome.storage.local.set({ tabUseCount: 0 });
  }

  if (!tab) {
    tab = await chrome.tabs.create({ url: editUrl, active: true });
    await chrome.storage.local.set({
      currentTabId: tab.id,
      lastProgressAt: Date.now(),
      tabUseCount: 1,
    });
    logToPopup(`▶ ${nextId} 処理開始（新規タブ）`, 'info', platformId);
    return;
  }

  await chrome.storage.local.set({
    currentTabId: tab.id,
    lastProgressAt: Date.now(),
    tabUseCount: tabUseCount + 1,
  });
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
      await chrome.storage.local.set({ running: false, paused: false });
      return;
    }
    if (msg.type === 'RESUME') {
      await chrome.storage.local.set({ paused: false, lastProgressAt: Date.now() });
      const st = await chrome.storage.local.get(['running', 'currentPlatform']);
      if (st.running && st.currentPlatform) {
        logToPopup('▶ 再開します（続きから処理）', 'info', st.currentPlatform);
        processNext(st.currentPlatform);
      }
      return;
    }
    if (msg.type === 'AUTO_RUN_NOW') {
      logToPopup('[自動] 手動トリガーで自動値下げを開始します', 'info');
      runDailyAuto(true);
      return;
    }
    if (msg.type === 'FETCH_ALL') {
      fetchAllPlatformLists();
      return;
    }
    if (msg.type === 'CONTENT_RESULT') {
      await chrome.storage.local.set({ lastProgressAt: Date.now() });
      const { itemId, platformId, success, oldPrice, newPrice, error, skipped, cycleReset } = msg;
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
        if (cycleReset) {
          logToPopup(`↻ ${itemId} 1周完了 ¥${oldPrice} → ¥${newPrice}（開始価格に戻して再スタート）`, 'success', platformId);
        } else {
          logToPopup(`✓ ${itemId} ¥${oldPrice} → ¥${newPrice}`, 'success', platformId);
        }
        // サイクル管理: 値下げ回数と日付を記録（手動・自動共通）
        const metaData = await chrome.storage.local.get([`${platformId}_meta`]);
        const meta = metaData[`${platformId}_meta`] || {};
        const prev = meta[itemId] || {};
        meta[itemId] = {
          sp: prev.sp || (oldPrice > 0 ? oldPrice : undefined), // 開始価格
          sd: prev.sd || todayStr(),                            // 開始日
          n: (prev.n || 0) + 1,                                 // 値下げ回数
          cyc: (prev.cyc || 0) + (cycleReset ? 1 : 0),          // 完了した周回数
          last: todayStr(),                                     // 最終値下げ日
        };
        updates[`${platformId}_meta`] = meta;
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
        // サイクル記録（フェイルセーフ経由でも1回とカウント）
        const metaData = await chrome.storage.local.get([`${platformId}_meta`]);
        const meta = metaData[`${platformId}_meta`] || {};
        const prevMeta = meta[s.currentItemId] || {};
        meta[s.currentItemId] = {
          sp: prevMeta.sp,
          sd: prevMeta.sd || todayStr(),
          n: (prevMeta.n || 0) + 1,
          cyc: prevMeta.cyc || 0,
          last: todayStr(),
        };
        updates[`${platformId}_meta`] = meta;
        await chrome.storage.local.set(updates);
        logToPopup(`✓ ${s.currentItemId} 完了（フェイルセーフ検知）`, 'success', platformId);
        broadcast({ type: 'PROGRESS' });
        const intervalMs = (await chrome.storage.local.get(['config']))?.config?.intervalMs || 3000;
        setTimeout(() => processNext(platformId), intervalMs);
      }
    }, 5000);
  }
});
