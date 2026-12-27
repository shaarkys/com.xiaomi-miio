'use strict';

const Driver = require('../wifi_driver.js');

class XiaomiVacuumMiotDriver extends Driver {
    acceptsPairingModel(model) {
        return model.startsWith('xiaomi.vacuum.');
    }
}

module.exports = XiaomiVacuumMiotDriver;