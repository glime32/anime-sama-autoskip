#!/usr/bin/env node
/**
 * Pure-Node zero-dependency CRX3 Extension Packer & update.xml Generator.
 * Implements standard ZIP (DEFLATE via node:zlib) + Chromium crx3.proto wire format (RSA-SHA256).
 * Zero external tools required (works on CachyOS, Ubuntu CI, macOS, Windows).
 *
 * Usage:
 *   node scripts/pack-crx3.mjs --key /path/to/extension.pem --out dist --repo glime32/anime-sama-autoskip
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i].startsWith('--') && i + 1 < argv.length) {
      out[argv[i].slice(2)] = argv[++i];
    }
  }
  return out;
}

// Standard IEEE 802.3 CRC-32 table
const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function collectFiles(rootDir, entries) {
  const files = [];
  function walk(relPath) {
    const abs = path.join(rootDir, relPath);
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(abs).sort()) {
        walk(path.posix.join(relPath, name));
      }
    } else if (stat.isFile()) {
      files.push({ relPath, absPath: abs });
    }
  }
  for (const e of entries) {
    if (fs.existsSync(path.join(rootDir, e))) walk(e);
  }
  return files;
}

function createZipBuffer(rootDir, includeEntries) {
  const files = collectFiles(rootDir, includeEntries);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const f of files) {
    const raw = fs.readFileSync(f.absPath);
    const compressed = zlib.deflateRawSync(raw, { level: 9 });
    const nameBuf = Buffer.from(f.relPath, 'utf8');
    const crc = crc32(raw);

    // Local file header (30 bytes + filename)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // Signature
    lfh.writeUInt16LE(20, 4);         // Version needed (2.0)
    lfh.writeUInt16LE(0x0800, 6);     // UTF-8 flag
    lfh.writeUInt16LE(8, 8);          // Compression method: DEFLATE
    lfh.writeUInt16LE(0, 10);         // Mod time
    lfh.writeUInt16LE(0x5421, 12);    // Mod date (deterministic)
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compressed.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, compressed);

    // Central directory header (46 bytes + filename)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(8, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0x5421, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compressed.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function encodeVarint(value) {
  const bytes = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  bytes.push(v);
  return Buffer.from(bytes);
}

function encodeLenDelimited(fieldNumber, payloadBuf) {
  const tag = encodeVarint((fieldNumber << 3) | 2);
  const len = encodeVarint(payloadBuf.length);
  return Buffer.concat([tag, len, payloadBuf]);
}

function deriveExtensionId(pubKeyDer) {
  const digest = crypto.createHash('sha256').update(pubKeyDer).digest();
  const crxId = digest.subarray(0, 16);
  let id = '';
  for (let i = 0; i < 16; i++) {
    id += String.fromCharCode(97 + ((crxId[i] >> 4) & 0xf));
    id += String.fromCharCode(97 + (crxId[i] & 0xf));
  }
  return { id, crxId };
}

function buildCrx3(zipBytes, privateKeyPem) {
  const privateKey = crypto.createPrivateKey(privateKeyPem);
  const pubKeyDer = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const { id, crxId } = deriveExtensionId(pubKeyDer);

  const signedHeaderData = encodeLenDelimited(1, crxId);
  const prefix = Buffer.from('CRX3 SignedData\0', 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32LE(signedHeaderData.length, 0);

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(prefix);
  signer.update(lenBuf);
  signer.update(signedHeaderData);
  signer.update(zipBytes);
  const signature = signer.sign(privateKey);

  const proof = Buffer.concat([
    encodeLenDelimited(1, pubKeyDer),
    encodeLenDelimited(2, signature)
  ]);

  const header = Buffer.concat([
    encodeLenDelimited(2, proof),
    encodeLenDelimited(10000, signedHeaderData)
  ]);

  const preamble = Buffer.alloc(12);
  preamble.write('Cr24', 0, 'ascii');
  preamble.writeUInt32LE(3, 4);
  preamble.writeUInt32LE(header.length, 8);

  return {
    extensionId: id,
    crxBytes: Buffer.concat([preamble, header, zipBytes])
  };
}

function main() {
  const args = parseArgs(process.argv);
  const rootDir = path.resolve(args.root || process.cwd());
  const outDir = path.resolve(args.out || path.join(rootDir, 'dist'));
  const repo = args.repo || 'glime32/anime-sama-autoskip';

  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  const version = manifest.version;
  const tag = args.tag || `v${version}`;

  let pem = null;
  if (args.key && fs.existsSync(args.key)) {
    pem = fs.readFileSync(args.key, 'utf8');
  } else if (process.env.CRX_PRIVATE_KEY) {
    pem = process.env.CRX_PRIVATE_KEY;
  } else {
    throw new Error('Missing --key <path> or CRX_PRIVATE_KEY env var');
  }

  fs.mkdirSync(outDir, { recursive: true });
  const zipPath = path.join(outDir, 'anime-sama-autoskip.zip');
  const crxPath = path.join(outDir, 'anime-sama-autoskip.crx');
  const xmlPath = path.join(outDir, 'update.xml');

  const zipBytes = createZipBuffer(rootDir, ['manifest.json', 'icons', 'src', 'README.md']);
  fs.writeFileSync(zipPath, zipBytes);

  const { extensionId, crxBytes } = buildCrx3(zipBytes, pem);
  fs.writeFileSync(crxPath, crxBytes);

  const codebaseUrl = `https://github.com/${repo}/releases/download/${tag}/anime-sama-autoskip.crx`;
  const updateXml = [
    "<?xml version='1.0' encoding='UTF-8'?>",
    "<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>",
    `  <app appid='${extensionId}'>`,
    `    <updatecheck codebase='${codebaseUrl}' version='${version}' />`,
    '  </app>',
    '</gupdate>',
    ''
  ].join('\n');
  fs.writeFileSync(xmlPath, updateXml, 'utf8');

  console.log(
    JSON.stringify(
      {
        version,
        tag,
        extensionId,
        zipBytes: zipBytes.length,
        crxBytes: crxBytes.length,
        crxPath,
        xmlPath
      },
      null,
      2
    )
  );
}

main();
