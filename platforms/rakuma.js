// ラクマ プラットフォーム設定

const RakumaPlatform = {
  id: 'rakuma',
  name: 'ラクマ',
  color: '#bf0000',

  // ラクマは編集→確認→保存の2段階
  isEditPage(url) {
    return /fril\.jp\/item\/[a-f0-9]{32}\/edit/.test(url);
  },

  // 確認ページ判定: URL or ページ内容（更新するボタン+チェックボックス）
  isConfirmPage(url) {
    if (RakumaPlatform.isEditPage(url)) return false;
    // URL パターン
    if (/fril\.jp\/.*\/(confirm|preview|publish|update|finish)/.test(url)) return true;
    // 内容判定: fril.jp 配下のどのページでも、「更新する」と「後から鑑定/確認済」の両方があれば確認ページとみなす
    if (typeof document === 'undefined') return false;
    if (!/fril\.jp/.test(url)) return false;
    const hasUpdateBtn = [...document.querySelectorAll('button, a[role="button"], input[type="submit"]')].some(
      (b) => ((b.textContent || b.value || '') + '').replace(/\s+/g, '').includes('更新する')
    );
    if (!hasUpdateBtn) return false;
    const bodyTxt = document.body ? document.body.textContent || '' : '';
    if (/後から鑑定|確認済|出品手数料|販売手数料/.test(bodyTxt)) return true;
    return false;
  },

  extractItemId(url) {
    const m = url.match(/fril\.jp\/item\/([a-f0-9]{32})/);
    return m ? m[1] : null;
  },

  buildEditUrl(itemId) {
    return `https://fril.jp/item/${itemId}/edit`;
  },

  getListPageUrl(page) {
    return `https://fril.jp/sell?page=${page}`;
  },

  itemIdRegex: /item\.fril\.jp\/([a-f0-9]{32})/g,

  findPriceInput() {
    let input = document.querySelector('input[name="sellPrice"]');
    if (input) return input;
    return document.querySelector('input[name*="price" i]');
  },

  // ラクマは多段保存
  //   編集ページ: 「確認する」 → 確認ページに遷移
  //   確認ページ: 「更新する」 → 完了
  findSubmitButton() {
    const buttons = [...document.querySelectorAll('button, input[type="submit"], a[role="button"]')];
    const norm = (el) => (el.textContent || el.value || '').replace(/\s+/g, '').trim();
    const isConfirm = RakumaPlatform.isConfirmPage(location.href);
    // 編集ページなら「確認する」優先、確認ページなら「更新する」優先
    const candidates = isConfirm
      ? ['更新する', '出品する', '変更する', '確認する']
      : ['確認する', '更新する', '変更する', '出品する'];
    for (const target of candidates) {
      const btn = buttons.find((b) => norm(b) === target && !b.disabled);
      if (btn) return btn;
    }
    for (const target of candidates) {
      const btn = buttons.find((b) => norm(b).includes(target) && !b.disabled);
      if (btn) return btn;
    }
    return null;
  },

  // 完了判定: /edit URL から離れたら完了（成功時は商品ページ等にリダイレクト）
  isSaveCompleted() {
    return !RakumaPlatform.isEditPage(location.href);
  },

  // 多段保存（確認ページがある）
  multiStepSave: true,
};

if (typeof window !== 'undefined') window.__RakumaPlatform = RakumaPlatform;
if (typeof self !== 'undefined') self.__RakumaPlatform = RakumaPlatform;
