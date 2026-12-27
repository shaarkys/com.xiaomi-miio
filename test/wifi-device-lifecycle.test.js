'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

let connect;
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'homey') return { Device: class {} };
  if (request === 'miio') return { device: (...args) => connect(...args) };
  return originalLoad.call(this, request, parent, isMain);
};
const WifiDevice = require('../drivers/wifi_device');
const MaxVacuum = require('../drivers/vacuum_xiaomi_vacuum_max/device');
const Lamp = require('../drivers/yeelink_light_bslamp2_miot/device');
Module._load = originalLoad;

function makeDevice(Type) {
  const device = Object.create(Type.prototype);
  device.homey = { clearInterval() {}, clearTimeout() {}, setTimeout() { throw new Error('unexpected retry'); }, __: () => '' };
  device.getSetting = () => '';
  device.error = () => {};
  return device;
}

test('deletion during connection disposes a late connection without retrying', async () => {
  const device = makeDevice(WifiDevice);
  let resolve;
  let destroyed = 0;
  connect = () => new Promise((done) => { resolve = done; });
  const attempt = device.createDevice();
  await device.onDeleted();
  resolve({ destroy() { destroyed++; } });
  await attempt;
  await device.createDevice();
  assert.equal(destroyed, 1);
  assert.equal(device.miio, null);
});

test('a lamp poll failing after deletion does not schedule a reconnect', async () => {
  const device = makeDevice(Lamp);
  let reject;
  device.miio = { call: () => new Promise((_, fail) => { reject = fail; }), destroy() {} };
  device.deviceProperties = { get_properties: [] };
  const poll = device.retrieveDeviceData();
  await device.onDeleted();
  reject(new Error('timeout'));
  await poll;
  assert.equal(device.isRetrievingDeviceData, false);
});

const model = 'xiaomi.vacuum.c102gl';
const settings = { address: '192.0.2.1', token: 'a'.repeat(32), polling: 60 };
function vacuum(stored = null) {
  const device = makeDevice(MaxVacuum);
  const timers = new Set();
  const messages = [];
  const logs = [];
  const active = (callback, delay) => {
    const timer = { callback, delay };
    timers.add(timer);
    return timer;
  };
  device.homey = {
    __: (key) => key,
    setTimeout: active, setInterval: active,
    clearTimeout: (timer) => timers.delete(timer), clearInterval: (timer) => timers.delete(timer)
  };
  device.util = { getRandomTimeout: () => 1 };
  device.log = device.error = (message) => logs.push(message);
  device.getSetting = (key) => settings[key];
  device.getStoreValue = () => stored;
  device.getName = () => 'Test vacuum';
  device.startCapabilityListeners = () => {};
  device.setUnavailable = async (reason) => messages.push(reason);
  device.getAvailable = () => messages.at(-1) === 'online';
  device.setAvailable = async () => messages.push('online');
  device._applyModelProperties(stored);
  device._roomsDiscovered = true;
  device.hasCapability = () => false;
  device.getCapabilityValue = () => undefined;
  device.vacuumCleanerState = () => {};
  device.updateCapabilityValue = device.vacuumTotals = device.vacuumConsumables = async () => {};
  device._probeVacuum = async () => ({ input: 'valid', handshake: 'passed', authentication: 'no_response' });
  const fire = async (timer) => {
    assert.ok(timers.delete(timer), 'only an active timer can fire');
    await timer.callback();
  };
  return { device, timers, messages, logs, fire };
}

test('MAX unknown model and silent authentication back off without guessed polling or false availability', async () => {
  const { device, timers, messages, fire, logs } = vacuum();
  let calls = 0;
  let opens = 0;
  connect = async () => {
    opens++;
    return { call: async () => { calls++; }, destroy() {} };
  };
  await device.createDevice();
  for (const delay of [60, 120, 240, 480, 600, 600]) {
    await device.retrieveDeviceData();
    assert.equal(messages.at(-1), 'device.noAuthReply');
    assert.equal(timers.size, 1);
    assert.equal(device.recreateTimeout.delay, delay * 1000);
    await device.refreshDeviceConnection();
    assert.equal(timers.size, 1);
    await fire(device.recreateTimeout);
  }
  assert.equal(opens, 7);
  assert.equal(calls, 0);
  assert.ok(!messages.includes('online'));
  assert.ok(logs.some((message) => message.includes('paired model: unknown, live model: unknown')));
  await device.onDeleted();
  assert.equal(timers.size, 0);
});

test('MAX rejects malformed credentials locally and uses submitted settings immediately during backoff', async () => {
  const { device, messages, timers, logs } = vacuum(model);
  const attempts = [];
  const next = { ...settings, token: 'b'.repeat(32), address: '192.0.2.2' };
  connect = async (options) => {
    attempts.push(options);
    throw Object.assign(new Error('Handshake timed out for ' + options.address + ' ' + options.token), { code: 'timeout' });
  };
  let isolatedAttempts = 0;
  device._openIsolatedVacuum = async () => {
    isolatedAttempts++;
    throw Object.assign(new Error('Isolated handshake timed out'), { code: 'timeout' });
  };
  device.getSetting = (key) => key === 'token' ? 'invalid' : settings[key];
  await device.createDevice();
  assert.equal(attempts.length, 0);
  assert.deepEqual(messages, ['device.invalidSettings']);
  const stale = device.recreateTimeout;
  await device.onSettings({ oldSettings: settings, newSettings: next, changedKeys: ['token', 'address'] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(attempts, [{ address: next.address, token: next.token }]);
  assert.equal(isolatedAttempts, 1);
  assert.equal(messages.at(-1), 'device.noHandshake');
  assert.equal(device.recreateTimeout.delay, 60000);
  assert.ok(!timers.has(stale));
  await stale.callback();
  assert.equal(attempts.length, 1);
  assert.ok(!logs.join(' ').includes(next.token) && !logs.join(' ').includes(next.address));
  await device.onUninit();
  assert.equal(timers.size, 0);
});

test('MAX recovery with a stored model tolerates failed info, validates status and resets the delay', async () => {
  const { device, timers, messages, fire } = vacuum(model);
  connect = async () => ({ call() {}, destroy() {} });
  let healthy = false;
  device.callVacuumGetProperties = async () => {
    if (!healthy) throw Object.assign(new Error('Call to device timed out'), { code: 'timeout' });
    return [{ siid: 2, piid: 1, code: 0, value: 4 }];
  };
  await device.createDevice();
  for (const seconds of [60, 120]) {
    for (let i = 0; i < 3; i++) await device.retrieveDeviceData();
    assert.equal(device.recreateTimeout.delay, seconds * 1000);
    await fire(device.recreateTimeout);
    assert.ok(!messages.includes('online'));
  }
  healthy = true;
  await device.retrieveDeviceData();
  assert.equal(messages.at(-1), 'online');
  assert.equal(device.deviceFailures, 0);
  assert.equal(device.recreateTimeout, null);
  healthy = false;
  for (let i = 0; i < 3; i++) await device.retrieveDeviceData();
  assert.equal(device.recreateTimeout.delay, 60000);
  assert.equal(timers.size, 1);
});

test('MAX uses the submitted polling interval before Homey commits the settings', async () => {
  const { device, timers } = vacuum(model);
  connect = async () => ({ call() {}, destroy() {} });
  await device.createDevice();
  const previous = device.pollingInterval;
  assert.equal(previous.delay, 60000);
  await device.onSettings({ oldSettings: settings, newSettings: { ...settings, polling: 120 }, changedKeys: ['polling'] });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(device.getSetting('polling'), 60);
  assert.ok(!timers.has(previous));
  assert.equal(device.pollingInterval.delay, 120000);
  await device.onDeleted();
  assert.equal(timers.size, 0);
});

test('MAX settings replace an in-flight connection once and a late diagnostic cannot undo recovery', async () => {
  const { device, messages, timers } = vacuum();
  const attempts = [];
  let finish;
  let closed = 0;
  connect = async (options) => {
    attempts.push(options);
    if (attempts.length === 1) await new Promise((resolve) => { finish = resolve; });
    return { call() {}, destroy() { closed++; } };
  };
  const initial = device.createDevice();
  const next = { ...settings, token: 'c'.repeat(32) };
  await device.onSettings({ oldSettings: settings, newSettings: next, changedKeys: ['token'] });
  finish();
  await initial;
  assert.equal(attempts.length, 2);
  assert.equal(attempts[1].token, next.token);
  assert.equal(closed, 1);
  let report;
  device._probeVacuum = () => new Promise((resolve) => { report = resolve; });
  const poll = device.retrieveDeviceData();
  await device.onDeleted();
  report({ input: 'valid', handshake: 'passed', authentication: 'no_response' });
  await poll;
  assert.equal(timers.size, 0);
  assert.deepEqual(messages, []);
  assert.equal(closed, 2);
});
