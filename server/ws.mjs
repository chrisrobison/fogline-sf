// Just enough of RFC 6455 for this game: text messages, ping and close. No dependencies.
import { createHash } from 'node:crypto';

export function accept(req, socket, { maxIn = 4096 } = {}) {
  const key = req.headers['sec-websocket-key'];
  if (!key || req.headers.upgrade?.toLowerCase() !== 'websocket' || req.headers['sec-websocket-version'] !== '13') { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return null; }
  const sum = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${sum}\r\n\r\n`); socket.setNoDelay(true);

  let buf = Buffer.alloc(0), parts = [], size = 0, open = true, heard = Date.now();
  const frame = (op, data) => {
    if (!open) return; const n = data.length, head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.alloc(10);
    if (n >= 65536) { head[0] = 0x80 | op; head[1] = 127; head.writeBigUInt64BE(BigInt(n), 2); }
    socket.cork(); socket.write(head); socket.write(data); socket.uncork();
  };
  const ws = {
    onmessage: null, onclose: null,
    send: text => frame(1, Buffer.from(text)),
    /** Bytes still waiting to leave: how far behind this connection is. */
    get backlog() { return socket.writableLength; },
    close(code = 1000) { if (!open) return; frame(8, Buffer.from([code >> 8, code & 255])); end(); socket.end(); setTimeout(() => socket.destroy(), 1000).unref(); },
  };
  const beat = setInterval(() => { if (Date.now() - heard > 30000) { end(); socket.destroy(); } else frame(9, Buffer.alloc(0)); }, 10000); beat.unref();
  const end = () => { if (!open) return; open = false; clearInterval(beat); ws.onclose?.(); };

  socket.on('data', chunk => {
    heard = Date.now(); buf = Buffer.concat([buf, chunk]);
    while (open && buf.length >= 2) {
      const fin = buf[0] & 0x80, op = buf[0] & 0x0f, masked = buf[1] & 0x80; let n = buf[1] & 0x7f, at = 2;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; } else if (n === 127) return ws.close(1009);
      if (!masked || buf[0] & 0x70) return ws.close(1002); if (n > maxIn || size + n > maxIn) return ws.close(1009);
      if (buf.length < at + 4 + n) return;
      const mask = buf.subarray(at, at + 4), data = Buffer.from(buf.subarray(at + 4, at + 4 + n)); for (let i = 0; i < n; i++) data[i] ^= mask[i & 3]; buf = buf.subarray(at + 4 + n);
      if (op === 8) return ws.close(); if (op === 9) { frame(10, data); continue; } if (op === 10) continue; if (op !== 1 && op !== 0) return ws.close(1003);
      parts.push(data); size += n; if (!fin) continue;
      const text = Buffer.concat(parts).toString(); parts = []; size = 0; ws.onmessage?.(text);
    }
  });
  socket.on('error', end); socket.on('close', end);
  return ws;
}
