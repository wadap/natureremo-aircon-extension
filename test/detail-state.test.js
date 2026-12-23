import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDetailState, currentTemp, selectMode, stepCurrentTemp, toSettingsParams
} from '../detail-state.js';

const rangeModes = {
  auto: { temp: ['-2', '-1', '0', '1', '2'] },
  cool: { temp: ['18', '19', '20', '21', '22', '23', '24', '25', '26'] },
  warm: { temp: ['16', '17', '18', '19', '20'] },
  dry: { temp: [''] }
};
const open = (mode, temp) => createDetailState({ mode, temp, tempUnit: 'c', rangeModes });

describe('detail state', () => {
  it('sends the mode and temperature it was opened with', () => {
    assert.deepEqual(toSettingsParams(open('cool', '25')), {
      button: '', operation_mode: 'cool', temperature: '25'
    });
  });

  it('defaults to auto without a temperature when there is no status', () => {
    assert.deepEqual(toSettingsParams(createDetailState(undefined)), {
      button: '', operation_mode: 'auto'
    });
  });

  it('never sends NaN when the API returned an empty temp', () => {
    const params = toSettingsParams(selectMode(open('dry', ''), 'cool'));
    assert.deepEqual(params, { button: '', operation_mode: 'cool' });
  });

  it('omits temperature for a mode that takes none', () => {
    assert.deepEqual(toSettingsParams(selectMode(open('cool', '25'), 'dry')), {
      button: '', operation_mode: 'dry'
    });
  });

  it('clamps to the range of the mode it switches to', () => {
    assert.equal(currentTemp(selectMode(open('cool', '26'), 'warm')), 20);
  });

  it('restores the temperature after visiting a mode that takes none', () => {
    const state = selectMode(selectMode(open('cool', '25'), 'dry'), 'cool');
    assert.equal(currentTemp(state), 25);
  });

  it('keeps the auto offset apart from the absolute temperature', () => {
    const auto = selectMode(open('cool', '25'), 'auto');
    assert.equal(currentTemp(auto), null);
    assert.equal(currentTemp(selectMode(auto, 'cool')), 25);
  });

  it('steps through the valid temperatures and stops at the end', () => {
    const up = stepCurrentTemp(open('cool', '25'), +1);
    assert.equal(currentTemp(up), 26);
    assert.equal(currentTemp(stepCurrentTemp(up, +1)), 26);
  });
});
