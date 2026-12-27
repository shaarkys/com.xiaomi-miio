'use strict';

const Driver = require('../wifi_driver.js');
const mapping = require('./models.js');
const H40 = require('../../lib/vacuum-xiaomi-h40.js');

const BASE_STATION_STATUS_CAPABILITY = 'vacuum_xiaomi_base_station_status';
const OV21GL_CONSUMABLE_LIFE_CAPABILITIES = Object.freeze([
    'vacuum_xiaomi_mop_life_level',
    'vacuum_xiaomi_dust_bag_left_level'
]);
const BASE_STATION_STATUS_MODELS = Object.freeze([
    'xiaomi.vacuum.d110ch',
    'xiaomi.vacuum.d109gl',
    'xiaomi.vacuum.d102gl',
    'xiaomi.vacuum.ov43gb',
    'xiaomi.vacuum.ov21gl',
    'xiaomi.vacuum.ov51gl',
    'xiaomi.vacuum.c102gl'
]);

class XiaomiVacuumMiotDriver extends Driver {
    acceptsPairingModel(model) {
        return Object.hasOwn(mapping, model);
    }

    getPairingCapabilities(model) {
        const manifestCapabilities = this.manifest && this.manifest.capabilities;
        if (!Array.isArray(manifestCapabilities)) return undefined;

        const capabilities = manifestCapabilities.filter((capability) =>
            (capability !== BASE_STATION_STATUS_CAPABILITY || BASE_STATION_STATUS_MODELS.includes(model))
            && (!OV21GL_CONSUMABLE_LIFE_CAPABILITIES.includes(capability) || model === 'xiaomi.vacuum.ov21gl' || model === H40.MODEL)
            && (!H40.ONLY_H40_CAPABILITIES.includes(capability) || model === H40.MODEL)
            && (model !== 'xiaomi.vacuum.d110ch' || !['vacuum_xiaomi_path_mode_max', 'vacuum_xiaomi_carpet_mode_max'].includes(capability))
        );
        return model === H40.MODEL ? H40.orderSensorCapabilities(capabilities) : capabilities;
    }
}

module.exports = XiaomiVacuumMiotDriver;
