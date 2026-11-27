import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function renderIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size * 0.43;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      const t = (x + y) / (2 * size);
      let r = Math.round(15 + t * 15);
      let g = Math.round(23 + t * 35);
      let b = Math.round(42 + t * 96);
      const a = 255;

      // 16:9 TV frame
      const tvLeft = size * 0.13;
      const tvRight = size * 0.87;
      const tvTop = size * 0.2;
      const tvBottom = size * 0.66;
      const border = size * 0.032;

      if (x >= tvLeft && x <= tvRight && y >= tvTop && y <= tvBottom) {
        if (
          x < tvLeft + border ||
          x > tvRight - border ||
          y < tvTop + border ||
          y > tvBottom - border
        ) {
          r = 96;
          g = 165;
          b = 250;
        } else {
          r = Math.round(14 + (x / size) * 24);
          g = Math.round(120 + (y / size) * 40);
          b = 235;
        }
      }

      // TV stand
      if (
        (Math.abs(x - cx) < size * 0.02 && y >= tvBottom && y <= size * 0.76) ||
        (Math.abs(x - cx) < size * 0.14 && Math.abs(y - size * 0.76) < size * 0.02)
      ) {
        r = 147;
        g = 197;
        b = 253;
      }

      // Camera lens ring in center
      const dist = Math.hypot(x - cx, y - cy);
      if (dist <= size * 0.12 && dist >= size * 0.085) {
        r = 255;
        g = 255;
        b = 255;
      } else if (dist <= size * 0.045) {
        r = 255;
        g = 255;
        b = 255;
      }

      // Red live dot
      if (Math.hypot(x - size * 0.75, y - size * 0.3) <= size * 0.03) {
        r = 239;
        g = 68;
        b = 68;
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw);

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = path.resolve('public/icons');
await fs.mkdir(outDir, { recursive: true });
await fs.writeFile(path.join(outDir, 'icon-192.png'), renderIconPng(192));
await fs.writeFile(path.join(outDir, 'icon-512.png'), renderIconPng(512));
console.log('Generated PWA PNG icons.');
