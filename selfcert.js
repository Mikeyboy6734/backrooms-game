// =============================================================
//  selfcert.js — makes a "self-signed" HTTPS certificate with plain
//  Node.js (no OpenSSL needed). VR headsets only allow WebXR on
//  https:// pages, so the server also runs an https copy of the game.
//
//  The certificate is saved in the .cert folder and made again when
//  your computer's network address changes (or after ~1 year).
//  Browsers will say "Not secure / Your connection is not private" —
//  that's normal for a game on your own Wi-Fi: tap Advanced → Proceed.
// =============================================================
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// ---- tiny DER (ASN.1) writer ----
function len(n) {
  if (n < 128) return Buffer.from([n]);
  const bytes = [];
  while (n > 0) { bytes.unshift(n & 0xff); n >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const tlv = (tag, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), len(body.length), body]); };
const seq = (...p) => tlv(0x30, ...p);
const set = (...p) => tlv(0x31, ...p);
const int = (buf) => tlv(0x02, buf[0] & 0x80 ? Buffer.concat([Buffer.from([0]), buf]) : buf);
const nul = () => Buffer.from([0x05, 0x00]);
const octets = (b) => tlv(0x04, b);
const bits = (b) => tlv(0x03, Buffer.from([0]), b);
const utf8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));
const bool = (v) => Buffer.from([0x01, 0x01, v ? 0xff : 0x00]);
function oid(str) {
  const p = str.split('.').map(Number);
  const out = [p[0] * 40 + p[1]];
  for (const v of p.slice(2)) {
    const b = [v & 0x7f];
    let x = Math.floor(v / 128);
    while (x > 0) { b.unshift((x & 0x7f) | 0x80); x = Math.floor(x / 128); }
    out.push(...b);
  }
  return tlv(0x06, Buffer.from(out));
}
function time(d) {
  const z = (n) => String(n).padStart(2, '0');
  const y = d.getUTCFullYear();
  const s = `${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}${z(d.getUTCHours())}${z(d.getUTCMinutes())}${z(d.getUTCSeconds())}Z`;
  return y < 2050 ? tlv(0x17, Buffer.from(String(y).slice(2) + s)) : tlv(0x18, Buffer.from(String(y) + s));
}
function ipBytes(ip) {
  if (ip.includes(':')) {
    // IPv6: expand "::"
    const [a, b = ''] = ip.split('::');
    const A = a ? a.split(':') : [], B = b ? b.split(':') : [];
    const all = ip.includes('::') ? [...A, ...Array(8 - A.length - B.length).fill('0'), ...B] : A;
    return Buffer.from(all.flatMap((h) => { const v = parseInt(h || '0', 16); return [v >> 8, v & 0xff]; }));
  }
  return Buffer.from(ip.split('.').map(Number));
}

export function makeCert(ips, name = 'Backrooms Lost Signal (your computer)') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const sha256rsa = seq(oid('1.2.840.113549.1.1.11'), nul());
  const dn = seq(set(seq(oid('2.5.4.3'), utf8(name))));
  const now = Date.now();
  const notBefore = new Date(now - 24 * 3600e3), notAfter = new Date(now + 390 * 24 * 3600e3);
  const serial = crypto.randomBytes(16); serial[0] &= 0x7f;
  const names = [tlv(0x82, Buffer.from('localhost')), ...ips.map((ip) => tlv(0x87, ipBytes(ip)))];
  const exts = seq(
    seq(oid('2.5.29.17'), octets(seq(...names))),                                   // subjectAltName
    seq(oid('2.5.29.19'), bool(true), octets(seq())),                                // basicConstraints: not a CA
    seq(oid('2.5.29.15'), bool(true), octets(tlv(0x03, Buffer.from([5, 0xa0])))),     // keyUsage: signature + key encipherment
    seq(oid('2.5.29.37'), octets(seq(oid('1.3.6.1.5.5.7.3.1')))),                    // extKeyUsage: web server
  );
  const tbs = seq(
    tlv(0xa0, int(Buffer.from([2]))), int(serial), sha256rsa, dn,
    seq(time(notBefore), time(notAfter)), dn,
    publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, exts),
  );
  const sig = crypto.sign('sha256', tbs, privateKey);
  const der = seq(tbs, sha256rsa, bits(sig));
  const pem = (label, buf) => `-----BEGIN ${label}-----\n${buf.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END ${label}-----\n`;
  return {
    cert: pem('CERTIFICATE', der),
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    expires: notAfter.getTime(),
  };
}

// load the saved certificate, or make a new one if the network addresses changed / it's old
export function loadOrMakeCert(dir, ips) {
  const meta = path.join(dir, 'meta.json'), keyF = path.join(dir, 'key.pem'), certF = path.join(dir, 'cert.pem');
  const want = [...new Set(['127.0.0.1', ...ips])].sort();
  try {
    const m = JSON.parse(fs.readFileSync(meta, 'utf8'));
    if (JSON.stringify(m.ips) === JSON.stringify(want) && m.expires - Date.now() > 7 * 24 * 3600e3) {
      return { key: fs.readFileSync(keyF, 'utf8'), cert: fs.readFileSync(certF, 'utf8') };
    }
  } catch { /* none saved yet */ }
  const c = makeCert(want);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(keyF, c.key, { mode: 0o600 });
    fs.writeFileSync(certF, c.cert);
    fs.writeFileSync(meta, JSON.stringify({ ips: want, expires: c.expires }));
  } catch { /* read-only folder: just use it this time */ }
  return { key: c.key, cert: c.cert };
}
