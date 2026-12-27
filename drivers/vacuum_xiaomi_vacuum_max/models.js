'use strict';

const M40 = require('../../lib/vacuum-xiaomi-m40.js');

module.exports = Object.freeze({
    [M40.MODEL]: 'properties_d110ch',
    'xiaomi.vacuum.d109gl': 'properties_d109gl',
    'xiaomi.vacuum.d102gl': 'properties_d109gl', // unchanged — you said it’s flawless
    'xiaomi.vacuum.ov43gb': 'properties_ov43gb',
    'xiaomi.vacuum.ov21gl': 'properties_ov21gl',
    'xiaomi.vacuum.d101': 'properties_d101',
    'xiaomi.vacuum.d101gl': 'properties_d101',
    'xiaomi.vacuum.ov51gl': 'properties_d101',
    'xiaomi.vacuum.ov71gl': 'properties_d101',
    'xiaomi.vacuum.c102gl': 'properties_c102gl', // X20 / X20+ specific minimal + room action change
    'xiaomi.vacuum.b108gl': 'properties_b108gl',
    'xiaomi.vacuum.c108': 'properties_c108'
});
