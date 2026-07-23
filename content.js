// フリマツール - コンテンツスクリプト（マルチプラットフォーム対応）
// 編集ページで自動的に値下げを実行

(async function () {
  const platforms = [
    window.__YahooPlatform,
    window.__MercariPlatform,
    window.__RakumaPlatform,
  ].filter(Boolean);

  // 編集ページか確認ページか判定
  const editPlatform = platforms.find((p) => p.isEditPage(location.href));
  const confirmPlatform = platforms.find(
    (p) => typeof p.isConfirmPage === 'function' && p.isConfirmPage(location.href)
  );
  const platform = editPlatform || confirmPlatform;
  if (!platform) return;

  const itemId = platform.extractItemId(location.href);
  if (!itemId) return;

  const state = await chrome.storage.local.get([
    'running', 'currentItemId', 'config', 'currentPlatform', 'currentItemCfg'
  ]);

  if (!state.running) return;
  if (state.currentItemId !== itemId) return;
  if (state.currentPlatform && state.currentPlatform !== platform.id) return;

  const config = state.config || { reduceAmount: 100, minPrice: 300 };
  // この商品専用の個別設定（開始/下限/幅）があれば優先する
  const itemCfg =
    state.currentItemCfg && state.currentItemCfg.itemId === itemId
      ? state.currentItemCfg
      : null;

  try {
    // 編集ページ: 価格変更 + 確認 + 更新までを1回で実行
    await waitForReady(platform);
    const result = await performReduce(platform, config, itemCfg);

    chrome.runtime.sendMessage({
      type: 'CONTENT_RESULT',
      itemId,
      platformId: platform.id,
      ...result,
    });
  } catch (e) {
    chrome.runtime.sendMessage({
      type: 'CONTENT_RESULT',
      itemId,
      platformId: platform.id,
      success: false,
      error: e.message,
    });
  }
})();

// 確認ページでの最終ボタン押下
async function performConfirmStep(platform) {
  // ラクマ確認ページの「後から鑑定」チェックボックスをON
  await sleep(1500); // ページ完全ロード待ち
  await checkAllRequiredCheckboxes();
  await sleep(800);

  // ボタン出現待ち
  let btn = null;
  for (let i = 0; i < 30; i++) {
    btn = platform.findSubmitButton();
    if (btn && !btn.disabled) break;
    // チェックボックス再試行
    await checkAllRequiredCheckboxes();
    await sleep(500);
  }
  if (!btn) {
    return { success: false, error: '確認ページの最終ボタンが見つかりません' };
  }
  if (btn.disabled) {
    return { success: false, error: '最終ボタンが disabled（同意チェック等が不足）' };
  }
  btn.scrollIntoView({ block: 'center' });
  await sleep(500);

  const clicked = callReactOnClick(btn);
  if (!clicked) {
    ['mousedown', 'mouseup', 'click'].forEach((type) => {
      btn.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, view: window })
      );
    });
  }
  await sleep(500);
  btn.click();

  // ナビゲーション待ち
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    if (platform.isSaveCompleted()) {
      return { success: true };
    }
  }
  return { success: false, error: '確認後リダイレクト無し' };
}

// 確認ページにある「同意」「鑑定」「確認済」チェックボックスを全部ONにする
async function checkAllRequiredCheckboxes() {
  const checkboxes = [...document.querySelectorAll('input[type="checkbox"]')];
  for (const cb of checkboxes) {
    if (cb.disabled || cb.checked) continue;
    // ラベルテキスト取得
    let labelText = '';
    const labelFor = cb.id ? document.querySelector(`label[for="${cb.id}"]`) : null;
    if (labelFor) labelText = labelFor.textContent || '';
    if (!labelText) {
      const parentLabel = cb.closest('label');
      if (parentLabel) labelText = parentLabel.textContent || '';
    }
    if (!labelText && cb.parentElement) {
      labelText = cb.parentElement.textContent || '';
    }
    // 同意系のキーワードを含むチェックボックスをON
    const triggerWords = ['同意', '鑑定', '確認済', '承諾', '了承', 'agree'];
    const isRequired = triggerWords.some((w) => labelText.includes(w));
    if (isRequired) {
      // React対応のチェック
      cb.focus();
      cb.click();
      await sleep(150);
      // 念のため値を直接設定
      if (!cb.checked) {
        const setter = Object.getOwnPropertyDescriptor(
          Object.getPrototypeOf(cb), 'checked'
        ).set;
        setter.call(cb, true);
        cb.dispatchEvent(new Event('change', { bubbles: true }));
        cb.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  }
}

// 価格入力欄が現れるまで待つ
async function waitForReady(platform) {
  for (let i = 0; i < 60; i++) {
    const input = platform.findPriceInput();
    if (input && input.value) return;
    await sleep(500);
  }
}

// React の _valueTracker をリセットしてからネイティブ値を設定
function setReactInputValue(input, value) {
  const tracker = input._valueTracker;
  if (tracker) {
    tracker.setValue('');
  }
  const proto = Object.getPrototypeOf(input);
  const protoSetter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  protoSetter.call(input, value);
}

// React Fiber の onChange ハンドラを直接呼ぶ
function callReactOnChange(input, newValue) {
  const propsKey = Object.keys(input).find((k) => k.startsWith('__reactProps'));
  if (!propsKey) return false;
  const props = input[propsKey];
  if (typeof props.onChange === 'function') {
    setReactInputValue(input, newValue);
    try {
      props.onChange({
        target: Object.assign(Object.create(input), { value: newValue }),
        currentTarget: input,
        preventDefault: () => {},
        stopPropagation: () => {},
        type: 'change',
        bubbles: true,
      });
      return true;
    } catch (e) {
      return false;
    }
  }
  return false;
}

// React Fiber の onClick を直接呼ぶ
function callReactOnClick(btn) {
  const propsKey = Object.keys(btn).find((k) => k.startsWith('__reactProps'));
  if (!propsKey) return false;
  const props = btn[propsKey];
  if (typeof props.onClick === 'function') {
    try {
      props.onClick({
        preventDefault: () => {},
        stopPropagation: () => {},
        target: btn,
        currentTarget: btn,
        type: 'click',
      });
      return true;
    } catch (e) {
      return false;
    }
  }
  return false;
}

async function performReduce(platform, config, itemCfg = null) {
  const input = platform.findPriceInput();
  if (!input) {
    return { success: false, error: '価格入力欄が見つかりません' };
  }

  const oldPrice = parseInt(input.value);
  if (!oldPrice || isNaN(oldPrice)) {
    return { success: false, error: '価格の取得失敗', oldPrice };
  }

  let newPrice;
  let cycleReset = false;

  if (itemCfg) {
    // ===== 個別設定モード: 開始価格〜下限価格を周回 =====
    const step = itemCfg.step || config.reduceAmount || 100;
    const floor = Math.max(itemCfg.floor || 300, 300);
    newPrice = oldPrice - step;
    if (newPrice < floor) {
      // 1周完了 → 開始価格に戻して再スタート
      if ((itemCfg.start || 0) > floor) {
        newPrice = itemCfg.start;
        cycleReset = true;
      } else {
        return {
          success: false,
          skipped: true,
          error: '個別設定の開始価格が下限以下のためスキップ',
          oldPrice,
        };
      }
    }
  } else {
    // ===== 一括設定モード（従来通り）=====
    // 低額商品は値下げ対象外（利益保護）
    if (config.skipAtOrBelow && oldPrice <= config.skipAtOrBelow) {
      return {
        success: false,
        skipped: true,
        error: `¥${config.skipAtOrBelow}以下のため対象外`,
        oldPrice,
      };
    }

    newPrice = oldPrice - config.reduceAmount;
    if (newPrice < config.minPrice) {
      return {
        success: false,
        skipped: true,
        error: `最低価格${config.minPrice}円未満になるためスキップ`,
        oldPrice,
      };
    }
  }

  // フォーカス→全選択
  input.focus();
  input.click();
  await sleep(150);
  input.select();
  await sleep(150);

  // _valueTracker リセット + native value setter + InputEvent
  setReactInputValue(input, String(newPrice));
  input.dispatchEvent(
    new InputEvent('input', {
      bubbles: true,
      cancelable: true,
      inputType: 'insertText',
      data: String(newPrice),
    })
  );
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(800);

  // 上記でダメなら React fiber の onChange を直接呼ぶ
  if (input.value !== String(newPrice)) {
    callReactOnChange(input, String(newPrice));
    await sleep(500);
  }

  input.blur();
  input.dispatchEvent(new Event('blur', { bubbles: true }));
  await sleep(800);

  if (input.value !== String(newPrice)) {
    return {
      success: false,
      error: `入力反映失敗 (現在値:${input.value})`,
      oldPrice,
      newPrice,
    };
  }

  await sleep(500);

  // ボタン押下（最大3回再試行）
  let btn = platform.findSubmitButton();
  if (!btn) {
    for (let i = 0; i < 10 && !btn; i++) {
      await sleep(500);
      btn = platform.findSubmitButton();
    }
  }
  if (!btn) {
    return { success: false, error: '送信ボタンが見つかりません', oldPrice, newPrice };
  }
  btn.scrollIntoView({ block: 'center' });
  await sleep(500);

  await clickButtonRobust(btn);

  // ラクマは確認画面が同じURLで切り替わる SPA。
  // 「後から鑑定」テキストが出現したら確認画面と判定して、チェックON→更新する。
  if (platform.id === 'rakuma') {
    const confirmAppeared = await waitForConfirmView(8000);
    if (confirmAppeared) {
      await checkAllRequiredCheckboxes();
      await sleep(800);
      const finalBtn = await waitForFinalButton(8000);
      if (!finalBtn) {
        return { success: false, error: '更新するボタンが見つかりません', oldPrice, newPrice };
      }
      if (finalBtn.disabled) {
        // チェック再試行
        await checkAllRequiredCheckboxes();
        await sleep(1000);
        if (finalBtn.disabled) {
          return { success: false, error: '更新するボタンが disabled のまま', oldPrice, newPrice };
        }
      }
      finalBtn.scrollIntoView({ block: 'center' });
      await sleep(400);
      await clickButtonRobust(finalBtn);
    }
  }

  // ナビゲーションを待つ
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    if (platform.isSaveCompleted()) {
      return { success: true, oldPrice, newPrice, cycleReset };
    }
  }

  return {
    success: false,
    error: 'リダイレクト発生せず（保存失敗の可能性）',
    oldPrice,
    newPrice,
  };
}

// ボタンを多段戦略でクリック
async function clickButtonRobust(btn) {
  const clicked1 = callReactOnClick(btn);
  if (!clicked1) {
    ['mousedown', 'mouseup', 'click'].forEach((type) => {
      btn.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, view: window })
      );
    });
  }
  await sleep(300);
  try { btn.click(); } catch (e) {}
}

// ラクマ：確認画面が出現するまで待機（最大ms）
async function waitForConfirmView(maxMs) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const txt = document.body ? document.body.textContent || '' : '';
    if (/後から鑑定|確認済|販売手数料|受取金額/.test(txt)) {
      return true;
    }
    await sleep(300);
  }
  return false;
}

// ラクマ：「更新する」ボタンが出現するまで待機
async function waitForFinalButton(maxMs) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const buttons = [...document.querySelectorAll('button, input[type="submit"], a[role="button"]')];
    const btn = buttons.find((b) => {
      const t = ((b.textContent || b.value || '') + '').replace(/\s+/g, '');
      return t === '更新する' || t.includes('更新する');
    });
    if (btn) return btn;
    await sleep(300);
  }
  return null;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
