'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const { once } = require('node:events');
const Vacuum = require('miio/lib/devices/vacuum');
const { openRoborockConnection, openPerCommandRoborockConnection } = require('../lib/isolated-roborock');

function decryptRequest(message, token) {
  const key = crypto.createHash('md5').update(token).digest();
  const iv = crypto.createHash('md5').update(Buffer.concat([key, token])).digest();
  const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv);
  return JSON.parse(Buffer.concat([decipher.update(message.subarray(32)), decipher.final()]).toString().replace(/\0+$/, ''));
}

function encryptedReply(request, result, token) {
  const key = crypto.createHash('md5').update(token).digest();
  const iv = crypto.createHash('md5').update(Buffer.concat([key, token])).digest();
  const cipher = crypto.createCipheriv('aes-128-cbc', key, iv);
  const payload = Buffer.concat([cipher.update(JSON.stringify({ id: request.id, result })), cipher.final()]);
  const header = Buffer.alloc(32);
  header.writeUInt16BE(0x2131, 0);
  header.writeUInt16BE(32 + payload.length, 2);
  header.writeUInt32BE(1234, 8);
  header.writeUInt32BE(100, 12);
  crypto.createHash('md5').update(header.subarray(0, 16)).update(token).update(payload).digest().copy(header, 16);
  return Buffer.concat([header, payload]);
}

test('isolated Roborock client handshakes afresh, executes direct calls and closes cleanly', async (t) => {
  const token = Buffer.from('0123456789abcdef0123456789abcdef', 'hex');
  const server = dgram.createSocket('udp4');
  const methods = [];
  let handshakes = 0;
  let retryStatus = false;
  let retryStatusAttempts = 0;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.bind(0, '127.0.0.1', resolve);
    });
  } catch (error) {
    server.close();
    if (error.code === 'EADDRINUSE') return t.skip('Local UDP fixture port is in use');
    throw error;
  }

  server.on('message', (message, peer) => {
    if (message.length === 32) {
      handshakes++;
      const reply = Buffer.alloc(32, 0xff);
      reply.writeUInt16BE(0x2131, 0);
      reply.writeUInt16BE(32, 2);
      reply.writeUInt32BE(1234, 8);
      reply.writeUInt32BE(100, 12);
      server.send(reply, peer.port, peer.address);
      return;
    }

    let request;
    try {
      request = decryptRequest(message, token);
    } catch (_) {
      return;
    }
    methods.push(request.method);
    if (request.method === 'app_start') return;
    if (request.method === 'get_status' && retryStatus && ++retryStatusAttempts === 1) return;
    const result = request.method === 'get_status'
      ? [{ state: 8, battery: 77 }]
      : { model: 'roborock.vacuum.s5' };
    server.send(encryptedReply(request, result, token), peer.port, peer.address);
  });

  let first;
  let second;
  try {
    const port = server.address().port;
    first = await openRoborockConnection({
      address: '127.0.0.1', token: token.toString('hex'), model: 'roborock.vacuum.s5', port
    });
    assert.ok(first instanceof Vacuum);
    assert.deepEqual(await first.call('get_status'), [{ state: 8, battery: 77 }]);
    await assert.rejects(first.activateCleaning(), { code: 'timeout' });
    await first.destroy();
    await first.destroy();

    second = await openRoborockConnection({
      address: '127.0.0.1', token: token.toString('hex'), model: 'roborock.vacuum.s5', port
    });
    assert.deepEqual(await second.call('get_status'), [{ state: 8, battery: 77 }]);
    retryStatus = true;
    assert.deepEqual(await second.call('get_status', [], { retries: 2 }), [{ state: 8, battery: 77 }]);
    assert.equal(handshakes, 2);
    assert.equal(methods.filter((method) => method === 'app_start').length, 1);
    assert.deepEqual(methods, ['get_status', 'app_start', 'get_status', 'get_status', 'get_status']);
  } finally {
    if (first) await first.destroy();
    if (second) await second.destroy();
    server.close();
  }
});

test('isolated handshake diagnostics distinguish rejected datagrams from a late hello', async () => {
  const server = dgram.createSocket('udp4');
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.bind(0, '127.0.0.1', resolve);
    });
    let requests = 0;
    server.on('message', (message, peer) => {
      requests++;
      assert.equal(message.length, 32);
      server.send(Buffer.alloc(10), peer.port, peer.address);
      const lateHello = Buffer.alloc(32, 0xff);
      lateHello.writeUInt32BE(0x21310020, 0);
      lateHello.writeUInt32BE(1234, 8);
      lateHello.writeUInt32BE(100, 12);
      setTimeout(() => server.send(lateHello, peer.port, peer.address), 2150);
    });
    const reports = [];
    await assert.rejects(openRoborockConnection({
      address: '127.0.0.1',
      token: '01'.repeat(16),
      model: 'roborock.vacuum.a65',
      port: server.address().port,
      reportHandshake: (report) => reports.push(report),
    }), { code: 'timeout' });
    assert.equal(requests, 1);
    assert.equal(reports.length, 1);
    assert.match(reports[0], /^timeout, reply=late, reply_ms=\d+, rejected_datagrams=1, send_callback=ok,/);
  } finally {
    server.close();
  }
});

test('per-command Roborock keeps its clock and IDs across sockets and never replays a write', async (t) => {
  const token = Buffer.alloc(16, 1);
  const server = dgram.createSocket('udp4');
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.bind(0, '127.0.0.1', resolve);
  });
  const socketClosures = [];
  const createSocket = dgram.createSocket;
  t.mock.method(dgram, 'createSocket', (...args) => {
    const socket = createSocket(...args);
    socketClosures.push(once(socket, 'close'));
    return socket;
  });
  const requests = [];
  const reports = [];
  const status = [{ state: 8, battery: 77 }];
  let dropStatus = false;
  let dropHelloAfterStatusFailure = false;
  let dropHello = false;
  server.on('message', (message, peer) => {
    if (message.length === 32) {
      const reply = Buffer.alloc(32, 0xff);
      reply.writeUInt32BE(0x21310020, 0);
      reply.writeUInt32BE(1234, 8);
      reply.writeUInt32BE(100, 12);
      requests.push({ method: 'hello', port: peer.port });
      if (dropHello) return;
      server.send(reply, peer.port, peer.address);
      return;
    }
    assert.equal(message.readUInt32BE(8), 1234);
    const request = decryptRequest(message, token);
    requests.push({ ...request, port: peer.port });
    if (request.method === 'app_start') return;
    if (dropStatus) {
      dropStatus = false;
      if (dropHelloAfterStatusFailure) dropHello = true;
      return;
    }
    server.send(encryptedReply(request, status, token), peer.port, peer.address);
  });

  let connection;
  try {
    connection = await openPerCommandRoborockConnection({
      address: '127.0.0.1', token: token.toString('hex'), model: 'roborock.vacuum.a65',
      port: server.address().port,
      report: message => reports.push(message),
    });
    const read = () => connection.call('get_status', [], { retries: 2 });
    assert.deepEqual(await Promise.all([read(), read()]), [status, status]);
    connection.handle.api.lastHandshake -= 120_000;
    assert.deepEqual(await read(), status);
    assert.ok(!reports.some(line => line.includes('get_status comparison')));
    dropStatus = true;
    assert.deepEqual(await read(), status);
    assert.match(reports.at(-1), /comparison: first \[session=cached, previous_hello_age_ms=\d+, hello=not_sent, get_status=timeout, elapsed_ms=\d+\]; retry \[session=fresh, hello=passed, get_status=valid_reply, elapsed_ms=\d+\]/);
    await assert.rejects(connection.call('app_start', [], { retries: 2 }), { code: 'timeout' });
    assert.deepEqual(await read(), status);
    dropStatus = true;
    dropHelloAfterStatusFailure = true;
    await assert.rejects(read(), { code: 'timeout' });
    assert.match(reports.at(-1), /first \[session=cached,.*get_status=timeout,.*\]; retry \[session=fresh, hello=timeout, get_status=not_sent, elapsed_ms=\d+\]/);
    await connection.destroy();
    await assert.rejects(read(), /Vacuum connection was stopped/);

    assert.deepEqual(requests.map(({ method }) => method), [
      'hello', 'get_status', 'get_status',
      'hello', 'get_status',
      'get_status', 'hello', 'get_status',
      'app_start', 'hello', 'get_status', 'get_status', 'hello',
    ]);
    assert.deepEqual(requests.filter(request => request.id).map(request => request.id), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.equal(socketClosures.length, requests.length);
    await Promise.all(socketClosures);
  } finally {
    if (connection) await connection.destroy();
    server.close();
  }
});
