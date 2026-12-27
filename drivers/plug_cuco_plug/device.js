'use strict';

const Homey = require('homey');
const Device = require('../wifi_device.js');
const Util = require('../../lib/util.js');

const ENERGY_STORE = 'cucoIntegratedWattMilliseconds';
const WATT_MS_PER_WH = 3_600_000;

/* supported devices */
// https://home.miot-spec.com/spec/cuco.plug.v2eur // Xiaomi Smart Plug 2

const mapping = {
  "cuco.plug.v2eur": "mapping_default",
  "cuco.plug.*": "mapping_default",
};

const properties = {
  "mapping_default": {
    "get_properties": [
      { did: "power", siid: 2, piid: 1 }, // onoff
      { did: "meter_power", siid: 11, piid: 1 }, // meter_power
      { did: "measure_power", siid: 11, piid: 2 }, // measure_power
      { did: "child_lock", siid: 7, piid: 1 }, // settings.childLock
      { did: "light", siid: 13, piid: 1 } // settings.led
    ],
    "set_properties": {
      "power": { siid: 2, piid: 1 },
      "child_lock": { siid: 7, piid: 1 },
      "light": { siid: 13, piid: 1 }
    }
  }
}

class CucoPlugDevice extends Device {

  async onInit() {
    try {
      if (!this.util) this.util = new Util({homey: this.homey});
      
      // GENERIC DEVICE INIT ACTIONS
      this.bootSequence();

      // DEVICE VARIABLES
      this.deviceProperties = properties[mapping[this.getStoreValue('model')]] !== undefined ? properties[mapping[this.getStoreValue('model')]] : properties[mapping['cuco.plug.*']];

      // LISTENERS FOR UPDATING CAPABILITIES
      this.registerCapabilityListener('onoff', async ( value ) => {
        try {
          if (this.miio) {
            return await this.miio.call("set_properties", [{ siid: this.deviceProperties.set_properties.power.siid, piid: this.deviceProperties.set_properties.power.piid, value: value }], { retries: 1 });
          } else {
            this.setUnavailable(this.homey.__('unreachable')).catch(error => { this.error(error) });
            this.createDevice();
            return Promise.reject('Device unreachable, please try again ...');
          }
        } catch (error) {
          this.error(error);
          return Promise.reject(error);
        }
      });

    } catch (error) {
      this.error(error);
    }
  }

  async onSettings({ oldSettings, newSettings, changedKeys }) {
    const changeMeter = changedKeys.includes('integratedEnergy');
    if (changeMeter && newSettings.integratedEnergy) {
      if (!this.isEuPlug()) throw new Error('Energy estimation is only available on the Xiaomi Smart Plug 2 EU.');
      if (!this.hasCapability('meter_power')) throw new Error('Energy estimation requires the energy meter capability.');
    }

    if (changedKeys.includes("led")) {
      const led = await this.miio.call("set_properties", [{ siid: this.deviceProperties.set_properties.light.siid, piid: this.deviceProperties.set_properties.light.piid, value: newSettings.led ? 2 : 0 }], { retries: 1 });
    }

    if (changedKeys.includes("child_lock")) {
      const childlock = await this.miio.call("set_properties", [{ siid: this.deviceProperties.set_properties.child_lock.siid, piid: this.deviceProperties.set_properties.child_lock.piid, value: newSettings.childLock }], { retries: 1 });
    }

    if (changeMeter && this.isEuPlug()) {
      // Claim the meter before confirming opt-in, even if the plug is offline.
      await this.queueMeter(async () => {
        if (this.getStoreValue(ENERGY_STORE) == null) {
          await this.setStoreValue(ENERGY_STORE, this.energyBaseline());
        }
        this.invalidateEnergySample();
      });
    }
    if (changedKeys.includes("address") || changedKeys.includes("token") || changedKeys.includes("polling")) {
      this.invalidateEnergySample();
      await this.refreshDevice();
      // refreshDevice schedules the hourly reconnect. Replace the active poll timer now.
      if (changedKeys.includes('polling') && this.miio && this.pollingInterval != null && !this._wifiStopped) {
        this._connectionPolling = newSettings.polling;
        try {
          await this.pollDevice();
        } finally {
          this._connectionPolling = undefined;
        }
      }
    }
    return Promise.resolve(true);
  }

  invalidateEnergySample() {
    this.energySample = null;
    this.energyRevision = (this.energyRevision || 0) + 1;
  }

  isEuPlug() {
    return this.getStoreValue('model') === 'cuco.plug.v2eur';
  }

  ownsMeter() {
    return this.isEuPlug() && (this.getSetting('integratedEnergy') === true || this.getStoreValue(ENERGY_STORE) != null);
  }

  // Drain an outstanding native write before taking ownership, and finish any save before pausing.
  queueMeter(action) {
    const next = (this.meterTask || Promise.resolve()).then(action);
    this.meterTask = next.catch(() => {}); // The caller handles errors. Keep later writes runnable.
    return next;
  }

  async updateCapabilityValue(capability, value) {
    if (capability !== 'meter_power' || !this.isEuPlug()) return super.updateCapabilityValue(capability, value);
    const connection = this.miio;
    return this.queueMeter(() => {
      // Both the native poll and powerConsumedChanged pass through here.
      if (this.miio === connection && !this._wifiStopped && !this.ownsMeter()) {
        return super.updateCapabilityValue(capability, value);
      }
    });
  }

  energyBaseline() {
    const kWh = this.getCapabilityValue('meter_power');
    return Number.isFinite(kWh) && kWh > 0 ? kWh * 1000 * WATT_MS_PER_WH : 0;
  }

  async syncEnergy(watts, at, connection, current) {
    if (!current()) return;
    const stored = this.getStoreValue(ENERGY_STORE);
    // A previous save may have succeeded even if publishing to Homey failed.
    if (at === null || !this.getSetting('integratedEnergy')) {
      if (Number.isFinite(stored)) await this.publishEnergy(stored);
      return;
    }
    const previous = this.energySample;
    if (previous && at <= previous.at) return;
    this.energySample = null;
    let total = Math.max(Number.isFinite(stored) ? stored : 0, this.energyBaseline());
    const maxGap = 2000 * (this.getSetting('polling') || 60);
    if (watts !== null && previous?.connection === connection && at - previous.at <= maxGap) {
      total += previous.watts * (at - previous.at);
    }

    if (total !== stored) await this.setStoreValue(ENERGY_STORE, total);
    if (!current()) return;
    if (watts !== null) this.energySample = { watts, at, connection };
    await this.publishEnergy(total);
  }

  async publishEnergy(total) {
    const kWh = Math.floor(total / WATT_MS_PER_WH) / 1000;
    if (kWh > (this.getCapabilityValue('meter_power') ?? -1)) {
      await this.setCapabilityValue('meter_power', kWh);
    }
  }

  async retrieveDeviceData() {
    const connection = this.miio;
    if (!connection || this._wifiStopped || this.pollingConnection === connection) return;
    this.pollingConnection = connection;
    const revision = this.energyRevision;
    const current = () => this.miio === connection && !this._wifiStopped && revision === this.energyRevision;
    try {
      const result = await connection.call("get_properties", this.deviceProperties.get_properties, { retries: 1 });
      if (!current()) return;
      if (!Array.isArray(result)) throw new Error('Invalid plug get_properties response');
      const managed = this.ownsMeter();
      const estimate = managed && this.getSetting('integratedEnergy') === true;
      const at = estimate ? performance.now() : null;
      if (!this.getAvailable()) {
        this.energySample = null;
        await this.setAvailable();
        if (!current()) return;
      }

      /* data */
      const read = did => {
        if (!managed) return result.find(item => item?.did === did);
        const { siid, piid } = this.deviceProperties.get_properties.find(item => item.did === did);
        return result.find(item => item?.siid === siid && item.piid === piid && item.code === 0 && item.value != null);
      };
      const onoff = read('power');
      const measure_power = read('measure_power');
      const child_lock = read('child_lock');
      const led = read('light');

      /* capabilities */
      if (!onoff) throw new Error('Missing plug power state');
      await this.updateCapabilityValue("onoff", onoff.value);
      if (!current()) return;
      if (managed) {
        const value = measure_power?.value;
        const watts = Number.isInteger(value) && value >= 0 && value <= 5000 ? value : null;
        if (watts !== null) await this.updateCapabilityValue("measure_power", watts);
        await this.queueMeter(() => this.syncEnergy(watts, at, connection, current))
          .catch(error => this.error('Could not save or publish estimated energy', error));
      } else {
        await this.updateCapabilityValue("meter_power", read('meter_power').value / 1000);
        if (!current()) return;
        await this.updateCapabilityValue("measure_power", measure_power.value);
      }

      /* settings */
      if (current() && led) await this.updateSettingValue("led", led.value);
      if (current() && child_lock) await this.updateSettingValue("childLock", child_lock.value);

    } catch (error) {
      if (!current()) return;
      this.energySample = null;
      this.homey.clearInterval(this.pollingInterval);
      this.pollingInterval = null;

      if (this.getAvailable()) {
        this.setUnavailable(this.homey.__('device.unreachable') + error.message).catch(error => { this.error(error) });
      }

      this.recreateTimeout = this.homey.setTimeout(() => { this.createDevice(); }, 60000);

      this.error(error.message);
    } finally {
      if (this.pollingConnection === connection) this.pollingConnection = null;
    }
  }

}

module.exports = CucoPlugDevice;
