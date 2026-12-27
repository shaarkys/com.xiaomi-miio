'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const dgram = require('node:dgram');
const crypto = require('node:crypto');
const { diagnoseConnection } = require('../lib/connection-diagnostic');
const Module = require('node:module');
const network = require('miio/lib/network');
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'homey') return { Device: class {} };
  return originalLoad.call(this, request, parent, isMain);
};
const MaxVacuum = require('../drivers/vacuum_xiaomi_vacuum_max/device');
Module._load = originalLoad;

test('diagnostic completes a handshake and encrypted info request against a local protocol fixture', async (t) => {
  const token = Buffer.from('0123456789abcdef0123456789abcdef', 'hex');
  const server = dgram.createSocket('udp4');
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.bind(54321, '127.0.0.1', resolve);
    });
  } catch (error) {
    server.close();
    if (error.code === 'EADDRINUSE') return t.skip('Local UDP fixture port is in use');
    throw error;
  }
  let dropNextInfo = false;
  server.on('message', (message, peer) => {
    if (message.length === 32) {
      const reply = Buffer.alloc(32, 0xff);
      reply.writeUInt16BE(0x2131, 0);
      reply.writeUInt16BE(32, 2);
      reply.writeUInt32BE(1234, 8);
      reply.writeUInt32BE(100, 12);
      server.send(reply, peer.port, peer.address);
      return;
    }
    const key = crypto.createHash('md5').update(token).digest();
    const iv = crypto.createHash('md5').update(Buffer.concat([key, token])).digest();
    let request;
    try {
      const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv);
      request = JSON.parse(Buffer.concat([decipher.update(message.subarray(32)), decipher.final()]).toString().replace(/\0+$/, ''));
    } catch (_) {
      return;
    }
    if (dropNextInfo) { dropNextInfo = false; return; }
    const cipher = crypto.createCipheriv('aes-128-cbc', key, iv);
    const result = request.method === 'miIO.info'
      ? { model: 'xiaomi.vacuum.c102gl' }
      : [{ siid: 2, piid: 1, code: 0, value: 4 }];
    const payload = Buffer.concat([cipher.update(JSON.stringify({ id: request.id, result })), cipher.final()]);
    const header = Buffer.alloc(32);
    header.writeUInt16BE(0x2131, 0);
    header.writeUInt16BE(32 + payload.length, 2);
    header.writeUInt32BE(1234, 8);
    header.writeUInt32BE(100, 12);
    crypto.createHash('md5').update(header.subarray(0, 16)).update(token).update(payload).digest().copy(header, 16);
    server.send(Buffer.concat([header, payload]), peer.port, peer.address);
  });
  try {
    assert.deepEqual(await diagnoseConnection('127.0.0.1', token.toString('hex')), {
      input: 'valid', handshake: 'passed', authentication: 'passed'
    });
    dropNextInfo = true;
    assert.deepEqual(await diagnoseConnection('127.0.0.1', token.toString('hex'), { identify: true }), {
      input: 'valid', handshake: 'passed', authentication: 'passed', model: 'xiaomi.vacuum.c102gl'
    });
    assert.deepEqual(await diagnoseConnection('127.0.0.1', 'ffffffffffffffffffffffffffffffff', { identify: true }), {
      input: 'valid', handshake: 'passed', authentication: 'no_response'
    });

    await t.test('MAX recovers when miio routes the same ID to its old address', async () => {
      const address = '127.0.0.1';
      let misrouted = 0;
      const previous = { address: '192.0.2.1', enriched: true, onMessage() { misrouted++; } };
      network.devices.set(1234, previous);
      const vacuum = Object.create(MaxVacuum.prototype);
      vacuum._nextConnectionSettings = { address, token: token.toString('hex') };
      vacuum.log = () => {};
      let device;
      try {
        device = await vacuum.openMiioConnection();
        assert.equal(misrouted, 1);
        assert.equal(network.devices.get(1234), previous);
        assert.equal(device.miioModel, 'xiaomi.vacuum.c102gl');
        assert.equal(device.handle.api.id, 1234);
        const status = await device.call('get_properties', [{ siid: 2, piid: 1 }], { retries: 1 });
        assert.deepEqual(status, [{ siid: 2, piid: 1, code: 0, value: 4 }]);
      } finally {
        if (device) await device.destroy();
        network.devices.delete(1234);
        network.addresses.delete(address);
      }
    });
  } finally {
    server.close();
  }
});
