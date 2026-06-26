// Yahoo!フリマ プラットフォーム設定
// content script からも background からも参照される

const YahooPlatform = {
  id: 'yahoo',
  name: 'Yahoo!フリマ',
  color: '#ff4757',

  // 編集ページ判定: /item/{id}/edit
  isEditPage(url) {
    return /paypayfleamarket\.yahoo\.co\.jp\/item\/(z\d+)\/edit/.test(url);
  },

  extractItemId(url) {
    const m = url.match(/paypayfleamarket\.yahoo\.co\.jp\/item\/(z\d+)\/edit/);
    return m ? m[1] : null;
  },

  buildEditUrl(itemId) {
    return `https://paypayfleamarket.yahoo.co.jp/item/${itemId}/edit`;
  },

  // 出品中商品リストを取得するためのページURL（複数ページ対応）
  getListPageUrl(page) {
    return `https://paypayfleamarket.yahoo.co.jp/my/item/selling?page=${page}`;
  },

  // HTML から商品IDを抽出する正規表現
  itemIdRegex: /\/item\/(z\d+)/g,

  // 価格入力欄を取得
  findPriceInput() {
    return [...document.querySelectorAll('input')].find(
      (el) => el.type === 'tel' && el.placeholder === '0'
    );
  },

  // 「変更する」ボタンを取得
  findSubmitButton() {
    return [...document.querySelectorAll('button')].find(
      (b) => (b.textContent || '').trim() === '変更する'
    );
  },

  // 保存後のリダイレクトを判定
  isSaveCompleted() {
    return !location.pathname.endsWith('/edit');
  },
};

if (typeof window !== 'undefined') window.__YahooPlatform = YahooPlatform;
if (typeof self !== 'undefined') self.__YahooPlatform = YahooPlatform;
