import { fetchAppliances, controlAC, setAirconSettings } from './api.js';
import { Storage, STORAGE_KEYS as KEYS } from './storage.js';
import { el, UI, showToast, withLoading } from './dom.js';
import { getModeIcon, renderModeButtons } from './modes.js';
import { formatTemp, isAtMin, isAtMax } from './detail-temp.js';
import {
  createDetailState, currentTemp, validTemps, selectMode, stepCurrentTemp, toSettingsParams
} from './detail-state.js';
import { extractStatuses, statusPatchFromSettings, formatSubtitle } from './status.js';
import { getStatus, loadCachedStatuses, beginRefresh, patchStatuses } from './status-store.js';

// トークン入力画面
function initTokenView() {
  const tokenInput = document.getElementById('token-input');
  const btnConnect = document.getElementById('btn-connect');
  const tokenError = document.getElementById('token-error');

  btnConnect.addEventListener('click', async () => {
    const token = tokenInput.value.trim();

    if (!token) {
      tokenError.textContent = 'トークンを入力してください';
      tokenError.classList.remove('hidden');
      return;
    }

    tokenError.classList.add('hidden');

    try {
      await withLoading(btnConnect, '<span class="loading"></span> 接続中...', async () => {
        const appliances = await fetchAppliances(token);
        const aircons = appliances.filter(a => a.type === 'AC');

        if (aircons.length === 0) {
          throw new Error('エアコンが見つかりませんでした');
        }

        await Storage.set({ [KEYS.TOKEN]: token, [KEYS.ALL_AIRCONS]: aircons });
        await showDeviceSelectView(aircons);
      });
    } catch (error) {
      tokenError.textContent = error.message;
      tokenError.classList.remove('hidden');
    }
  });

  tokenInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      btnConnect.click();
    }
  });
}

// デバイス選択画面
async function showDeviceSelectView(aircons) {
  UI.showOnly('device-select-view');

  const deviceList = document.getElementById('device-list');
  const btnSave = document.getElementById('btn-save-devices');

  deviceList.replaceChildren(...aircons.map(ac => {
    const manuf = ac.model?.manufacturer || '';
    const modelName = ac.model?.name || '';
    return el('label', { class: 'device-item' }, [
      el('input', {
        type: 'checkbox',
        value: ac.id,
        dataset: { name: ac.nickname }
      }),
      el('div', { class: 'device-info' }, [
        el('div', { class: 'device-name', text: ac.nickname }),
        el('div', { class: 'device-detail', text: `${manuf} ${modelName}`.trim() })
      ])
    ]);
  }));

  // 前回の選択状態を復元
  const { [KEYS.SELECTED_AIRCONS]: selectedAircons } = await Storage.get([KEYS.SELECTED_AIRCONS]);
  if (selectedAircons && selectedAircons.length > 0) {
    const selectedIds = new Set(selectedAircons.map(a => a.id));
    deviceList.querySelectorAll('input[type="checkbox"]').forEach(input => {
      input.checked = selectedIds.has(input.value);
    });
  }

  // チェックボックス変更時（多重登録を避けるため onchange で上書き）
  deviceList.onchange = () => {
    const checked = deviceList.querySelectorAll('input:checked');
    btnSave.disabled = checked.length === 0;
  };
  deviceList.onchange();

  btnSave.onclick = async () => {
    const checked = deviceList.querySelectorAll('input:checked');
    const selected = Array.from(checked).map(input => ({
      id: input.value,
      name: input.dataset.name
    }));
    await Storage.set({ [KEYS.SELECTED_AIRCONS]: selected });
    showMainView();
  };

  document.getElementById('btn-back-to-token').onclick = () => {
    UI.showOnly('token-view');
  };
}

// タイトル横の更新インジケータの ON/OFF
function setRefreshing(on) {
  const title = document.getElementById('main-title');
  if (!title) return;
  const existing = title.querySelector('.title-spinner');
  if (on && !existing) {
    title.appendChild(el('span', { class: 'title-spinner', 'aria-hidden': 'true' }));
  } else if (!on && existing) {
    existing.remove();
  }
}

// メイン操作画面: キャッシュ即表示 → 裏で API 更新（stale-while-revalidate）
async function showMainView() {
  const {
    [KEYS.TOKEN]: token,
    [KEYS.SELECTED_AIRCONS]: selectedAircons
  } = await Storage.get([KEYS.TOKEN, KEYS.SELECTED_AIRCONS]);

  if (!token || !selectedAircons || selectedAircons.length === 0) {
    UI.showOnly('token-view');
    return;
  }

  // 全 OFF / 設定 ボタンのハンドラは fetch 結果に依存しないので即バインド。
  document.getElementById('btn-all-off').onclick = () => allOff(token, selectedAircons);
  document.getElementById('btn-settings').onclick = async () => {
    const { [KEYS.ALL_AIRCONS]: allAircons } = await Storage.get([KEYS.ALL_AIRCONS]);
    if (allAircons) {
      await showDeviceSelectView(allAircons);
    } else {
      UI.showOnly('token-view');
    }
  };

  // キャッシュがあれば API 待ちなしで即描画。無ければ初回としてローディング表示のまま待つ。
  const hasCache = await loadCachedStatuses();
  if (hasCache) {
    UI.showOnly('main-view');
    renderAirconList(selectedAircons, token);
    setRefreshing(true);
  }

  // バックグラウンド更新
  const finishRefresh = beginRefresh();
  try {
    const appliances = await fetchAppliances(token);
    const isLatest = await finishRefresh(extractStatuses(appliances, selectedAircons));
    if (!isLatest) return;
    // キャッシュ表示中は、更新を待つ間に詳細や設定へ移っていることがあるので画面を切り替えない
    if (!hasCache) UI.showOnly('main-view');
    renderAirconList(selectedAircons, token);
  } catch (error) {
    console.error('Status fetch failed:', error);
    if (hasCache) {
      // キャッシュ表示は維持したまま、更新失敗だけ控えめに知らせる
      showToast('最新の状態を取得できませんでした', 'error');
    } else {
      // 初回でキャッシュ無し: 空でも操作可能な画面を見せる
      UI.showOnly('main-view');
      renderAirconList(selectedAircons, token);
    }
  } finally {
    setRefreshing(false);
  }
}

function renderAirconList(aircons, token) {
  const acList = document.getElementById('ac-list');

  acList.replaceChildren(...aircons.map(ac => {
    return el('div', {
      class: 'room-card',
      role: 'button',
      tabindex: '0',
      'aria-label': `${ac.name}の詳細設定`,
      dataset: { id: ac.id }
    }, [
      el('div', { class: 'room-header' }, [
        el('span', { class: 'room-name', id: `name-${ac.id}` }),
        el('div', { class: 'room-meta' }, [
          el('span', { class: 'status', id: `status-${ac.id}` }),
          el('span', { class: 'drilldown-hint', 'aria-hidden': 'true', text: '詳細' }),
          el('span', { class: 'drilldown-arrow', 'aria-hidden': 'true', text: '›' })
        ])
      ]),
      el('div', { class: 'room-subtitle', id: `subtitle-${ac.id}` }),
      el('div', { class: 'button-group' }, [
        el('button', {
          class: 'btn btn-on',
          dataset: { id: ac.id, action: 'on' },
          text: 'ON'
        }),
        el('button', {
          class: 'btn btn-off',
          dataset: { id: ac.id, action: 'off' },
          text: 'OFF'
        })
      ])
    ]);
  }));
  aircons.forEach(paintCard);

  // ON/OFF ボタン
  acList.querySelectorAll('.btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      const action = btn.dataset.action;
      const ac = aircons.find(a => a.id === id);
      const card = btn.closest('.room-card');
      const buttons = card.querySelectorAll('.btn');

      try {
        const settings = await withLoading(buttons, '<span class="loading"></span>', () => controlAC(token, id, action));
        await patchStatuses({ [id]: statusPatchFromSettings(settings, action === 'on') });
        paintCard(ac);
        showToast(`${ac.name}を${action === 'on' ? 'ON' : 'OFF'}にしました`);
      } catch (error) {
        const detail = error?.message ? ` (${error.message})` : '';
        showToast(`エラー: ${ac.name}の操作に失敗${detail}`, 'error');
      }
    });
  });

  // カードクリックで詳細へ（ドリルダウン）
  acList.querySelectorAll('.room-card').forEach(card => {
    const open = () => {
      const id = card.dataset.id;
      const ac = aircons.find(a => a.id === id);
      if (!ac) return;
      showDetailView({ ac, status: getStatus(id), token });
    };

    card.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('button')) return;
      open();
    });

    card.addEventListener('keypress', (e) => {
      if (e.target.closest('button')) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  });
}

// 状態に応じて変わる部分（ON/OFF 表示・モードアイコン・サブタイトル）を描く。
function paintCard(ac) {
  const pill = document.getElementById(`status-${ac.id}`);
  // 応答を待つ間に設定で選択から外されると、カードはもう無い。
  if (!pill) return;

  const status = getStatus(ac.id);
  const isOn = status?.isOn ?? false;
  pill.textContent = isOn ? 'ON' : 'OFF';
  pill.className = `status ${isOn ? 'on' : 'off'}`;
  document.getElementById(`name-${ac.id}`).textContent = `${getModeIcon(status?.mode)} ${ac.name}`;
  document.getElementById(`subtitle-${ac.id}`).textContent = formatSubtitle(status);
}

async function allOff(token, aircons) {
  const btn = document.getElementById('btn-all-off');

  await withLoading(btn, '<span class="loading"></span> 処理中...', async () => {
    // 応答が届いた機器から反映する。全台を待ってからまとめて反映すると、
    // 待つ間に個別で ON にした機器を OFF で上書きしてしまう。
    const results = await Promise.allSettled(aircons.map(async (ac) => {
      const settings = await controlAC(token, ac.id, 'off');
      await patchStatuses({ [ac.id]: statusPatchFromSettings(settings, false) });
      paintCard(ac);
    }));

    results.forEach((result, i) => {
      if (result.status === 'rejected') {
        console.error(`Failed to turn off ${aircons[i].name}:`, result.reason);
      }
    });
    const successCount = results.filter(r => r.status === 'fulfilled').length;

    if (successCount === aircons.length) {
      showToast('すべてOFFにしました');
    } else {
      showToast(`${successCount}/${aircons.length}台をOFFにしました`, 'error');
    }
  });
}

// 詳細設定画面
function showDetailView({ ac, status, token }) {
  UI.showOnly('detail-view');

  const title = document.getElementById('detail-title');
  const modeButtons = document.getElementById('detail-mode-buttons');
  renderModeButtons(modeButtons);
  const tempValueEl = document.getElementById('temp-value');
  const tempUnitEl = document.getElementById('temp-unit');
  const btnTempDown = document.getElementById('temp-down');
  const btnTempUp = document.getElementById('temp-up');
  const errorBox = document.getElementById('detail-error');
  const btnApply = document.getElementById('btn-apply-detail');
  const btnBack = document.getElementById('btn-back-to-main');
  const tempStepperGroup = document.getElementById('detail-temp-stepper').closest('.input-group');

  let state = createDetailState(status);

  title.textContent = `${getModeIcon(status?.mode)} ${ac.name}`;
  errorBox.classList.add('hidden');

  function render() {
    modeButtons.querySelectorAll('.mode-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === state.mode);
    });

    const temp = currentTemp(state);
    const temps = validTemps(state);
    const { value, unit } = formatTemp(temp, state.mode, state.tempUnit);
    tempValueEl.textContent = value;
    tempUnitEl.textContent = unit;
    // 温度設定を受け付けないモード（dry/blow など）ではステッパーを隠す
    tempStepperGroup.classList.toggle('hidden', temps.length === 0);
    if (temps.length > 0) {
      btnTempDown.disabled = isAtMin(temp, temps);
      btnTempUp.disabled = isAtMax(temp, temps);
    }
  }

  function update(next) {
    state = next;
    render();
  }

  render();

  modeButtons.querySelectorAll('.mode-btn').forEach(btn => {
    btn.onclick = () => update(selectMode(state, btn.dataset.mode));
  });
  btnTempDown.onclick = () => update(stepCurrentTemp(state, -1));
  btnTempUp.onclick = () => update(stepCurrentTemp(state, +1));

  btnBack.onclick = () => showMainView();

  btnApply.onclick = async () => {
    errorBox.classList.add('hidden');
    try {
      await withLoading(btnApply, '<span class="loading"></span> 適用中...', async () => {
        await setAirconSettings(token, ac.id, toSettingsParams(state));
      });
      showToast(`${ac.name}の設定を更新しました`);
      await showMainView();
    } catch (error) {
      const detail = error?.message ? ` (${error.message})` : '';
      errorBox.textContent = `更新に失敗しました${detail}`;
      errorBox.classList.remove('hidden');
    }
  };
}

// 初期化
document.addEventListener('DOMContentLoaded', async () => {
  initTokenView();

  const {
    [KEYS.TOKEN]: token,
    [KEYS.SELECTED_AIRCONS]: selectedAircons
  } = await Storage.get([KEYS.TOKEN, KEYS.SELECTED_AIRCONS]);

  if (token && selectedAircons && selectedAircons.length > 0) {
    showMainView();
  } else if (token) {
    try {
      const appliances = await fetchAppliances(token);
      const aircons = appliances.filter(a => a.type === 'AC');
      await Storage.set({ [KEYS.ALL_AIRCONS]: aircons });
      await showDeviceSelectView(aircons);
    } catch {
      UI.showOnly('token-view');
    }
  } else {
    UI.showOnly('token-view');
  }
});
