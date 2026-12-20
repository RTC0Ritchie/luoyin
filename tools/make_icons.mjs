import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const background = [0x0B, 0x10, 0x26];
const ring = [0xFF, 0xC5, 0x3D];
const center = [0xFF, 0xE9, 0xA8];
const dot = [0x2E, 0xD3, 0xB7];

function sample(x, y) {
  if ((x - 0.76) ** 2 + (y - 0.24) ** 2 <= 0.05 ** 2) return dot;
  const r2 = (x - 0.5) ** 2 + (y - 0.5) ** 2;
  if (r2 <= 0.13 ** 2) return center;
  if (r2 >= 0.27 ** 2 && r2 <= 0.33 ** 2) return ring;
  return background;
}

function pixels(size) {
  // 每行的首字节为 PNG 滤波类型 0，之后是 RGB 三通道。
  const data = Buffer.alloc((1 + size * 3) * size);
  let offset = 0;
  for (let y = 0; y < size; y++) {
    offset++;
    for (let x = 0; x < size; x++) {
      let red = 0, green = 0, blue = 0;
      for (let j = 0; j < 4; j++) {
        for (let i = 0; i < 4; i++) {
          const rgb = sample((x + (i + 0.5) / 4) / size, (y + (j + 0.5) / 4) / size);
          red += rgb[0];
          green += rgb[1];
          blue += rgb[2];
        }
      }
      data[offset++] = Math.round(red / 16);
      data[offset++] = Math.round(green / 16);
      data[offset++] = Math.round(blue / 16);
    }
  }
  return data;
}

function chunk(type, data) {
  const bytes = Buffer.alloc(12 + data.length);
  bytes.writeUInt32BE(data.length, 0);
  bytes.write(type, 4, 'ascii');
  data.copy(bytes, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < bytes.length - 4; i++) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  bytes.writeUInt32BE(~crc >>> 0, bytes.length - 4);
  return bytes;
}

function png(size) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels(size), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const icons = new URL('../app/icons/', import.meta.url);
mkdirSync(icons, { recursive: true });
for (const size of [180, 192, 512]) {
  writeFileSync(new URL(`icon-${size}.png`, icons), png(size));
}
