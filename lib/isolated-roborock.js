'use strict';

const Vacuum = require('miio/lib/devices/vacuum');
const { openIsolatedMiioTransport } = require('./isolated-miio');

const LATE_HANDSHAKE_WINDOW_MS = 500;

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
      messageFilter: (message) => stage === 'ready' || (message.length === 32
        && message.readUInt32BE(8) !== 0 && message.readUInt32BE(8) !== 0xffffffff),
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

module.exports = { openRoborockConnection };
