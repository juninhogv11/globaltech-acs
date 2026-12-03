"use strict";
// Cliente SNMP v2c mínimo (GET, SET e WALK por GETNEXT) sobre UDP, sem dependências.
const dgram = require("dgram");

// ---------- BER ----------
function encLen(n) {
  if (n < 0x80) return Buffer.from([n]);
  const b = [];
  while (n > 0) { b.unshift(n & 0xff); n >>= 8; }
  return Buffer.from([0x80 | b.length, ...b]);
}
const tlv = (tag, body) => Buffer.concat([Buffer.from([tag]), encLen(body.length), body]);
function encInt(n) {
  const b = [];
  do { b.unshift(n & 0xff); n = Math.floor(n / 256); } while (n > 0);
  if (b[0] & 0x80) b.unshift(0);
  return tlv(0x02, Buffer.from(b));
}
function encOid(oid) {
  const p = oid.replace(/^\./, "").split(".").map(Number);
  const out = [40 * p[0] + p[1]];
  for (const n of p.slice(2)) {
    const s = [n & 0x7f];
    let v = Math.floor(n / 128);
    while (v > 0) { s.unshift((v & 0x7f) | 0x80); v = Math.floor(v / 128); }
    out.push(...s);
  }
  return tlv(0x06, Buffer.from(out));
}

function decode(buf, pos = 0) {
  const tag = buf[pos];
  let len = buf[pos + 1];
  let off = pos + 2;
  if (len & 0x80) {
    const nb = len & 0x7f;
    len = 0;
    for (let i = 0; i < nb; i++) len = len * 256 + buf[off + i];
    off += nb;
  }
  return { tag, start: off, end: off + len, next: off + len };
}
function children(buf, node) {
  const out = [];
  for (let p = node.start; p < node.end;) { const c = decode(buf, p); out.push(c); p = c.next; }
  return out;
}
function decOid(b) {
  const out = [Math.floor(b[0] / 40), b[0] % 40];
  let v = 0;
  for (let i = 1; i < b.length; i++) { v = v * 128 + (b[i] & 0x7f); if (!(b[i] & 0x80)) { out.push(v); v = 0; } }
  return out.join(".");
}
function decValue(buf, n) {
  const b = buf.subarray(n.start, n.end);
  switch (n.tag) {
    case 0x02: { let v = b.length && b[0] & 0x80 ? -1 : 0; for (const x of b) v = v * 256 + x; return v; }
    // Texto só quando os bytes são UTF-8 válido de ida e volta; senão hex (ex.: serial GPON "TPLG" + 4 bytes binários)
    case 0x04: { const s = b.toString("utf8"); return /^[\x09\x0a\x0d\x20-\x7e -￿]*$/.test(s) && !s.includes("�") && Buffer.from(s, "utf8").equals(b) ? s : b.toString("hex"); }
    case 0x05: return null;
    case 0x06: return decOid(b);
    case 0x40: return [...b].join(".");
    case 0x41: case 0x42: case 0x43: case 0x46: { let v = 0; for (const x of b) v = v * 256 + x; return v; }
    case 0x80: return { erro: "noSuchObject" };
    case 0x81: return { erro: "noSuchInstance" };
    case 0x82: return { erro: "endOfMibView" };
    default: return b.toString("hex");
  }
}

let reqId = Math.floor(Math.random() * 1e6);
// versao: 1 = v2c (padrão), 0 = v1
// GETBULK (0xa5): o 2º e o 3º inteiros são non-repeaters e max-repetitions
function request(pduTag, host, port, community, oids, timeout = 3000, tentativas = 2, versao = 1, maxRep = 0) {
  return new Promise((resolve, reject) => {
    const id = ++reqId % 2147483647;
    // SET: { oid, int } ou { oid, bytes: Buffer } (OctetString); GET/WALK: só o OID (valor NULL)
    const valor = (o) => typeof o === "string" ? Buffer.from([0x05, 0x00]) : o.bytes ? tlv(0x04, o.bytes) : encInt(o.int);
    const vbs = Buffer.concat(oids.map((o) => tlv(0x30, Buffer.concat([encOid(typeof o === "string" ? o : o.oid), valor(o)]))));
    const pdu = tlv(pduTag, Buffer.concat([encInt(id), encInt(0), encInt(maxRep), tlv(0x30, vbs)]));
    const msg = tlv(0x30, Buffer.concat([encInt(versao), tlv(0x04, Buffer.from(community)), pdu]));
    const sock = dgram.createSocket(host.includes(":") ? "udp6" : "udp4");
    let n = 0, timer;
    const fim = (err, val) => { clearTimeout(timer); try { sock.close(); } catch {} err ? reject(err) : resolve(val); };
    const enviar = () => {
      if (n++ >= tentativas) return fim(new Error(`SNMP sem resposta de ${host}:${port} (community errada, porta fechada ou SNMP desligado)`));
      sock.send(msg, port, host, (e) => e && fim(e));
      timer = setTimeout(enviar, timeout);
    };
    sock.on("message", (buf) => {
      try {
        const root = decode(buf, 0);
        const [, , pduN] = children(buf, root);
        const [idN, errN, , vbN] = children(buf, pduN);
        if (decValue(buf, idN) !== id) return;
        const errStatus = decValue(buf, errN);
        if (errStatus) return fim(new Error(`SNMP erro ${errStatus}${pduTag === 0xa3 ? ` (item ${decValue(buf, children(buf, pduN)[2])})` : ""}`));
        fim(null, children(buf, vbN).map((vb) => { const [o, v] = children(buf, vb); return { oid: decValue(buf, o), value: decValue(buf, v) }; }));
      } catch (e) { fim(new Error("resposta SNMP inválida: " + e.message)); }
    });
    sock.on("error", (e) => fim(e));
    enviar();
  });
}

const get = (h, p, c, oids, t, versao = 1) => request(0xa0, h, p, c, oids, t, 2, versao);
// SET numa tentativa só (repetir poderia aplicar duas vezes um createAndGo)
const set = (h, p, c, vbs, t = 5000, versao = 1) => request(0xa3, h, p, c, vbs, t, 1, versao);

// WALK por GETNEXT até sair da árvore (limite de linhas para não travar)
async function walk(h, p, c, base, max = 5000, versao = 1) {
  const out = [];
  let oid = base.replace(/^\./, "");
  while (out.length < max) {
    const [vb] = await request(0xa1, h, p, c, [oid], 3000, 2, versao);
    if (!vb || (vb.value && vb.value.erro) || !(vb.oid + ".").startsWith(base.replace(/^\./, "") + ".")) break;
    out.push(vb);
    oid = vb.oid;
  }
  return out;
}

// WALK com GETBULK (só v2c): até 30 linhas por pacote, muito mais leve para a OLT do que GETNEXT
async function bulkWalk(h, p, c, base, max = 50000, versao = 1, rep = 30) {
  if (versao !== 1) return walk(h, p, c, base, max, versao);
  const raiz = base.replace(/^\./, "") + ".";
  const out = [];
  let oid = base.replace(/^\./, "");
  while (out.length < max) {
    const vbs = await request(0xa5, h, p, c, [oid], 4000, 2, versao, rep);
    if (!vbs.length) break;
    for (const vb of vbs) {
      if ((vb.value && vb.value.erro) || !(vb.oid + ".").startsWith(raiz)) return out;
      out.push(vb);
    }
    oid = vbs[vbs.length - 1].oid;
  }
  return out;
}

module.exports = { get, set, walk, bulkWalk };
