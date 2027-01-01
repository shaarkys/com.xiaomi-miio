'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const originalLoad = Module._load;
Module._load = function loadWithHomeyStub(request, parent, isMain) {
    if (request === 'homey') return { Device: class Device {} };
    return originalLoad.call(this, request, parent, isMain);
};
const VacuumDevice = require('../drivers/vacuum_xiaomi_vacuum_max/device.js');
Module._load = originalLoad;

function createDevice(model = 'xiaomi.vacuum.d109gl') {
    const device = Object.create(VacuumDevice.prototype);
    const capabilities = {};
    const settings = {};
    const errors = [];
    const events = [];
    device.homey = { flow: { getDeviceTriggerCard: (id) => ({ trigger: async (_, tokens) => events.push({ id, tokens }) }) } };
    device.log = () => {};
    device.error = (...args) => errors.push(args);
    device._applyModelProperties(model);
    device._syncModelFromDevice = () => true;
    device._discoverSavedMapsAfterFirstPoll = () => {};
    device._roomsDiscovered = true;
    device.miio = { call: async () => [] };
    device.getAvailable = () => true;
    device.hasCapability = (id) => ['alarm_water_shortage', 'vacuum_xiaomi_status', 'vacuum_xiaomi_base_station_status', 'vacuum_xiaomi_mop_life_level', 'vacuum_xiaomi_dust_bag_left_level'].includes(id);
    device.getCapabilityValue = (id) => capabilities[id];
    device.updateCapabilityValue = device.setCapabilityValue = async (id, value) => { capabilities[id] = value; };
    device.vacuumCleanerState = (value) => { capabilities.vacuumcleaner_state = value; };
    device.getSetting = (key) => settings[key];
    device.setSettings = async (values) => Object.assign(settings, values);
    device.vacuumConsumables = device.vacuumTotals = device._addLiveDelta = device._accumulateJobTotals = async () => {};
    const poll = async ({ status = 4, fault = 210030, base = 0, water, ids, detergent = false, mop, dustBag } = {}) => {
        const expectedErrorCount = errors.length + (mop instanceof Error && !device._mopLifeReadFailureLogged ? 1 : 0);
        device.callVacuumGetProperties = async (requested) => {
            if (requested === device.deviceProperties.get_mop_life_level) {
                if (mop instanceof Error) throw mop;
                return mop ? [{ siid: 9, piid: 1, ...mop }] : [];
            }
            return [
                { siid: 2, piid: 2, code: 0, value: status },
                { siid: 2, piid: 3, code: 0, value: fault },
                { siid: 2, piid: 4, code: 0, value: 3 },
                { siid: 3, piid: 1, code: 0, value: 75 },
                { siid: 2, piid: 6, code: 0, value: 2500 },
                { siid: 2, piid: 7, code: 0, value: 2040 },
                { siid: 2, piid: 71, code: 0, value: detergent },
                ...(dustBag ? [{ siid: 19, piid: 1, ...dustBag }] : []),
                { siid: 2, piid: 18, code: 0, value: JSON.stringify({ mode: base, runtime: 0, total_time: 0 }) },
                ...(water ? [{ siid: 2, piid: 54, ...water }] : []),
                ...(ids ? [{ siid: 2, piid: 66, ...ids }] : [])
            ];
        };
        await device.retrieveDeviceData();
        assert.equal(errors.length, expectedErrorCount);
        if (mop instanceof Error) assert.match(errors.at(-1)[0], /Optional mop life read failed/);
    };
    return { capabilities, settings, events, poll, device };
}

test('replays Living Room refill: paused, washing, then cleaning with retained 210030', async () => {
    const { capabilities, settings, events, poll } = createDevice();
    await poll({ status: 5 });
    assert.equal(capabilities.alarm_water_shortage, true);
    assert.equal(capabilities.vacuum_xiaomi_status, 'Water tank empty');
    await poll({ status: 7, base: 3 });
    assert.equal(capabilities.vacuum_xiaomi_base_station_status, 'Mop washing');
    assert.equal(capabilities.alarm_water_shortage, true);
    await poll();
    assert.equal(capabilities.vacuumcleaner_state, 'cleaning');
    assert.equal(capabilities.vacuum_xiaomi_base_station_status, 'Idle');
    assert.equal(capabilities.vacuum_xiaomi_status, 'OK - Working');
    assert.equal(capabilities.alarm_water_shortage, false);
    assert.equal(settings.error, 'Everything-is-ok');
    await poll();
    assert.equal(events.filter(({ id }) => id === 'statusVacuum').length, 1);
});

test('a retained wash mode clears when the vacuum resumes floor cleaning, with one station transition', async () => {
    const { capabilities, events, poll, device } = createDevice();
    await poll({ status: 7, base: 3, fault: 0 });
    assert.equal(capabilities.vacuum_xiaomi_base_station_status, 'Mop washing');
    await poll({ status: 4, base: 3, fault: 0 });
    await poll({ status: 4, base: 3, fault: 0 });
    assert.equal(capabilities.vacuumcleaner_state, 'cleaning');
    assert.equal(capabilities.vacuum_xiaomi_base_station_status, 'Idle');
    assert.equal(device._x20BaseStationStatusIs(0), true);
    assert.equal(device._x20BaseStationStatusIs(3), false);
    assert.deepEqual(events.filter(({ id }) => id === 'x20_base_station_status_changed').map(({ tokens }) => tokens), [{
        previous_base_status_code: 3, previous_base_status_name: 'Mop washing',
        base_status_code: 0, base_status_name: 'Idle'
    }]);
});

test('replays restart log: charging with retained 210030 but fault object reports no active fault', async () => {
    const { capabilities, settings, poll } = createDevice();
    await poll({ status: 2, water: { code: 0, value: 0 }, ids: { code: 0, value: '{"ts":1788622805,"fault":[0]}' } });
    assert.equal(capabilities.vacuumcleaner_state, 'charging');
    assert.equal(capabilities.vacuum_xiaomi_base_station_status, 'Idle');
    assert.equal(capabilities.alarm_water_shortage, false);
    assert.equal(capabilities.vacuum_xiaomi_status, 'Everything-is-ok');
    assert.equal(settings.error, 'Everything-is-ok');
});

test('structured fault lists use only fault codes and retain real failures', async () => {
    const { capabilities, poll } = createDevice();
    for (const encode of [JSON.stringify, (value) => value]) {
        await poll({ status: 2, ids: { code: 0, value: encode({ ts: 210030, fault: [0] }) } });
        assert.equal(capabilities.alarm_water_shortage, false, 'timestamp is not a fault code');
        await poll({ water: { code: 0, value: 2 }, ids: { code: 0, value: encode({ ts: 1788622805, fault: [0, 210030] }) } });
        assert.equal(capabilities.alarm_water_shortage, true, 'active fault wins over water check success');
        await poll({ water: { code: 0, value: 3 }, ids: { code: 0, value: encode({ fault: [0] }) } });
        assert.equal(capabilities.alarm_water_shortage, true, 'water check failure wins over clear fault list');
    }
});

for (const model of ['xiaomi.vacuum.d102gl', 'xiaomi.vacuum.d109gl']) {
    test(`${model} uses successful water diagnostics and an empty fault list`, async () => {
        const { capabilities, poll } = createDevice(model);
        for (const diagnostics of [
            { water: { code: 0, value: 2 } },
            { ids: { code: 0, value: '[]' } },
            { ids: { code: 0, value: '' } },
            { ids: { code: 0, value: '100031, 210004' } }
        ]) {
            await poll({ status: 5, ...diagnostics });
            assert.equal(capabilities.alarm_water_shortage, false);
        }
    });

    test(`${model} keeps explicit water failures even with contradictory recovery evidence`, async () => {
        const { capabilities, poll } = createDevice(model);
        for (const diagnostics of [
            { water: { code: 0, value: 3 } },
            { water: { code: 0, value: 3 }, ids: { code: 0, value: '[]' } },
            { water: { code: 0, value: 2 }, ids: { code: 0, value: '[210030]' } },
            { ids: { code: 0, value: '100031,210030' } }
        ]) {
            await poll(diagnostics);
            assert.equal(capabilities.alarm_water_shortage, true);
            assert.equal(capabilities.vacuum_xiaomi_status, 'Water tank empty');
        }
    });
}

test('malformed diagnostic values are not interpreted as an empty fault list', async () => {
    const { capabilities, poll } = createDevice();
    for (const value of ['invalid', '[', '[210030', 'null', 'false', '{}', '[0,]', '[-210030]',
        '{"ts":1788622805}', '{"fault":null}', '{"fault":"[0]"}', '{"fault":[false]}', '{"fault":[-1]}', '{"fault":[0,{}]}']) {
        await poll({ ids: { code: 0, value } });
        assert.equal(capabilities.alarm_water_shortage, true, value);
    }
    await poll({ water: { code: 0, value: false } });
    assert.equal(capabilities.alarm_water_shortage, true);
});

test('failed diagnostic reads cannot clear a paused alarm or contribute stale failure values', async () => {
    const { capabilities, poll } = createDevice();
    await poll({ status: 5, water: { code: -1, value: 2 }, ids: { code: -1, value: '[]' } });
    assert.equal(capabilities.alarm_water_shortage, true);
    await poll({ water: { code: -1, value: 3 }, ids: { code: -1, value: '[210030]' } });
    assert.equal(capabilities.alarm_water_shortage, false);
});

test('only floor-cleaning states imply recovery when diagnostics are unavailable', async () => {
    const { capabilities, poll } = createDevice();
    for (const status of [1, 5, 7, 8, 10, 12, 15, 19]) {
        await poll({ status });
        assert.equal(capabilities.alarm_water_shortage, true, `status ${status}`);
    }
    for (const status of [4, 16, 17]) {
        await poll({ status });
        assert.equal(capabilities.alarm_water_shortage, false, `status ${status}`);
    }
});

test('retains other errors, detergent reminders, and unrelated model behavior', async () => {
    const { capabilities, poll } = createDevice();
    await poll({ fault: 210004 });
    assert.equal(capabilities.vacuum_xiaomi_status, 'Stuck-error');
    await poll({ fault: 210050 });
    assert.equal(capabilities.alarm_water_shortage, true);
    await poll({ detergent: true });
    assert.equal(capabilities.alarm_water_shortage, true);
    assert.equal(capabilities.vacuum_xiaomi_status, 'OK - Working');
    for (const model of ['xiaomi.vacuum.ov51gl', 'xiaomi.vacuum.ov43gb']) {
        const other = createDevice(model);
        await other.poll();
        assert.equal(other.capabilities.vacuum_xiaomi_status, 'Water tank empty');
    }
});

test('Robot Vacuum 5 Pro ignores detergent reminder for water alarm and publishes valid life percentages', async () => {
    const { capabilities, poll } = createDevice('xiaomi.vacuum.ov21gl');
    await poll({ status: 4, fault: 0, detergent: true, mop: { code: 0, value: 83 }, dustBag: { code: 0, value: 75 } });
    assert.equal(capabilities.alarm_water_shortage, false);
    assert.equal(capabilities.vacuum_xiaomi_mop_life_level, 83);
    assert.equal(capabilities.vacuum_xiaomi_dust_bag_left_level, 75);

    await poll({ fault: 0, detergent: true, mop: { code: -1, value: 12 }, dustBag: { code: 0, value: 74 } });
    assert.equal(capabilities.vacuum_xiaomi_mop_life_level, 83, 'failed MIoT reads must not overwrite the last value');
    assert.equal(capabilities.vacuum_xiaomi_dust_bag_left_level, 74);

    await poll({ fault: 0, detergent: true, mop: new Error('optional mop read timed out') });
    assert.equal(capabilities.alarm_water_shortage, false, 'optional mop failure must not interrupt the main poll');
    assert.equal(capabilities.vacuum_xiaomi_mop_life_level, 83);

    await poll({ fault: 210030, detergent: true, mop: { code: 0, value: 101 } });
    assert.equal(capabilities.alarm_water_shortage, true, 'a water fault must still raise the alarm');
    assert.equal(capabilities.vacuum_xiaomi_mop_life_level, 83, 'out-of-range percentages must be ignored');
});

test('H40 status keeps its raw value for existing Flows on every Homey language', async () => {
    const { capabilities, settings, events, poll, device } = createDevice('xiaomi.vacuum.ov51gl');
    device.homey.__ = (key) => `translated ${key}`;
    await poll({ status: 2, fault: 100010 });
    assert.equal(capabilities.vacuum_xiaomi_status, 'Everything-is-ok');
    assert.equal(capabilities.vacuum_xiaomi_base_station_status, 'Idle');
    await poll({ status: 2, fault: 100008 });
    assert.equal(capabilities.vacuum_xiaomi_status, 'OK / Busy');
    assert.equal(settings.error, 'OK / Busy');
    assert.ok(events.some(({ id, tokens }) => id === 'statusVacuum' && tokens.status === 'OK / Busy'));
});

test('H40 publishes faults before optional maintenance reads and nothing after the connection changes', async () => {
    const { capabilities, events, device } = createDevice('xiaomi.vacuum.ov51gl');
    let optionalReads = 0;
    device.callVacuumGetProperties = async (requested) => {
        if (requested !== device.deviceProperties.get_properties) {
            optionalReads++;
            assert.equal(capabilities.vacuum_xiaomi_status, 'Left-wheel-error');
            assert.equal(events.filter(({ id }) => id === 'statusVacuum').length, 1);
            device.miio = { call: async () => [] };
            Object.keys(capabilities).forEach((id) => delete capabilities[id]);
            return requested.map((entry) => ({ ...entry, code: 0, value: 0 }));
        }
        return [{ siid: 2, piid: 2, code: 0, value: 2 }, { siid: 2, piid: 3, code: 0, value: 1 }];
    };
    await device.retrieveDeviceData();
    assert.equal(optionalReads, 1);
    assert.deepEqual(capabilities, {});
    assert.equal(events.filter(({ id }) => id === 'statusVacuum').length, 1);
});

test('maintenance models skip brush/filter settings and tokens when a reading is missing', async () => {
    for (const model of ['xiaomi.vacuum.ov51gl', 'xiaomi.vacuum.d109gl', 'xiaomi.vacuum.d102gl', 'xiaomi.vacuum.ov43gb']) {
        const { device } = createDevice(model);
        const stored = [];
        device.vacuumConsumables = async ([values]) => stored.push(values);
        let readings = [[12, 40], [13, 50]];
        device.callVacuumGetProperties = async (requested) => (requested === device.deviceProperties.get_properties
            ? [[2, 2, 2], [2, 3, 0], ...readings.map(([siid, value]) => [siid, 1, value])].map(([siid, piid, value]) => ({ siid, piid, code: 0, value }))
            : []);
        await device.retrieveDeviceData();
        assert.deepEqual(stored, [], model);
        readings = [...readings, [14, 60]];
        await device.retrieveDeviceData();
        assert.deepEqual(stored, [{ main_brush_work_time: 40, side_brush_work_time: 50, filter_work_time: 60 }], model);
    }
});
