// 詳細画面で編集中の設定（純関数）。
// state = { mode, tempUnit, rangeModes, temps: { auto, absolute } }
//   自動モードの温度は相対値、その他は絶対値なので、別々に持つ。null は「温度なし」。
import { getValidTemps, clampToValid, stepTemp, parseTemp } from './detail-temp.js';

const tempKey = (mode) => (mode === 'auto' ? 'auto' : 'absolute');

const withTemp = (state, temp) => ({
  ...state,
  temps: { ...state.temps, [tempKey(state.mode)]: temp }
});

export function createDetailState(status) {
  return {
    mode: status?.mode || 'auto',
    tempUnit: status?.tempUnit || 'c',
    rangeModes: status?.rangeModes,
    temps: { auto: null, absolute: null, [tempKey(status?.mode)]: parseTemp(status?.temp) }
  };
}

export function currentTemp(state) {
  return state.temps[tempKey(state.mode)];
}

export function validTemps(state) {
  return getValidTemps(state.rangeModes, state.mode, state.tempUnit);
}

// 切替先が温度を受け付けるなら有効値に丸める。
// 受け付けないモード（dry/blow）では温度を触らず、戻ったときに復元できるようにする。
export function selectMode(state, mode) {
  const next = { ...state, mode };
  const temps = validTemps(next);
  return temps.length > 0 ? withTemp(next, clampToValid(currentTemp(next), temps)) : next;
}

export function stepCurrentTemp(state, direction) {
  return withTemp(state, stepTemp(currentTemp(state), direction, validTemps(state)));
}

// aircon_settings へ送るパラメータ。temperature は温度を受け付けるモードでだけ送る。
export function toSettingsParams(state) {
  const params = { button: '', operation_mode: state.mode };
  const temp = currentTemp(state);
  if (validTemps(state).length > 0 && temp !== null) {
    params.temperature = String(temp);
  }
  return params;
}
