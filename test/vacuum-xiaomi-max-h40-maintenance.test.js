'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const Maintenance = require('../lib/vacuum-xiaomi-maintenance.js');
const H40_MODEL = 'xiaomi.vacuum.ov51gl';
const originalModuleLoad = Module._load;
Module._load = function loadWithHomeyStub(request, parent, isMain) {
    if (request === 'homey') return { Device: class Device {}, Driver: class Driver {} };
    return originalModuleLoad.call(this, request, parent, isMain);
};
const VacuumDevice = require('../drivers/vacuum_xiaomi_vacuum_max/device.js');
const VacuumDriver = require('../drivers/vacuum_xiaomi_vacuum_max/driver.js');
Module._load = originalModuleLoad;

const sample = [
    [12, 1, 28], [13, 1, 0], [14, 1, 78], [19, 1, 0], [9, 1, 100],
    [12, 2, 81], [13, 2, 0], [14, 2, 115], [19, 2, 0], [9, 2, 80]
].map(([siid, piid, value]) => ({ siid, piid, code: 0, value }));

function createDevice(model = H40_MODEL, initialCapabilities = Maintenance.CAPABILITIES) {
    const device = Object.create(VacuumDevice.prototype);
    const capabilities = new Map(initialCapabilities.map((cap) => [cap, null]));
    const calls = [], writes = [], added = [], triggers = [], errors = [];
    device._resetX20StatusTracking = () => {};
    device._applyModelProperties(model);
    device.miio = {};
    device.hasCapability = (cap) => capabilities.has(cap);
    device.getCapabilityValue = (cap) => capabilities.get(cap);
    device.setCapabilityValue = async (cap, value) => { writes.push([cap, value]); capabilities.set(cap, value); };
    device.addCapability = async (cap) => { added.push(cap); capabilities.set(cap, null); };
    device.getSetting = () => 20;
    device.log = () => {};
    device.error = (msg) => errors.push(msg);
    device.homey = { flow: { getDeviceTriggerCard: (id) => ({ trigger: async (_, tokens) => triggers.push({ id, ...tokens }) }) } };
    device.callVacuumGetProperties = async (properties) => {
        calls.push(properties);
        return sample.filter((entry) => properties.some((prop) => prop.siid === entry.siid && prop.piid === entry.piid));
    };
    return { device, capabilities, calls, writes, added, triggers, errors };
}

test('H40 publishes all ten verified maintenance readings and alarms without re-reading main poll values', async () => {
    const { device, capabilities, calls, writes, triggers } = createDevice();
    await device._updateConsumableLifeCapabilities(sample.slice(0, 3));
    assert.deepEqual(Maintenance.READINGS.map((entry) => capabilities.get(entry.capability)), [28, 0, 78, 0, 100, 81, 0, 115, 0, 80]);
    assert.equal(capabilities.get('alarm_vacuum_dust_bag'), true);
    assert.equal(capabilities.get('alarm_vacuum_mop'), false);
    assert.deepEqual(triggers, [{ id: 'alertVacuum', consumable: 'Dust bag', value: '0%' }]);
    assert.equal(calls.length, 7);
    assert.ok(calls.every((props) => props.length === 1));
    assert.deepEqual(calls.map(([p]) => [p.siid, p.piid]), [[19,1],[9,1],[12,2],[13,2],[14,2],[19,2],[9,2]]);
    const count = writes.length;
    await device._updateConsumableLifeCapabilities(sample.slice(0, 3));
    assert.equal(writes.length, count);
    assert.equal(triggers.length, 1);
});

test('invalid, missing and out-of-range readings keep previous values; valid replacement clears dust bag alarm', async () => {
    const { device, capabilities, triggers } = createDevice();
    await device._updateConsumableLifeCapabilities(sample.slice(0, 3));
    device.callVacuumGetProperties = async ([p]) => {
        if (p.siid === 19 && p.piid === 1) return [{ ...p, code: -1, value: 100 }];
        if (p.siid === 9 && p.piid === 1) return [{ ...p, code: 0, value: 101 }];
        return [{ ...p, code: 0, value: -1 }];
    };
    await device._updateConsumableLifeCapabilities([{ siid: 12, piid: 1, code: 0, value: null }]);
    assert.equal(capabilities.get('measure_vacuum_main_brush_life'), 28);
    assert.equal(capabilities.get('vacuum_xiaomi_mop_life_level'), 100);
    assert.equal(capabilities.get('measure_vacuum_main_brush_hours'), 81);
    assert.equal(capabilities.get('alarm_vacuum_dust_bag'), true);
    device.callVacuumGetProperties = async ([p]) => [{ ...p, code: 0, value: p.siid === 19 ? 100 : 10 }];
    await device._updateConsumableLifeCapabilities([]);
    assert.equal(capabilities.get('alarm_vacuum_dust_bag'), false);
    assert.equal(capabilities.get('alarm_vacuum_mop'), true);
    assert.equal(triggers.filter(({ id }) => id === 'alertVacuum').at(-1).consumable, 'Mop');
    assert.ok(triggers.some(({ id, remaining_percent }) => id === 'h40_dust_bag_warning_off' && remaining_percent === 100));
    assert.ok(triggers.some(({ id, remaining_percent }) => id === 'h40_mop_warning_on' && remaining_percent === 10));
});

test('transport error keeps old readings, stops optional reads for that poll and permits recovery', async () => {
    const { device, capabilities, errors } = createDevice();
    await device._updateConsumableLifeCapabilities(sample);
    const recover = device.callVacuumGetProperties;
    let attempts = 0;
    device.callVacuumGetProperties = async () => { attempts++; throw new Error('test timeout'); };
    await device._updateConsumableLifeCapabilities([{ siid: 12, piid: 1, code: 0, value: 27 }]);
    assert.equal(attempts, 1);
    assert.equal(capabilities.get('measure_vacuum_main_brush_life'), 27);
    assert.equal(capabilities.get('alarm_vacuum_dust_bag'), true);
    assert.equal(errors.length, 1);
    device.callVacuumGetProperties = recover;
    await device._updateConsumableLifeCapabilities(sample);
    assert.equal(device._maintenanceReadFailureLogged, false);
});

test('connection replacement discards optional readings from the old connection', async () => {
    const { device, capabilities } = createDevice();
    device.callVacuumGetProperties = async ([p]) => { device.miio = {}; return [{ ...p, code: 0, value: 0 }]; };
    await device._updateConsumableLifeCapabilities([]);
    assert.equal(capabilities.get('vacuum_xiaomi_dust_bag_left_level'), null);
    assert.equal(capabilities.get('alarm_vacuum_dust_bag'), null);
});

test('migration is idempotent and only supported models receive the extra capabilities', async () => {
    const h40 = createDevice(H40_MODEL, ['vacuum_xiaomi_dust_bag_left_level']);
    await h40.device._migrateConsumableLifeCapabilities();
    await h40.device._migrateConsumableLifeCapabilities();
    assert.equal(h40.added.length, Maintenance.CAPABILITIES.length - 1);
    assert.ok(Maintenance.CAPABILITIES.every((cap) => h40.capabilities.has(cap)));
    const other = createDevice('xiaomi.vacuum.ov71gl', []);
    await other.device._migrateConsumableLifeCapabilities();
    await other.device._updateConsumableLifeCapabilities(sample);
    assert.equal(other.added.length, 0);
    assert.equal(other.calls.length, 0);
    const ov21 = createDevice('xiaomi.vacuum.ov21gl', []);
    await ov21.device._migrateConsumableLifeCapabilities();
    assert.deepEqual(ov21.added, Maintenance.SHARED_CAPABILITIES);
});

test('pairing and Compose expose the H40 capabilities only on supported models', () => {
    const driver = Object.create(VacuumDriver.prototype);
    driver.manifest = require('../drivers/vacuum_xiaomi_vacuum_max/driver.compose.json');
    assert.ok(Maintenance.CAPABILITIES.every((cap) => driver.getPairingCapabilities(H40_MODEL).includes(cap)));
    for (const model of ['xiaomi.vacuum.d101','xiaomi.vacuum.d101gl','xiaomi.vacuum.ov71gl','xiaomi.vacuum.ov21gl','xiaomi.vacuum.c102gl','xiaomi.vacuum.d110ch']) {
        assert.ok(Maintenance.MAINTENANCE_ONLY_CAPABILITIES.every((cap) => !driver.getPairingCapabilities(model).includes(cap)));
    }
    for (const cap of Maintenance.CAPABILITIES) {
        const definition = JSON.parse(fs.readFileSync(path.join(__dirname, '../.homeycompose/capabilities', cap + '.json'), 'utf8'));
        assert.equal(definition.getable, true);
        assert.equal(definition.setable, false);
        assert.equal(definition.type, cap.startsWith('alarm_') ? 'boolean' : 'number');
        if (definition.type === 'number') assert.equal(definition.insights, true, cap);
    }
});

test('H40 pairing groups status, alarms and each component’s percent/hours; other models retain their order', () => {
    const driver = Object.create(VacuumDriver.prototype);
    driver.manifest = require('../drivers/vacuum_xiaomi_vacuum_max/driver.compose.json');
    const before = driver.manifest.capabilities.slice();
    const expected = [
        'vacuum_xiaomi_status', 'vacuum_xiaomi_base_station_status',
        'alarm_vacuum_dust_bag', 'alarm_side_brush_work_time',
        'alarm_main_brush_work_time', 'alarm_filter_work_time',
        'alarm_vacuum_mop', 'alarm_water_shortage',
        'vacuum_xiaomi_dust_bag_left_level', 'measure_vacuum_dust_bag_hours',
        'measure_vacuum_side_brush_life', 'measure_vacuum_side_brush_hours',
        'measure_vacuum_main_brush_life', 'measure_vacuum_main_brush_hours',
        'measure_vacuum_filter_life', 'measure_vacuum_filter_hours',
        'vacuum_xiaomi_mop_life_level', 'measure_vacuum_mop_hours'
    ];
    const result = driver.getPairingCapabilities(H40_MODEL);
    assert.deepEqual(result.filter((id) => expected.includes(id)), expected);
    assert.deepEqual(result.filter((id) => !expected.includes(id)), before.filter((id) => !expected.includes(id)));
    assert.deepEqual([...result].sort(), [...before].sort());
    assert.deepEqual(driver.manifest.capabilities, before);
    for (const model of ['xiaomi.vacuum.ov21gl', 'xiaomi.vacuum.c102gl', 'xiaomi.vacuum.ov71gl', 'xiaomi.vacuum.d110ch']) {
        const caps = driver.getPairingCapabilities(model);
        assert.deepEqual(caps, before.filter((id) => caps.includes(id)));
    }
});

test('H40 base station status keeps its raw value for existing Flows on every Homey language', async () => {
    const capability = 'vacuum_xiaomi_base_station_status';
    const { device, capabilities } = createDevice(H40_MODEL, [capability]);
    device.homey.__ = (key) => `translated ${key}`;
    await device._observeBaseStationMode(0);
    assert.equal(capabilities.get(capability), 'Idle');
    await device._observeBaseStationMode(2);
    assert.equal(capabilities.get(capability), 'Dust collection');
});

test('all ten H40 Flow cards match their capability filters and have EN/NL titles and a numeric token', () => {
    const driverFlow = require('../drivers/vacuum_xiaomi_vacuum_max/driver.flow.compose.json');
    const driver = Object.create(VacuumDriver.prototype);
    driver.manifest = require('../drivers/vacuum_xiaomi_vacuum_max/driver.compose.json');
    const cardIds = driverFlow.triggers.filter((card) => card.id.startsWith('h40_')).map((card) => card.id);
    assert.equal(cardIds.length, 10);
    assert.equal(new Set(cardIds).size, 10);
    for (const { capability, alarm, legacyAlarm, flowKey } of Maintenance.READINGS.filter((entry) => entry.flowKey)) {
        for (const suffix of ['on', 'off']) {
            const card = driverFlow.triggers.find((entry) => entry.id === `h40_${flowKey}_warning_${suffix}`);
            assert.ok(card);
            assert.ok(card.title.en);
            assert.ok(card.title.nl);
            assert.deepEqual(card.tokens.map(({ name, type }) => [name, type]), [['remaining_percent', 'number']]);
            const filterCaps = card.$filter.split('=')[1].split(',');
            assert.deepEqual(filterCaps, [capability, alarm || legacyAlarm]);
            assert.ok(filterCaps.every((cap) => driver.getPairingCapabilities(H40_MODEL).includes(cap)));
            assert.ok(!filterCaps.every((cap) => driver.getPairingCapabilities('xiaomi.vacuum.ov21gl').includes(cap)));
        }
    }
});

test('each H40 maintenance warning fires once on and once off, after a known valid state', async () => {
    const definitions = Maintenance.READINGS.filter((entry) => entry.flowKey);
    const alarms = definitions.map((entry) => entry.alarm || entry.legacyAlarm);
    const { device, capabilities, triggers } = createDevice(H40_MODEL, [...Maintenance.CAPABILITIES, ...alarms]);
    const pollWith = async (value) => {
        device.callVacuumGetProperties = async ([p]) => [{ ...p, code: 0, value }];
        await device._updateConsumableLifeCapabilities(definitions.filter((d) => d.legacyAlarm).map((d) => ({ ...d, code: 0, value })));
    };
    await pollWith(100);
    assert.equal(triggers.length, 0, 'unknown initial state does not create recovery events');
    await pollWith(0);
    assert.ok(alarms.every((id) => capabilities.get(id) === true));
    await pollWith(0);
    assert.equal(triggers.filter((event) => event.id === 'alertVacuum').length, 5);
    assert.deepEqual(triggers.filter((event) => event.id.startsWith('h40_')), definitions.map(({ flowKey }) => ({
        id: `h40_${flowKey}_warning_on`, remaining_percent: 0
    })));
    // A failed property read must not claim maintenance was completed.
    device.callVacuumGetProperties = async ([p]) => [{ ...p, code: -1, value: 100 }];
    await device._updateConsumableLifeCapabilities(definitions.filter((d) => d.legacyAlarm).map((d) => ({ ...d, code: -1, value: 100 })));
    assert.ok(alarms.every((id) => capabilities.get(id) === true));
    assert.equal(triggers.length, 10);
    await pollWith(100);
    await pollWith(100);
    assert.ok(alarms.every((id) => capabilities.get(id) === false));
    assert.deepEqual(triggers.filter((event) => event.id.endsWith('_off')), definitions.map(({ flowKey }) => ({
        id: `h40_${flowKey}_warning_off`, remaining_percent: 100
    })));
    assert.equal(triggers.length, 15);
});

test('legacy H40 settings and tokens do not duplicate alarm processing; original thresholds are retained', async () => {
    const definitions = Maintenance.READINGS.filter((entry) => entry.legacyAlarm);
    const { device, capabilities, triggers } = createDevice(H40_MODEL, [...Maintenance.CAPABILITIES, ...definitions.map((entry) => entry.legacyAlarm)]);
    const settings = { alarm_threshold: 20 };
    device.getSetting = (key) => settings[key];
    device.setSettings = async (values) => Object.assign(settings, values);
    const tokenValues = [];
    device.main_brush_lifetime_token = { setValue: async (value) => tokenValues.push(value) };
    await device.customVacuumConsumables([{ main_brush_work_time: 0, side_brush_work_time: 0, filter_work_time: 0 }]);
    assert.equal(settings.main_brush_work_time, '0%');
    assert.ok(tokenValues.includes(0));
    assert.equal(triggers.length, 0);
    const main = definitions[0];
    const args = { ...main, alarm: main.legacyAlarm };
    capabilities.set(main.legacyAlarm, true);
    await device._updateMaintenanceAlarm(args, 20);
    assert.equal(capabilities.get(main.legacyAlarm), true);
    await device._updateMaintenanceAlarm(args, 21);
    assert.deepEqual(triggers, [{ id: 'h40_main_brush_warning_off', remaining_percent: 21 }]);
});

test('H40 trigger delivery is skipped after failed capability write and on other models', async () => {
    const dust = Maintenance.READINGS.find((entry) => entry.flowKey === 'dust_bag');
    const { device, capabilities, triggers, errors } = createDevice();
    capabilities.set(dust.alarm, false);
    device.setCapabilityValue = async () => { throw new Error('test failed write'); };
    await device._updateMaintenanceAlarm(dust, 0);
    assert.equal(triggers.length, 0);
    assert.equal(errors.length, 1);
    const other = createDevice('xiaomi.vacuum.ov21gl', [dust.alarm]);
    other.capabilities.set(dust.alarm, false);
    await other.device._updateMaintenanceAlarm(dust, 0);
    assert.equal(other.triggers.length, 0);
    assert.equal(other.capabilities.get(dust.alarm), false);
});

for (const model of ['xiaomi.vacuum.d109gl', 'xiaomi.vacuum.d102gl', 'xiaomi.vacuum.ov43gb']) {
    test(`${model} publishes maintenance readings, reusing the dust bag values of its main poll`, async () => {
        const { device, capabilities, calls, added, triggers } = createDevice(model, ['alarm_main_brush_work_time']);
        await device._migrateConsumableLifeCapabilities();
        await device._migrateConsumableLifeCapabilities();
        assert.deepEqual([...added].sort(), [...Maintenance.CAPABILITIES].sort());
        capabilities.set('alarm_vacuum_dust_bag', false);
        const mainPoll = sample.filter((entry) => device.deviceProperties.get_properties.some((prop) => prop.siid === entry.siid && prop.piid === entry.piid));
        await device._updateConsumableLifeCapabilities(mainPoll);
        assert.deepEqual(Maintenance.READINGS.map((entry) => capabilities.get(entry.capability)), [28, 0, 78, 0, 100, 81, 0, 115, 0, 80]);
        assert.deepEqual(calls.map(([p]) => [p.siid, p.piid]), [[9, 1], [12, 2], [13, 2], [14, 2], [9, 2]]);
        assert.ok(triggers.some(({ id }) => id === 'h40_dust_bag_warning_on'));
        const count = triggers.length;
        await device._updateConsumableLifeCapabilities(mainPoll);
        assert.equal(triggers.length, count, 'repeated polls must not repeat warnings');
        await device._updateConsumableLifeCapabilities(mainPoll.map((entry) => (entry.siid === 19 ? { ...entry, code: -4004, value: 100 } : entry)));
        assert.equal(capabilities.get('alarm_vacuum_dust_bag'), true, 'a failed read must not clear the warning');
        assert.equal(calls.some(([p]) => p.siid === 19), false);

        const driver = Object.create(VacuumDriver.prototype);
        driver.manifest = require('../drivers/vacuum_xiaomi_vacuum_max/driver.compose.json');
        assert.deepEqual(driver.getPairingCapabilities(model), driver.getPairingCapabilities(H40_MODEL));
    });
}

test('brush warnings of the added models are not duplicated by the legacy settings update', async () => {
    const { device, triggers } = createDevice('xiaomi.vacuum.d109gl', ['alarm_main_brush_work_time']);
    const settings = { alarm_threshold: 20, main_brush_work_time: '28%' };
    device.getSetting = (key) => settings[key];
    device.setSettings = async (values) => Object.assign(settings, values);
    await device.customVacuumConsumables([{ main_brush_work_time: 5, side_brush_work_time: 5, filter_work_time: 5 }]);
    assert.equal(settings.main_brush_work_time, '5%');
    assert.deepEqual(triggers, [], 'the legacy path must not fire a second alert');
});
