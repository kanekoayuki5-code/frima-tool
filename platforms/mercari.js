// メルカリ プラットフォーム設定

const MercariPlatform = {
  id: 'mercari',
  name: 'メルカリ',
  color: '#ff0211',

  isEditPage(url) {
    // メルカリの編集ページ: /sell/edit/m{id} または /sell/m{id}/edit
    return /jp\.mercari\.com\/sell\/(?:edit\/(m\d+)|(m\d+)\/edit)/.test(url);
  },

  extractItemId(url) {
    const m = url.match(/jp\.mercari\.com\/sell\/(?:edit\/(m\d+)|(m\d+)\/edit)/);
    return m ? (m[1] || m[2]) : null;
  },

  buildEditUrl(itemId) {
    return `https://jp.mercari.com/sell/edit/${itemId}`;
  },

  getListPageUrl(page) {
    // メルカリは page= パラメータでページング
    return `https://jp.mercari.com/mypage/listings?status=on_sale&page=${page}`;
  },

  itemIdRegex: /\/item\/(m\d+)/g,

  findPriceInput() {
    // メルカリ価格入力欄: aria-label="商品の価格" or name="price" or placeholder含む
    let input = document.querySelector('input[name="price"]');
    if (input) return input;
    input = document.querySelector('input[aria-label*="価格"]');
    if (input) return input;
    // フォールバック: number 型のうち、最大の値が入っているもの（販売価格）
    const candidates = [...document.querySelectorAll('input[type="number"], input[inputmode="numeric"]')];
    return candidates.find((el) => parseInt(el.value) > 100);
  },

  findSubmitButton() {
    // メルカリ更新ボタン: "変更する" or "更新する"
    const buttons = [...document.querySelectorAll('button')];
    return (
      buttons.find((b) => (b.textContent || '').trim() === '変更する') ||
      buttons.find((b) => (b.textContent || '').trim() === '更新する') ||
      buttons.find((b) => (b.textContent || '').trim() === '出品する')
    );
  },

  isSaveCompleted() {
    // 保存後は商品詳細ページにリダイレクト
    return !/\/sell\/(?:edit\/m\d+|m\d+\/edit)/.test(location.pathname);
  },
};

if (typeof window !== 'undefined') window.__MercariPlatform = MercariPlatform;
if (typeof self !== 'undefined') self.__MercariPlatform = MercariPlatform;
