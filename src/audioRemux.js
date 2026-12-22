'use strict';

// Zero-dependency WebM-Opus -> Ogg-Opus (RFC 7845 / RFC 6716) remuxer.
// Converts Chrome MediaRecorder audio/webm;codecs=opus blobs into native
// OggS + OpusHead + OpusTags streams accepted by WhatsApp Web PTT voice notes.

const crypto = require('crypto');

const OGG_CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let r = i << 24;
  for (let j = 0; j < 8; j++) {
    r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
  }
  OGG_CRC_TABLE[i] = r >>> 0;
}

function oggCrc32(buf) {
  let crc = 0;
  for (let i = 0; i < buf.length; i++) {
    crc = ((crc << 8) ^ OGG_CRC_TABLE[((crc >>> 24) ^ buf[i]) & 0xff]) >>> 0;
  }
  return crc >>> 0;
}

// ---------- EBML / WebM helpers ----------
function readVintId(buf, offset, end) {
  if (offset >= end) return null;
  const first = buf[offset];
  let len = 1;
  let mask = 0x80;
  while (len <= 4 && (first & mask) === 0) {
    len++;
    mask >>= 1;
  }
  if (len > 4 || offset + len > end) return null;
  let id = 0;
  for (let i = 0; i < len; i++) {
    id = id * 256 + buf[offset + i];
  }
  return { id, len };
}

function readVintSize(buf, offset, end) {
  if (offset >= end) return null;
  const first = buf[offset];
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && (first & mask) === 0) {
    len++;
    mask >>= 1;
  }
  if (len > 8 || offset + len > end) return null;
  let value = first & (mask - 1);
  let allOnes = value === mask - 1;
  for (let i = 1; i < len; i++) {
    const b = buf[offset + i];
    if (b !== 0xff) allOnes = false;
    value = value * 256 + b;
  }
  if (allOnes) return { value: -1, len, unknown: true };
  return { value, len, unknown: false };
}

function readUIntBE(buf, offset, len) {
  let val = 0;
  for (let i = 0; i < len; i++) val = val * 256 + buf[offset + i];
  return val;
}

function readFloatBE(buf, offset, len) {
  if (len === 4 && offset + 4 <= buf.length) return buf.readFloatBE(offset);
  if (len === 8 && offset + 8 <= buf.length) return buf.readDoubleBE(offset);
  return 0;
}

const CONTAINER_IDS = new Set([
  0x18538067, // Segment
  0x1654ae6b, // Tracks
  0xae,       // TrackEntry
  0xe1,       // Audio
  0x1f43b675, // Cluster
  0xa0,       // BlockGroup
]);

function extractBlockPackets(buf, start, end, opusTrackNumber) {
  const track = readVintSize(buf, start, end);
  if (!track) return [];
  const trackNum = track.value;
  if (opusTrackNumber !== null && trackNum !== opusTrackNumber) return [];

  let pos = start + track.len;
  // 2 bytes relative timecode + 1 byte flags
  if (pos + 3 > end) return [];
  const flags = buf[pos + 2];
  pos += 3;

  const lacing = (flags >> 1) & 0x03;
  if (lacing === 0) {
    return pos < end ? [buf.subarray(pos, end)] : [];
  }

  if (pos >= end) return [];
  const frameCount = buf[pos++] + 1;
  const sizes = [];

  if (lacing === 1) {
    // Xiph lacing
    for (let i = 0; i < frameCount - 1; i++) {
      let sz = 0;
      while (pos < end) {
        const b = buf[pos++];
        sz += b;
        if (b !== 255) break;
      }
      sizes.push(sz);
    }
  } else if (lacing === 2) {
    // Fixed-size lacing
    const rem = end - pos;
    const each = Math.floor(rem / frameCount);
    for (let i = 0; i < frameCount - 1; i++) sizes.push(each);
  } else if (lacing === 3) {
    // EBML lacing
    const firstSz = readVintSize(buf, pos, end);
    if (!firstSz || firstSz.unknown) return [];
    pos += firstSz.len;
    let prev = firstSz.value;
    sizes.push(prev);
    for (let i = 1; i < frameCount - 1; i++) {
      const deltaVint = readVintSize(buf, pos, end);
      if (!deltaVint || deltaVint.unknown) return [];
      pos += deltaVint.len;
      const bias = Math.pow(2, 7 * deltaVint.len - 1) - 1;
      prev += deltaVint.value - bias;
      if (prev < 0) return [];
      sizes.push(prev);
    }
  }

  const packets = [];
  for (const sz of sizes) {
    if (sz < 0 || pos + sz > end) return packets;
    if (sz > 0) packets.push(buf.subarray(pos, pos + sz));
    pos += sz;
  }
  if (pos < end) packets.push(buf.subarray(pos, end));
  return packets;
}

function parseWebmOpus(buf) {
  let opusTrackNumber = null;
  let codecPrivate = null;
  let channels = 1;
  let sampleRate = 48000;
  let currentTrack = null;
  const packets = [];

  function walk(start, end) {
    let pos = start;
    while (pos < end) {
      const idInfo = readVintId(buf, pos, end);
      if (!idInfo) break;
      const sizeInfo = readVintSize(buf, pos + idInfo.len, end);
      if (!sizeInfo) break;

      const headerLen = idInfo.len + sizeInfo.len;
      const dataStart = pos + headerLen;
      const dataEnd = sizeInfo.unknown ? end : Math.min(end, dataStart + sizeInfo.value);
      if (dataEnd < dataStart) break;

      const { id } = idInfo;
      if (CONTAINER_IDS.has(id)) {
        if (id === 0xae) {
          currentTrack = { number: null, codecId: '', codecPrivate: null, channels: 1, sampleRate: 48000 };
          walk(dataStart, dataEnd);
          if (currentTrack.codecId === 'A_OPUS') {
            opusTrackNumber = currentTrack.number;
            if (currentTrack.codecPrivate) codecPrivate = currentTrack.codecPrivate;
            channels = currentTrack.channels || 1;
            sampleRate = Math.round(currentTrack.sampleRate || 48000);
          }
          currentTrack = null;
        } else {
          walk(dataStart, dataEnd);
        }
      } else if (currentTrack) {
        if (id === 0xd7) {
          currentTrack.number = readUIntBE(buf, dataStart, dataEnd - dataStart);
        } else if (id === 0x86) {
          currentTrack.codecId = buf.subarray(dataStart, dataEnd).toString('ascii');
        } else if (id === 0x63a2) {
          currentTrack.codecPrivate = Buffer.from(buf.subarray(dataStart, dataEnd));
        } else if (id === 0x9f) {
          currentTrack.channels = readUIntBE(buf, dataStart, dataEnd - dataStart) || 1;
        } else if (id === 0xb5) {
          currentTrack.sampleRate = readFloatBE(buf, dataStart, dataEnd - dataStart) || 48000;
        }
      } else if (id === 0xa3 || id === 0xa1) {
        const extracted = extractBlockPackets(buf, dataStart, dataEnd, opusTrackNumber);
        for (const p of extracted) {
          if (p.length > 0) packets.push(p);
        }
      }

      if (dataEnd <= pos) break;
      pos = dataEnd;
    }
  }

  walk(0, buf.length);
  return { opusTrackNumber, codecPrivate, channels, sampleRate, packets };
}

// ---------- Opus packet duration (RFC 6716 Section 3.1) ----------
function opusFrameSamples(config) {
  if (config < 12) {
    // SILK-only
    return [480, 960, 1920, 2880][config & 0x03];
  }
  if (config < 16) {
    // Hybrid
    return [480, 960][config & 0x01];
  }
  // CELT-only
  return [120, 240, 480, 960][config & 0x03];
}

function opusPacketSamples(pkt) {
  if (!pkt || pkt.length < 1) return 960;
  const toc = pkt[0];
  const config = (toc >> 3) & 0x1f;
  const code = toc & 0x03;
  const perFrame = opusFrameSamples(config);
  if (code === 0) return perFrame;
  if (code === 1 || code === 2) return perFrame * 2;
  if (pkt.length < 2) return perFrame;
  const frameCount = pkt[1] & 0x3f;
  return perFrame * (frameCount > 0 ? frameCount : 1);
}

// ---------- Ogg page builder (RFC 3533 / RFC 7845) ----------
function buildOggPage(packets, { headerType = 0, granule = 0n, serial = 1, sequence = 0 }) {
  const lacing = [];
  let payloadSize = 0;
  for (const pkt of packets) {
    let rem = pkt.length;
    while (rem >= 255) {
      lacing.push(255);
      rem -= 255;
    }
    lacing.push(rem);
    payloadSize += pkt.length;
  }

  const page = Buffer.alloc(27 + lacing.length + payloadSize);
  page.write('OggS', 0, 'ascii');
  page[4] = 0; // version
  page[5] = headerType;
  page.writeBigUInt64LE(granule, 6);
  page.writeUInt32LE(serial >>> 0, 14);
  page.writeUInt32LE(sequence >>> 0, 18);
  page.writeUInt32LE(0, 22); // CRC placeholder
  page[26] = lacing.length;

  for (let i = 0; i < lacing.length; i++) page[27 + i] = lacing[i];
  let off = 27 + lacing.length;
  for (const pkt of packets) {
    Buffer.from(pkt).copy(page, off);
    off += pkt.length;
  }

  page.writeUInt32LE(oggCrc32(page), 22);
  return page;
}

function buildOpusHead(channels, sampleRate, preSkip = 312) {
  const head = Buffer.alloc(19);
  head.write('OpusHead', 0, 'ascii');
  head[8] = 1; // version
  head[9] = Math.min(2, Math.max(1, channels || 1));
  head.writeUInt16LE(preSkip, 10);
  head.writeUInt32LE((sampleRate || 48000) >>> 0, 12);
  head.writeInt16LE(0, 16); // output gain
  head[18] = 0; // channel mapping family 0
  return head;
}

function buildOpusTags(vendor = 'CentralZap24h') {
  const vBuf = Buffer.from(vendor, 'utf8');
  const tags = Buffer.alloc(8 + 4 + vBuf.length + 4);
  tags.write('OpusTags', 0, 'ascii');
  tags.writeUInt32LE(vBuf.length, 8);
  vBuf.copy(tags, 12);
  tags.writeUInt32LE(0, 12 + vBuf.length); // 0 user comments
  return tags;
}

function webmOpusToOggOpus(webmBuffer) {
  if (!Buffer.isBuffer(webmBuffer) || webmBuffer.length < 16) {
    throw new Error('Áudio WebM inválido ou vazio.');
  }

  const parsed = parseWebmOpus(webmBuffer);
  if (!parsed.packets.length) {
    throw new Error('Não foi possível extrair pacotes de áudio Opus da gravação.');
  }

  const opusHead =
    parsed.codecPrivate &&
    parsed.codecPrivate.length >= 19 &&
    parsed.codecPrivate.subarray(0, 8).toString('ascii') === 'OpusHead'
      ? parsed.codecPrivate
      : buildOpusHead(parsed.channels, parsed.sampleRate, 312);

  const preSkip = opusHead.readUInt16LE(10);
  const serial = crypto.randomBytes(4).readUInt32LE(0) || 1;
  const pages = [];
  let seq = 0;

  // Page 0: BOS OpusHead
  pages.push(buildOggPage([opusHead], { headerType: 0x02, granule: 0n, serial, sequence: seq++ }));
  // Page 1: OpusTags
  pages.push(buildOggPage([buildOpusTags('CentralZap24h')], { headerType: 0x00, granule: 0n, serial, sequence: seq++ }));

  let granule = BigInt(preSkip);
  let batch = [];
  let batchSegments = 0;

  for (let i = 0; i < parsed.packets.length; i++) {
    const pkt = parsed.packets[i];
    const segs = Math.floor(pkt.length / 255) + 1;
    if (batch.length > 0 && (batch.length >= 25 || batchSegments + segs > 240)) {
      pages.push(buildOggPage(batch, { headerType: 0x00, granule, serial, sequence: seq++ }));
      batch = [];
      batchSegments = 0;
    }
    batch.push(pkt);
    batchSegments += segs;
    granule += BigInt(opusPacketSamples(pkt));
  }

  if (batch.length > 0) {
    pages.push(buildOggPage(batch, { headerType: 0x04, granule, serial, sequence: seq++ }));
  }

  return Buffer.concat(pages);
}

function remuxAudioDataUrlToOgg(input) {
  const raw = String(input || '').trim();
  if (!raw) throw new Error('Áudio vazio.');

  let mime = 'audio/ogg';
  let b64 = raw;
  const match = raw.match(/^data:([^,]*),([\s\S]*)$/i);
  if (match) {
    const meta = match[1].replace(/\s+/g, '');
    const parts = meta.split(';').filter(Boolean);
    mime = (parts[0] || 'audio/ogg').toLowerCase();
    b64 = match[2];
  }

  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw new Error('Conteúdo de áudio inválido.');

  // Already an Ogg stream
  if (buf.length >= 4 && buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) {
    return {
      base64: `data:audio/ogg;base64,${buf.toString('base64')}`,
      mime: 'audio/ogg',
      filename: 'audio.ogg',
      remuxed: false,
    };
  }

  // EBML / WebM container -> remux Opus packets to native Ogg-Opus
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    const ogg = webmOpusToOggOpus(buf);
    return {
      base64: `data:audio/ogg;base64,${ogg.toString('base64')}`,
      mime: 'audio/ogg',
      filename: 'audio.ogg',
      remuxed: true,
    };
  }

  // Fallback: sanitize data URL header (remove spaces/codecs params so wa-js regex accepts it)
  const cleanMime = mime.split(';')[0].trim() || 'audio/ogg';
  return {
    base64: `data:${cleanMime};base64,${buf.toString('base64')}`,
    mime: cleanMime,
    filename: cleanMime.includes('ogg') ? 'audio.ogg' : cleanMime.includes('mp4') ? 'audio.m4a' : 'audio.ogg',
    remuxed: false,
  };
}

module.exports = {
  webmOpusToOggOpus,
  remuxAudioDataUrlToOgg,
  __test: { oggCrc32, opusPacketSamples, parseWebmOpus },
};
