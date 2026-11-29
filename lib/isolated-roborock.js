'use strict';

const Vacuum = require('miio/lib/devices/vacuum');
const DeviceInfo = require('miio/lib/device_info');
const { openIsolatedMiioTransport } = require('./isolated-miio');

const LATE_HANDSHAKE_WINDOW_MS = 500;
const HANDSHAKE_MAX_AGE_MS = 120_000;

function isRoborockHello(message) {
  return message.length === 32 && message.readUInt32BE(8) !== 0 && message.readUInt32BE(8) !== 0xffffffff;
}

class IsolatedRoborock extends Vacuum {
  internalPoll() {
    // Preserve the superclass init lifecycle without its initial or recurring
    // background I/O. Homey owns the recovery polling schedule.
    return Promise.resolve();
  }

  call(method, args = [], options = {}) {
    // Do not run the Vacuum wrapper's delayed status/consumable refresh. A
    // timed-out command is ambiguous, so writes are never replayed. The
    // driver deliberately requests a second get_status attempt for regular
    // recovery polls and that bounded read retry remains available.
    const retries = method === 'get_status' && options.retries === 2 ? 2 : 1;
    return this.handle.api.call(method, args, { ...options, retries });
  }
}

// One DeviceInfo keeps the miIO clock and request IDs while each exchange owns its UDP socket.
class PerCommandRoborockApi extends DeviceInfo {
  constructor({ address, token, model, port, report }) {
    super(null, null, address, port);
    this.packet.token = Buffer.from(token, 'hex');
    this.model = model;
    this.report = report;
    this.queue = Promise.resolve();
    this.lastHandshake = null;
  }

  async exchange(method, run, messageFilter) {
    const start = Date.now();
    let transport;
    let sendError;
    try {
      transport = await openIsolatedMiioTransport({
        address: this.address, port: this.port, info: this, messageFilter,
        onSend: error => { sendError = error; },
      });
      this.transport = transport;
      if (this.closed) throw new Error('Vacuum connection was stopped');
      return await run();
    } catch (error) {
      const code = transport?.socketError?.code || sendError?.code;
      const operation = transport ? method : `${method} socket setup`;
      this.report?.(`${operation} failed after ${Date.now() - start}ms: ${error.message}${code ? ` (UDP ${code})` : ''}`);
      throw error;
    } finally {
      transport?.close();
      this.transport = null;
      this.parent = null;
    }
  }

  async refreshHandshake() {
    // A regular reply also updates this field in miio. Expire it only for an explicit hello.
    this.packet._serverStampTime = 0;
    await this.exchange('handshake', () => super.handshake(), isRoborockHello);
    this.lastHandshake = Date.now();
    this.report?.('handshake confirmed on a fresh UDP socket');
  }

  call(method, args, options = {}) {
    const result = this.queue.then(async () => {
      const attempts = method === 'get_status' && options.retries === 2 ? 2 : 1;
      for (let attempt = 1; attempt <= attempts; attempt++) {
        if (this.closed) throw new Error('Vacuum connection was stopped');
        try {
          if (this.lastHandshake === null || Date.now() - this.lastHandshake >= HANDSHAKE_MAX_AGE_MS
            || this.packet.needsHandshake) {
            await this.refreshHandshake();
          }
          return await this.exchange(method, () => super.call(method, args, { ...options, retries: 1 }),
            message => message.length > 32 && message.readUInt32BE(8) === this.id);
        } catch (error) {
          if (error.code !== 'timeout') throw error;
          this.lastHandshake = null;
          if (attempt === attempts) throw error;
        }
      }
    });
    this.queue = result.catch(() => {});
    return result;
  }

  close() {
    this.closed = true;
    this.transport?.close();
  }
}

class PerCommandRoborock extends IsolatedRoborock {
  async destroy() {
    this.handle.api.close();
    return super.destroy();
  }
}

async function openPerCommandRoborockConnection(options) {
  const api = new PerCommandRoborockApi(options);
  try {
    await api.refreshHandshake();
    const device = new PerCommandRoborock({ api, ref: { release: () => api.close() } });
    await device.init();
    return device;
  } catch (error) {
    api.close();
    throw error;
  }
}

/**
 * Open a fresh, typed Roborock client on a private UDP socket.
 *
 * This is intentionally not miio.device(): the latter reuses miio's global
 * network and starts a polling loop that can race Homey's own recovery poll.
 */
async function openRoborockConnection({ address, token, model, port, reportHandshake }) {
  let transport;
  let stage = 'socket';
  let handshakeStart;
  let firstReplyMs;
  let rejectedDatagrams = 0;
  let sendResult = 'pending';
  try {
    transport = await openIsolatedMiioTransport({
      address,
      token,
      port,
      messageFilter: (message) => stage === 'ready' || isRoborockHello(message),
      onSend: reportHandshake ? (error) => {
        if (stage === 'handshake' || stage === 'late') sendResult = error ? 'error' : 'ok';
      } : undefined,
      onDatagram: reportHandshake ? (accepted) => {
        if (stage !== 'handshake' && stage !== 'late') return;
        if (accepted) firstReplyMs ??= Date.now() - handshakeStart;
        else rejectedDatagrams++;
      } : undefined
    });
    transport.info.model = model;
    stage = 'handshake';
    handshakeStart = Date.now();
    await transport.info.handshake();
    stage = 'ready';
    reportHandshake?.(`ok, send_callback=${sendResult}, reply_ms=${firstReplyMs ?? 'unknown'}, rejected_datagrams=${rejectedDatagrams}`);

    const device = new IsolatedRoborock({
      api: transport.info,
      ref: { release: transport.close }
    });
    await device.init();
    return device;
  } catch (error) {
    try {
      if (reportHandshake && stage === 'handshake' && error.code === 'timeout') {
        // Observe late datagrams on the failed socket without retrying or sending a command.
        const receivedBeforeTimeout = firstReplyMs !== undefined;
        stage = 'late';
        await new Promise(resolve => setTimeout(resolve, LATE_HANDSHAKE_WINDOW_MS));
        const reply = receivedBeforeTimeout ? 'received before timeout'
          : firstReplyMs !== undefined ? 'late' : 'none observed';
        const socketError = transport.socketError?.code;
        const socketStatus = typeof socketError === 'string' && /^E[A-Z0-9_]+$/.test(socketError)
          ? `, socket_error=${socketError}` : '';
        reportHandshake(`timeout, reply=${reply}, reply_ms=${firstReplyMs ?? 'none'}, rejected_datagrams=${rejectedDatagrams}, send_callback=${sendResult}, observation_ms=${Date.now() - handshakeStart}${socketStatus}`);
      } else if (stage === 'socket') {
        reportHandshake?.('UDP socket setup failed before handshake');
      }
    } finally {
      if (transport) transport.close();
    }
    throw error;
  }
}

module.exports = { openRoborockConnection, openPerCommandRoborockConnection, PerCommandRoborock };
