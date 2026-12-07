'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { hasValidRoborockStatus } = require('../lib/isolated-roborock');

let openRecoveryConnection;
class PerCommandRoborock extends EventEmitter {}
const originalModuleLoad = Module._load;
Module._load = function loadWithHomeyStub(request, parent, isMain) {
  if (request === 'homey') return { Device: class Device {}, App: class App {} };
  if (request === './lib/MiHub') return class MiHub {};
  if (request === '../../lib/isolated-roborock') {
    return {
      hasValidRoborockStatus,
      openRoborockConnection: (options) => openRecoveryConnection(options),
      openPerCommandRoborockConnection: (options) => openRecoveryConnection(options),
      PerCommandRoborock
    };
  }
  return originalModuleLoad.call(this, request, parent, isMain);
};
const WifiDevice = require('../drivers/wifi_device.js');
const VacuumDevice = require('../drivers/vacuum_mi_rockrobo_vacuum_advanced/device.js');
const App = require('../app.js');
Module._load = originalModuleLoad;
const DeviceInfo = require('miio/lib/device_info');
const MiioVacuum = require('miio/lib/devices/vacuum');

function createTimers() {
  const timeouts = [];
  const intervals = [];
  const homey = {
    __: (key) => key,
    setTimeout: (callback, delay) => {
      const timer = { callback, delay, active: true };
      timeouts.push(timer);
      return timer;
    },
    clearTimeout: (timer) => { if (timer) timer.active = false; },
    setInterval: (callback, delay) => {
      const timer = { callback, delay, active: true };
      intervals.push(timer);
      return timer;
    },
    clearInterval: (timer) => { if (timer) timer.active = false; }
  };
  const fire = (timer) => {
    if (!timer.active) return;
    timer.active = false;
    timer.callback();
  };
  return { fire, homey, intervals, timeouts };
}

function createVacuum(miio) {
  const timers = createTimers();
  const errors = [];
  const unavailable = [];
  const capabilities = [];
  let available = true;
  const device = Object.create(VacuumDevice.prototype);
  device.homey = timers.homey;
  device.miio = miio;
  device.pollingInterval = { active: true };
  device.deviceProperties = { fanspeeds: { 101: 1 } };
  device.getAvailable = () => available;
  device.setAvailable = async () => { available = true; };
  device.setUnavailable = async (reason) => { available = false; unavailable.push(reason); };
  device.updateCapabilityValue = async (id, value) => { capabilities.push({ id, value }); };
  device.vacuumCleanerState = () => {};
  device.vacuumConsumables = () => {};
  device.vacuumTotals = () => {};
  device.log = () => {};
  device.error = (error) => { errors.push(error); };
  device.createDevice = () => { device.createCalls = (device.createCalls || 0) + 1; };
  return { capabilities, device, errors, unavailable, ...timers };
}

test('repeated S5 status timeouts schedule only one reconnect and never call a null connection', async () => {
  const calls = [];
  const fixture = createVacuum({
    call: async (method, params, options) => {
      calls.push({ method, params, options });
      throw new Error('Call to device timed out');
    }
  });

  await fixture.device.retrieveDeviceData();
  await fixture.device.retrieveDeviceData();
  fixture.device.miio = null;
  await fixture.device.retrieveDeviceData();

  assert.deepEqual(calls, [
    { method: 'get_status', params: [], options: { retries: 2 } },
    { method: 'get_status', params: [], options: { retries: 2 } }
  ]);
  assert.equal(fixture.timeouts.length, 1);
  assert.equal(fixture.timeouts[0].delay, 60000);
  assert.equal(fixture.unavailable.length, 1);
  assert.equal(fixture.errors.length, 2);
  assert.equal(fixture.device.pollingInterval, null);

  fixture.fire(fixture.timeouts[0]);
  assert.equal(fixture.device.createCalls, 1);
  assert.equal(fixture.device.recreateTimeout, null);
});

test('Advanced Roborock retries a timed-out status read without requiring model metadata', async () => {
  const info = new DeviceInfo(null, 1, '127.0.0.1', 54321);
  const requests = [];
  const timeout = Object.assign(new Error('Call to device timed out'), { code: 'timeout' });
  info.handshake = async () => {};
  info._sendAndWaitForResponse = async () => {
    const request = JSON.parse(info.packet.data);
    requests.push(request);
    if (request.method === 'get_status') {
      if (request.id === 1) throw timeout;
      return [{ fan_power: 101, battery: 80, state: 8 }];
    }
    if (request.method !== 'get_room_mapping') return [];
  };
  const fixture = createVacuum(info);
  fixture.device.getCapabilityValue = () => 80;

  await fixture.device.retrieveDeviceData();

  assert.deepEqual(requests.map(({ method, id }) => [method, id]), [
    ['get_status', 1], ['get_status', 101], ['get_consumable', 102],
    ['get_clean_summary', 103], ['get_room_mapping', 104]
  ]);
  assert.deepEqual(fixture.unavailable, []);
  assert.deepEqual(fixture.errors, []);
  assert.equal(fixture.timeouts.length, 0);
});

test('the driver does not force a handshake before each scheduled status poll', async () => {
  for (const model of ['roborock.vacuum.a65', 'roborock.vacuum.a62']) {
    const requests = [];
    const hello = Buffer.alloc(32, 0xff);
    hello.writeUInt32BE(0x21310020, 0);
    hello.writeUInt32BE(1, 8);
    hello.writeUInt32BE(100, 12);
    const socket = {
      send(packet, offset, length, port, address, done) {
        if (packet.length === 32) {
          requests.push('hello');
          queueMicrotask(() => info.onMessage(hello));
        } else {
          const { method, id } = JSON.parse(info.packet.data);
          const reply = method === 'get_status' ? [{ state: 15, battery: 90 }] : undefined;
          if (method === 'get_status') requests.push(id);
          queueMicrotask(() => info.promises.get(id).resolve(reply));
        }
        done();
      }
    };
    const info = new DeviceInfo({ socket }, 1, '127.0.0.1', 54321);
    info.packet.token = Buffer.alloc(16, 1);
    info.onMessage(hello);
    const connection = { miioModel: model, handle: { api: info }, call: info.call.bind(info) };
    const { device, errors } = createVacuum(connection);
    await device.retrieveDeviceData();
    await device.retrieveDeviceData();
    assert.deepEqual(requests, model.endsWith('.a65') ? [1, 3] : [1, 5]);
    assert.equal(device.miio, connection);
    assert.deepEqual(errors, []);
  }
});

function createTimedOutRoborock() {
  const original = {
    miioModel: 'roborock.vacuum.a65',
    handle: { api: { packet: {}, handshake: async () => {} } },
    async call() { throw Object.assign(new Error('Call to device timed out'), { code: 'timeout' }); },
    async destroy() { this.closed = true; }
  };
  const fixture = createVacuum(original);
  fixture.device.getSetting = (key) => ({ address: '127.0.0.1', token: '0'.repeat(32) })[key];
  return { original, ...fixture };
}

test('a recovered Roborock uses the validated connection for later polls and cleaning', async () => {
  const { original, device, errors, unavailable, timeouts } = createTimedOutRoborock();
  const calls = [];
  const candidate = Object.assign(new EventEmitter(), {
    miioModel: original.miioModel,
    handle: { api: { packet: {}, handshake: async () => {} } },
    async call(method, params, options) {
      calls.push(method);
      if (method === 'get_status') {
        assert.equal(options.retries, calls.length === 1 ? 1 : 2);
        return [{ state: 3, battery: 80, fan_power: 101 }];
      }
      if (method === 'app_start') {
        assert.equal(options.retries, 1);
        return ['ok'];
      }
      if (method !== 'get_room_mapping') return [];
    }
  });
  let opened = 0;
  openRecoveryConnection = async (options) => {
    assert.equal(options.model, 'roborock.vacuum.a65');
    assert.equal(++opened, 1);
    return candidate;
  };
  device.setCapabilityValue = async () => {};
  await device.retrieveDeviceData();
  await device.onCapabilityOnoffVacuumcleaner(true);
  await device.retrieveDeviceData();
  assert.equal(device.miio, candidate);
  assert.equal(candidate.listenerCount('batteryLevelChanged'), 1);
  assert.equal(original.closed, true);
  assert.deepEqual(calls, ['get_status', 'get_consumable', 'app_start', 'get_status', 'get_clean_summary']);
  assert.deepEqual([errors.length, unavailable.length, timeouts.length], [0, 0, 0]);
});

test('an exhausted S7 Max Ultra poll backs off and retains the per-command session', async () => {
  const { original, device, errors, timeouts, fire } = createTimedOutRoborock();
  device.miio = Object.assign(new PerCommandRoborock(), original);
  const session = device.miio;
  let pollingRestarts = 0;
  device.pollDevice = () => { pollingRestarts++; };
  openRecoveryConnection = async () => assert.fail('must keep the current miIO session');

  await device.retrieveDeviceData();
  assert.match(errors[0].message, /Call to device timed out/);
  assert.deepEqual(timeouts.map((timer) => timer.delay), [60000]);
  fire(timeouts[0]);
  assert.equal(pollingRestarts, 1);
  assert.equal(device.createCalls, undefined);
  assert.equal(device.miio, session);
});

test('S7 Max Ultra setup and Flow recovery validate and reuse the per-command client', async (t) => {
  const { device } = createVacuum(null);
  delete device.createDevice;
  device.getStoreValue = () => 'roborock.vacuum.a65';
  device.getSetting = () => '';
  device.startCapabilityListeners = () => {};
  device.pollDevice = () => {};
  await device.setUnavailable('starting');
  const requests = [];
  const connection = Object.assign(new PerCommandRoborock(), {
    miioModel: 'roborock.vacuum.a65',
    async call(method) {
      requests.push(method);
      if (method === 'get_status') return [{ state: 15, battery: 90 }];
      return ['ok'];
    },
    async destroy() { this.closed = true; }
  });
  let opened = 0;
  openRecoveryConnection = async ({ model }) => {
    assert.equal(model, 'roborock.vacuum.a65');
    assert.equal(++opened, 1);
    return connection;
  };
  const stock = t.mock.method(require('miio'), 'device', async () => assert.fail('must use per-command'));
  await device.createDevice();
  assert.equal(device.miio, connection);
  assert.equal(device.getAvailable(), true);
  assert.equal(stock.mock.callCount(), 0);
  assert.deepEqual(requests, ['get_status']);

  await device.setUnavailable('timeout');
  await device.runRoborockCleaning('app_start', []);
  assert.equal(device.getAvailable(), true);
  assert.equal(device.miio, connection);
  assert.equal(connection.closed, undefined);
  assert.deepEqual(requests, ['get_status', 'get_status', 'app_start']);
});

test('ordinary Roborock reconnect retires a library poll even when its request has not finished', async (t) => {
  const timers = [];
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    const timer = { callback, delay, cancelled: false };
    timers.push(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearTimeout', (timer) => { if (timer) timer.cancelled = true; });
  let released = false;
  let holdReads = false;
  const pending = [];
  const afterRelease = [];
  const api = {
    model: 'roborock.vacuum.a65',
    parent: { _socket: {} },
    async call(method) {
      if (released) afterRelease.push(method);
      if (holdReads) await new Promise(resolve => pending.push(resolve));
      return method === 'get_status' ? [{ state: 8, battery: 90 }] : [{}];
    }
  };
  const previous = new MiioVacuum({ api, ref: { release() { released = true; } } });
  await previous.init();
  const firstTimer = timers.at(-1);
  holdReads = true;
  const inFlight = firstTimer.callback();
  assert.equal(pending.length, 2);

  const replacement = Object.assign(new EventEmitter(), { miioModel: api.model, handle: { api } });
  t.mock.method(require('miio'), 'device', async () => replacement);
  const { device } = createVacuum(previous);
  delete device.createDevice;
  const logs = [];
  device.log = line => logs.push(line);
  device.getSetting = () => '';
  device.pollDevice = () => {};
  device._lastSharedConnection = { api, socket: api.parent._socket };
  await device.createDevice();
  assert.equal(device.miio, replacement);
  assert.equal(firstTimer.cancelled, true);
  assert.equal(released, true);
  assert.match(logs.at(-1), /reused DeviceInfo, socket=reused/);

  holdReads = false;
  pending.forEach(resolve => resolve());
  await inFlight;
  const lateTimer = timers.at(-1);
  assert.notEqual(lateTimer, firstTimer);
  await lateTimer.callback();
  assert.deepEqual(afterRelease, []);
  assert.equal(timers.at(-1), lateTimer);
});

test('only a shared S7 Max Ultra client stops the library poll after initialization', async (t) => {
  const timers = [];
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    const timer = { callback, delay, cancelled: false };
    timers.push(timer);
    return timer;
  });
  t.mock.method(globalThis, 'clearTimeout', (timer) => { if (timer) timer.cancelled = true; });
  const connect = t.mock.method(require('miio'), 'device', async () => {});

  for (const model of ['roborock.vacuum.a65', 'roborock.vacuum.s5']) {
    const requests = [];
    const shared = new MiioVacuum({
      api: {
        model,
        async call(method) {
          requests.push(method);
          return method === 'get_status' ? [{ state: 8, battery: 90 }] : [{}];
        }
      },
      ref: { release() {} }
    });
    let originalTimer;
    connect.mock.mockImplementation(async () => {
      await shared.init();
      originalTimer = timers.at(-1);
      return shared;
    });

    const { device } = createVacuum(null);
    delete device.createDevice;
    device.getSetting = () => '';
    device.pollDevice = () => {};
    device.startCapabilityListeners = () => {};
    await device.createDevice();

    const s7 = model.endsWith('.a65');
    assert.equal(originalTimer.cancelled, s7);
    assert.equal(device.miio, shared);
    assert.deepEqual(requests, ['get_status', 'get_consumable']);
    const nextTimer = timers.at(-1);
    await nextTimer.callback();
    assert.equal(requests.length, s7 ? 2 : 4);
    assert.equal(timers.at(-1) === nextTimer, s7);
    await device.destroyMiioConnection(shared);
    assert.equal(timers.at(-1).cancelled, true);
  }
});

test('S7 Max Ultra rotates optional reads without letting a timeout invalidate status', async (t) => {
  const start = Date.now();
  let now = start;
  t.mock.method(Date, 'now', () => now);
  const requests = [];
  const { device, errors, timeouts, unavailable } = createVacuum({
    miioModel: 'roborock.vacuum.a65',
    handle: { api: { packet: {}, handshake: async () => {} } },
    async call(method) {
      requests.push(method);
      if (method === 'get_status') return [{ state: 15, battery: 90 }];
      if (method === 'get_room_mapping') return [[16, 17]];
      if (method === 'get_clean_summary') return [3600, 1000000, 1];
      throw Object.assign(new Error('Call to device timed out'), { code: 'timeout' });
    }
  });
  const changes = [];
  const segments = [];
  device.getSetting = () => undefined;
  device.setSettings = async (values) => { changes.push(values); };
  device.homey.flow = {
    getDeviceTriggerCard: () => ({
      trigger: async (_device, tokens) => { segments.push(tokens); }
    })
  };

  for (const seconds of [0, 30, 60, 90, 299, 300, 330]) {
    now = start + seconds * 1000;
    await device.retrieveDeviceData();
  }
  assert.deepEqual(requests, [
    'get_status', 'get_consumable',
    'get_status', 'get_clean_summary',
    'get_status', 'get_room_mapping',
    'get_status',
    'get_status',
    'get_status', 'get_consumable',
    'get_status', 'get_clean_summary'
  ]);
  assert.equal(device.getAvailable(), true);
  assert.equal(device._statusFailed, false);
  assert.equal(device.pollingInterval.active, true);
  assert.deepEqual(unavailable, []);
  assert.deepEqual(timeouts, []);
  assert.deepEqual(errors, Array(2).fill('Roborock supplemental read get_consumable failed: Call to device timed out'));
  assert.deepEqual(changes, [{ rooms: '16,17' }]);
  assert.deepEqual(segments, [{ segments: '16,17' }]);
});

test('a delivered cleaning action restores polling after an outage and sends the command once', async () => {
  const { device, original, timeouts } = createTimedOutRoborock();
  const logs = [];
  device.log = (message) => logs.push(message);
  openRecoveryConnection = async () => { throw new Error('handshake timeout'); };
  await device.retrieveDeviceData();
  assert.equal(device.getAvailable(), false);
  const retry = timeouts[0];
  let restarted = 0;
  device.pollDevice = async () => { device.pollingInterval = {}; restarted++; };
  device.setCapabilityValue = async () => {};
  const calls = [];
  openRecoveryConnection = async () => Object.assign(new EventEmitter(), {
    miioModel: original.miioModel,
    async call(method, params, options) {
      calls.push([method, options.retries]);
      return method === 'get_status' ? [{ state: 8, battery: 90 }] : ['ok'];
    }
  });
  await device.onCapabilityVacuumcleanerState('cleaning');
  assert.deepEqual(calls, [['get_status', 1], ['app_start', 1]]);
  assert.ok(logs.some(line => line.includes('app_start, available=false')));
  assert.equal(retry.active, false);
  assert.equal(restarted, 1);
  assert.equal(device.getAvailable(), true);
});

test('poll and Flow share a pending handshake; a lost command acknowledgement is propagated without replay', async () => {
  const { device, original } = createTimedOutRoborock();
  let opens = 0;
  let release;
  const opening = new Promise(resolve => { release = resolve; });
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  openRecoveryConnection = () => { opens++; entered(); return opening; };
  const poll = device.retrieveDeviceData();
  await started;
  const start = device.onCapabilityOnoffVacuumcleaner(true);
  const writes = [];
  release(Object.assign(new EventEmitter(), {
    miioModel: original.miioModel,
    async call(method, params, options) {
      if (method === 'get_status') return [{ state: 8, battery: 90, fan_power: 101 }];
      if (method === 'app_start') {
        writes.push(options.retries);
        throw Object.assign(new Error('ack timeout'), { code: 'timeout' });
      }
      if (method !== 'get_room_mapping') return [];
    }
  }));
  await assert.rejects(start, /ack timeout/);
  await poll;
  assert.equal(opens, 1);
  assert.deepEqual(writes, [1]);
});

test('failed handshake during a cleaning action preserves the reconnect timer and sends no command', async () => {
  const { device, timeouts } = createTimedOutRoborock();
  openRecoveryConnection = async () => { throw new Error('hello timed out'); };
  await device.retrieveDeviceData();
  await assert.rejects(device.onCapabilityOnoffVacuumcleaner(true), /handshake failed: hello timed out/);
  assert.equal(timeouts.length, 1);
  assert.equal(timeouts[0].active, true);
  assert.equal(device.getAvailable(), false);
});

test('shared Wi-Fi backoff firing during Flow recovery accepts the validated client', async (t) => {
  const { device, original, timeouts, fire } = createTimedOutRoborock();
  delete device.createDevice;
  device.getStoreValue = () => original.miioModel;
  device.pollDevice = async () => { device.pollingInterval = {}; };
  const sharedSetup = t.mock.method(device, 'openMiioConnection', async () => { throw new Error('offline'); });
  await device.createDevice();
  assert.equal(timeouts[0].delay, 10000);

  let finishStatus;
  let entered;
  const reading = new Promise(resolve => { entered = resolve; });
  const calls = [];
  const candidate = Object.assign(new EventEmitter(), {
    miioModel: original.miioModel,
    async call(method) {
      calls.push(method);
      if (method === 'get_status') {
        entered();
        return new Promise(resolve => { finishStatus = resolve; });
      }
      return ['ok'];
    }
  });
  openRecoveryConnection = async () => candidate;
  device.setCapabilityValue = async () => {};
  const start = device.onCapabilityOnoffVacuumcleaner(true);
  await reading;
  fire(timeouts[0]);
  finishStatus([{ state: 8, battery: 90 }]);
  await start;
  assert.equal(sharedSetup.mock.callCount(), 1);
  assert.equal(device.miio, candidate);
  assert.deepEqual(calls, ['get_status', 'app_start']);
});

test('registered cleaning cards keep arguments, return values and other driver routes', async () => {
  const cards = new Map();
  const card = id => ({ registerRunListener: listener => cards.set(id, listener) });
  const app = new App();
  app.homey = { settings: { on() {} }, flow: { getActionCard: card, getConditionCard: card, getDeviceTriggerCard: card } };
  app.log = () => {};
  await app.onInit();
  const calls = [];
  const { device } = createVacuum({
    miioModel: 'roborock.vacuum.a65',
    async call(method, params, options) {
      calls.push([method, params, options.retries]);
      return ['ok'];
    }
  });
  device.getStoreValue = () => device.miio.miioModel;
  assert.equal(await cards.get('cleanZoneVacuum')({ device, zones: '[1,2,3,4,1]' }), undefined);
  assert.equal(await cards.get('vacuumRoomCleaning')({ device, rooms: '16,17' }), undefined);
  assert.deepEqual(await cards.get('vacuumRoomCleaningRepeats')({ device, rooms: '16,17', repeats: 2 }), ['ok']);
  assert.deepEqual(calls, [
    ['app_zoned_clean', [[1, 2, 3, 4, 1]], 1], ['app_segment_clean', [16, 17], 1],
    ['app_segment_clean', [{ segments: [16, 17], repeat: 2 }], 1]
  ]);
  const legacy = { getStoreValue: () => 'other', miio: { cleanZones: zones => zones, cleanRooms: rooms => rooms, call: (...args) => args } };
  assert.deepEqual(await cards.get('cleanZoneVacuum')({ device: legacy, zones: '[1,2]' }), [[1, 2]]);
  assert.deepEqual(await cards.get('vacuumRoomCleaning')({ device: legacy, rooms: '16,17' }), [16, 17]);
  assert.deepEqual(await cards.get('vacuumRoomCleaningRepeats')({ device: legacy, rooms: '16', repeats: 2 }),
    ['app_segment_clean', [{ segments: [16], repeat: 2 }], { retries: 1 }]);
});

test('hourly refresh preserves a delivered Flow while its isolated status read is pending', async () => {
  const { device, original, fire } = createTimedOutRoborock();
  delete device.createDevice;
  device.getName = () => 'Test vacuum';
  device.util = { getRandomTimeout: () => 0 };
  device.setCapabilityValue = async () => {};
  openRecoveryConnection = async () => { throw new Error('handshake timeout'); };
  await device.retrieveDeviceData();
  await device.refreshDevice();
  let entered;
  let finishStatus;
  const reading = new Promise(resolve => { entered = resolve; });
  const calls = [];
  openRecoveryConnection = async () => Object.assign(new EventEmitter(), {
    miioModel: original.miioModel,
    async call(method) {
      calls.push(method);
      if (method === 'get_status') {
        entered();
        return new Promise(resolve => { finishStatus = resolve; });
      }
      return ['ok'];
    }
  });
  const start = device.onCapabilityOnoffVacuumcleaner(true);
  await reading;
  fire(device.refreshInterval);
  assert.equal(device.miio, original);
  finishStatus([{ state: 8, battery: 90 }]);
  await start;
  assert.deepEqual(calls, ['get_status', 'app_start']);
  assert.equal(device.getAvailable(), true);
});

test('hourly refresh waits for an outstanding cleaning acknowledgement before closing its socket', async (t) => {
  const { device, original, fire } = createTimedOutRoborock();
  delete device.createDevice;
  device.getName = () => 'Test vacuum';
  device.util = { getRandomTimeout: () => 0 };
  device.setCapabilityValue = async () => {};
  const sharedSetup = t.mock.method(require('miio'), 'device', async () => { throw new Error('offline'); });
  await device.refreshDevice();
  device._statusFailed = true;
  let sent;
  let acknowledge;
  const pending = new Promise(resolve => { sent = resolve; });
  const calls = [];
  const candidate = Object.assign(new EventEmitter(), {
    miioModel: original.miioModel,
    async call(method) {
      calls.push(method);
      if (method === 'get_status') return [{ state: 8, battery: 90 }];
      sent();
      return new Promise(resolve => { acknowledge = resolve; });
    },
    destroy() { this.closed = true; }
  });
  openRecoveryConnection = async () => candidate;
  const start = device.onCapabilityOnoffVacuumcleaner(true);
  await pending;
  fire(device.refreshInterval);
  assert.equal(candidate.closed, undefined);
  assert.equal(sharedSetup.mock.callCount(), 0);
  acknowledge(['ok']);
  await start;
  await device._connectionSetup;
  assert.equal(candidate.closed, true);
  assert.equal(sharedSetup.mock.callCount(), 1);
  assert.deepEqual(calls, ['get_status', 'app_start']);
});

test('invalid or timed-out status on a fresh connection closes it and schedules one reconnect', async () => {
  for (const status of [[], new Error('timed out')]) {
    const { original, device, errors, unavailable, timeouts } = createTimedOutRoborock();
    const candidate = {
      async call() { if (status instanceof Error) throw status; return status; },
      async destroy() { this.closed = true; }
    };
    openRecoveryConnection = async () => candidate;
    await device.retrieveDeviceData();
    assert.equal(candidate.closed, true);
    assert.equal(device.miio, original);
    assert.equal(unavailable.length, 1);
    assert.match(errors[0].message, /fresh connection get_status failed/);
    assert.deepEqual(timeouts.map((timer) => timer.delay), [60000]);
  }
});

test('a fresh connection arriving after teardown is closed without replacing the device', async () => {
  const { device, errors, unavailable, timeouts } = createTimedOutRoborock();
  const candidate = { async destroy() { this.closed = true; } };
  openRecoveryConnection = async () => { await device.onUninit(); return candidate; };
  await device.retrieveDeviceData();
  assert.equal(candidate.closed, true);
  assert.equal(device.miio, null);
  assert.deepEqual([errors.length, unavailable.length, timeouts.length], [0, 0, 0]);
});

test('S5 skips overlapping polls and ignores a timeout from a replaced connection', async () => {
  let rejectStatus;
  let callCount = 0;
  const oldMiio = {
    call: () => {
      callCount += 1;
      return new Promise((resolve, reject) => { rejectStatus = reject; });
    }
  };
  const fixture = createVacuum(oldMiio);

  const firstPoll = fixture.device.retrieveDeviceData();
  await fixture.device.retrieveDeviceData();
  assert.equal(callCount, 1);

  fixture.device.miio = { call: async () => [] };
  rejectStatus(new Error('stale connection timed out'));
  await firstPoll;

  assert.equal(fixture.device._pollInProgress, false);
  assert.equal(fixture.unavailable.length, 0);
  assert.equal(fixture.timeouts.length, 0);
  assert.equal(fixture.errors.length, 0);
});

test('a successful S5 poll keeps the existing request sequence and cancels stale recovery', async () => {
  const calls = [];
  const replies = {
    get_status: [{ fan_power: 101, battery: 80, state: 3 }],
    get_consumable: [],
    get_clean_summary: [],
    get_room_mapping: undefined
  };
  const fixture = createVacuum({
    call: async (method) => {
      calls.push(method);
      return replies[method];
    }
  });
  fixture.device.recreateTimeout = fixture.homey.setTimeout(() => {}, 60000);
  const staleRecovery = fixture.device.recreateTimeout;

  await fixture.device.retrieveDeviceData();

  assert.deepEqual(calls, ['get_status', 'get_consumable', 'get_clean_summary', 'get_room_mapping']);
  assert.deepEqual(fixture.capabilities.slice(0, 2), [
    { id: 'vacuum_roborock_fanspeed', value: '1' },
    { id: 'measure_battery', value: 80 }
  ]);
  assert.equal(staleRecovery.active, false);
  assert.equal(fixture.device.recreateTimeout, null);
  assert.deepEqual(fixture.errors, []);
});

test('shared Wi-Fi poller cancels an earlier initial poll on restart and refresh', async () => {
  const timers = createTimers();
  const logs = [];
  const device = Object.create(WifiDevice.prototype);
  device.homey = timers.homey;
  device.util = { getRandomTimeout: () => 0 };
  device.getSetting = () => 120;
  device.getStoreValue = () => 'roborock.vacuum.s5';
  device.getName = () => 'Roborock S5';
  device.miio = { miioModel: 'roborock.vacuum.s5' };
  device.log = (message) => logs.push(message);
  device.retrieveDeviceData = () => { device.pollCalls = (device.pollCalls || 0) + 1; };

  await device.pollDevice();
  const firstInitialPoll = device.initialPollTimeout;
  assert.match(logs[0], /paired model: roborock\.vacuum\.s5, live model: roborock\.vacuum\.s5/);
  await device.pollDevice();
  const secondInitialPoll = device.initialPollTimeout;

  assert.equal(firstInitialPoll.active, false);
  assert.equal(timers.intervals[0].active, false);
  assert.equal(timers.intervals[1].delay, 120000);

  await device.refreshDevice();
  timers.fire(device.refreshInterval);
  assert.equal(secondInitialPoll.active, false);
  assert.equal(timers.intervals[1].active, false);
  timers.fire(firstInitialPoll);
  timers.fire(secondInitialPoll);
  assert.equal(device.pollCalls || 0, 0);
});
