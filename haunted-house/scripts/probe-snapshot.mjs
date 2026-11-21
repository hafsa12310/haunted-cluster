// Full-stack boot probe: connects to the Engine's Socket.IO stream and exits 0
// on the first `cluster:snapshot` event.
//
// Usage: node scripts/probe-snapshot.mjs <engine-url>
//
// Environment:
//   PROBE_TIMEOUT_MS  how long to wait for a snapshot, in milliseconds (default 30000).
//                     Overridable so tests do not have to wait the full 30 seconds.
import { io } from 'socket.io-client';

const DEFAULT_TIMEOUT_MS = 30000;

const url = process.argv[2];
if (!url) {
  console.error('Usage: node probe-snapshot.mjs <engine-url>');
  process.exit(2);
}

const parsedTimeout = Number(process.env.PROBE_TIMEOUT_MS);
const timeoutMs =
  Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_TIMEOUT_MS;

const socket = io(url, { transports: ['websocket'], reconnection: true });

function finish(code, message) {
  if (code === 0) {
    console.log(message);
  } else {
    console.error(message);
  }
  socket.close();
  process.exit(code);
}

const timer = setTimeout(() => {
  finish(1, `No cluster:snapshot received from ${url} within ${timeoutMs} ms`);
}, timeoutMs);

socket.on('connect_error', (err) => {
  console.error(`Connection error: ${err.message} (retrying until timeout)`);
});

socket.once('cluster:snapshot', () => {
  clearTimeout(timer);
  finish(0, `Received cluster:snapshot from ${url}`);
});
