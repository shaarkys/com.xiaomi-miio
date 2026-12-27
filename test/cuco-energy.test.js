'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const Module = require('node:module');

const load = Module._load;
Module._load = function (name, ...args) {
  if (name === 'homey') return { Device: class {} };
  if (name === 'miio') return {};
  return load.call(this, name, ...args);
};
const Plug = require('../drivers/plug_cuco_plug/device');
Module._load = load;
const key = 'cucoIntegratedWattMilliseconds';

function fixture(t, enabled = true, kWh = 0, store = { model: 'cuco.plug.v2eur' }) {
  const d = new Plug();
  const settings = { integratedEnergy: enabled, polling: 60 };
  const state = { meter_power: kWh };
  const writes = [];
  let at = 0;
  let power;
  t.mock.method(performance, 'now', () => at);
  d.miio = new EventEmitter();
  d.miio.call = async () => d.deviceProperties.get_properties.map(property => ({
    ...property, code: 0, value: property.did === 'power' ? true : 0,
    ...(property.did === 'measure_power' ? power : {}),
  }));
  d.bootSequence = d.registerCapabilityListener = () => {};
  d.homey = { clearInterval() {}, clearTimeout() {}, setTimeout() {}, __: () => '' };
  d.getAvailable = () => true;
  d.setUnavailable = async () => {};
  d.getSetting = id => settings[id];
  d.hasCapability = () => true;
  d.getCapabilityValue = id => state[id];
  d.getStoreValue = id => store[id];
  d.setStoreValue = async (id, value) => { store[id] = value; };
  d.setCapabilityValue = async (id, value) => {
    if (id === 'meter_power') writes.push(value);
    state[id] = value;
  };
  d.error = () => {};
  const ready = d.onInit().then(() => d.startCapabilityListeners());
  return {
    d, state, store, writes, settings,
    async toggle(value) {
      await ready;
      const newSettings = { ...settings, integratedEnergy: value };
      await d.onSettings({ oldSettings: settings, newSettings, changedKeys: ['integratedEnergy'] });
      Object.assign(settings, newSettings);
    },
    async poll(ms, value = 60, code = 0) {
      await ready;
      at = ms;
      power = { did: 'measure_power', value, code };
      await d.retrieveDeviceData();
    },
  };
}

test('a shorter polling interval takes effect before Homey commits settings', async t => {
  const f = fixture(t);
  await f.poll(0);
  const active = new Set();
  f.d.homey.setInterval = (callback, ms) => {
    const timer = { callback, ms };
    active.add(timer);
    return timer;
  };
  f.d.homey.clearInterval = timer => active.delete(timer);
  f.d.log = () => {};
  f.d.getName = () => 'plug';
  f.d.util.getRandomTimeout = () => 0;
  await f.d.pollDevice();
  assert.equal(f.d.pollingInterval.ms, 60000);
  const newSettings = { ...f.settings, polling: 15 };
  await f.d.onSettings({ oldSettings: f.settings, newSettings, changedKeys: ['polling'] });
  Object.assign(f.settings, newSettings);
  assert.equal(f.d.pollingInterval.ms, 15000);
  assert.deepEqual([...active].map(timer => timer.ms).sort((a, b) => a - b), [15000, 3600000]);
  // The new sample starts a fresh interval. The old sample must not count.
  for (let i = 0; i <= 240; i++) await f.poll(15000 + i * f.d.pollingInterval.ms, 60);
  assert.equal(f.state.meter_power, 0.06);
  assert.equal(f.store[key], 60 * 3600000);
});

test('paused polls retry a saved total after a failed publish, including after restart', async t => {
  const f = fixture(t);
  await f.poll(0);
  const publish = f.d.setCapabilityValue;
  f.d.setCapabilityValue = async (id, value) => {
    if (id === 'meter_power') throw Error('publish');
    return publish(id, value);
  };
  await f.poll(60000);
  await f.toggle(false);
  assert.equal(f.store[key], 3600000);
  assert.equal(f.state.meter_power, 0);
  const restarted = fixture(t, false, f.state.meter_power, f.store);
  await restarted.poll(120000, 120);
  await restarted.poll(180000, 120);
  assert.deepEqual(restarted.writes, [.001]);
  assert.equal(restarted.state.measure_power, 120);
  assert.equal(restarted.store[key], 3600000);
});

test('native polls and events work by default and on other models', async t => {
  const groups = require('../drivers/plug_cuco_plug/driver.settings.compose.json');
  assert.equal(groups.flatMap(g => g.children).find(s => s.id === 'integratedEnergy').value, false);
  for (const f of [fixture(t, false, 1), fixture(t, true, 1, { model: 'cuco.plug.v3', [key]: 0 })]) {
    await f.poll(0);
    f.d.miio.emit('powerConsumedChanged', 100);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(f.writes, [0, 0.1]);
  }
});

test('opt-in then immediate pause retains the meter even before the first poll', async t => {
  const f = fixture(t, false, 1.25);
  await f.toggle(true);
  await f.toggle(false);
  await f.poll(0);
  f.d.miio.emit('powerConsumedChanged', 0);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.state.meter_power, 1.25);
  assert.equal(f.state.measure_power, 60);
});

test('a failed initial save rejects opt-in', async t => {
  const f = fixture(t, false);
  f.d.setStoreValue = async () => { throw Error('disk'); };
  await assert.rejects(f.toggle(true), /disk/);
});

test('unchanged samples count once and native events cannot replace the estimate', async t => {
  const f = fixture(t);
  for (let i = 0; i <= 60; i++) await f.poll(i * 60000, 4);
  assert.equal(f.state.meter_power, 0.004);
  f.d.miio.emit('powerConsumedChanged', 800);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.writes, [.001, .002, .003, .004]);
});

test('invalid, duplicate, zero and long-gap readings break or limit intervals', async t => {
  const f = fixture(t);
  for (const args of [[0], [60000, 0], [60000, 90], [59000], [120000], [180000, 60, -1],
    [240000], [300000, null], [360000], [480001], [540001, 0]]) await f.poll(...args);
  assert.deepEqual(f.writes, [.001, .002]);
});

test('restart takes the higher baseline and never charges a pause', async t => {
  const f = fixture(t, true, 1.25, { model: 'cuco.plug.v2eur', [key]: 0 });
  await f.poll(0);
  await f.poll(60000);
  await f.toggle(false);
  await f.poll(120000);
  await f.toggle(true);
  await f.poll(180000);
  await f.poll(240000);
  assert.deepEqual(f.writes, [1.251, 1.252]);
});

test('a rejected save drops the interval and a rejected publish retries from storage', async t => {
  const f = fixture(t);
  await f.poll(0);
  const save = f.d.setStoreValue;
  f.d.setStoreValue = async () => { throw Error('disk'); };
  await f.poll(60000);
  assert.equal(f.store[key], 0);
  f.d.setStoreValue = save;
  await f.poll(120000);
  const publish = f.d.setCapabilityValue;
  f.d.setCapabilityValue = async id => { if (id === 'meter_power') throw Error('publish'); };
  await f.poll(180000, 0);
  assert.equal(f.store[key], 3600000);
  assert.deepEqual(f.writes, []);
  f.d.setCapabilityValue = publish;
  await f.poll(240000, 0);
  assert.deepEqual(f.writes, [.001]);
});

test('timeout, overlap and late replies after pause cannot backfill', async t => {
  const f = fixture(t);
  const call = f.d.miio.call;
  await f.poll(0);
  f.d.miio.call = async () => { throw Error('timeout'); };
  await f.poll(60000);
  f.d.miio.call = call;
  await f.poll(120000);
  let release;
  let calls = 0;
  f.d.miio.call = () => new Promise(resolve => { release = resolve; calls++; });
  const pending = f.poll(180000);
  await f.poll(180000);
  assert.equal(calls, 1);
  await f.toggle(false);
  release(await call());
  await pending;
  assert.deepEqual(f.writes, []);
});

test('opt-in waits for an outstanding native write and checks the existing capability', async t => {
  const f = fixture(t, false);
  f.d.hasCapability = () => false;
  await assert.rejects(f.toggle(true), /meter capability/);
  f.d.hasCapability = () => true;
  let release;
  f.d.setCapabilityValue = (id, value) => new Promise(resolve => {
    release = () => { f.state[id] = value; resolve(); };
  });
  f.d.miio.emit('powerConsumedChanged', 1250);
  await new Promise(resolve => setImmediate(resolve));
  const pending = f.toggle(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.store[key], undefined);
  release();
  await pending;
  assert.equal(f.store[key], 1250 * 3600000);
});

test('restart retains fractions and a new connection starts a fresh interval', async t => {
  const first = fixture(t);
  await first.poll(0, 30);
  await first.poll(60000, 30);
  const f = fixture(t, true, 0, first.store);
  await f.poll(120000, 30);
  f.d.miio = { call: f.d.miio.call };
  await f.poll(180000, 30);
  assert.deepEqual(f.writes, []);
  await f.poll(240000, 30);
  assert.deepEqual(f.writes, [.001]);
});

test('use the MIoT address even when every reply echoes the same device ID', async t => {
  const f = fixture(t);
  const call = f.d.miio.call;
  f.d.miio.call = async () => (await call()).reverse().map(item => ({ ...item, did: 'plug' }));
  await f.poll(0);
  await f.poll(60000);
  assert.deepEqual(f.writes, [.001]);
});

test('unsupported plugs reject the setting without claiming the meter', async t => {
  const f = fixture(t, false, 1, { model: 'cuco.plug.v3' });
  await assert.rejects(f.toggle(true), /Smart Plug 2 EU/);
  assert.equal(f.store[key], undefined);
});

test('bad watt replies keep the last valid watts and never bridge a gap', async t => {
  const f = fixture(t);
  await f.poll(0);
  for (const [i, value] of [NaN, Infinity, -1, 5001, '12', null, 0.5].entries()) {
    await f.poll((2 * i + 1) * 60000, value);
    assert.equal(f.state.measure_power, 60);
    await f.poll((2 * i + 2) * 60000);
  }
  assert.deepEqual(f.writes, []);
});

test('a late poll after disconnect cannot update watts or settings', async t => {
  const f = fixture(t);
  await f.poll(0);
  let release;
  f.d.updateCapabilityValue = async (id, value) => {
    if (id === 'onoff') return new Promise(resolve => { release = resolve; });
    f.state[id] = value;
  };
  f.d.updateSettingValue = async () => { f.state.stale = true; };
  const pending = f.poll(60000, 25);
  await new Promise(resolve => setImmediate(resolve));
  await f.d.onUninit();
  release();
  await pending;
  assert.equal(f.state.measure_power, 60);
  assert.equal(f.state.stale, undefined);
  assert.deepEqual(f.writes, []);
});

test('paused ownership survives restart and repeated events without backfill', async t => {
  const f = fixture(t);
  await f.poll(0);
  await f.poll(60000);
  await f.toggle(false);
  const next = fixture(t, false, f.state.meter_power, f.store);
  next.d.miio.emit('powerConsumedChanged', 0);
  await next.poll(120000);
  next.d.miio.emit('powerConsumedChanged', 2000);
  await next.toggle(true);
  await next.poll(180000);
  await next.poll(240000);
  assert.deepEqual(next.writes, [.002]);
});
