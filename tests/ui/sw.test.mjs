import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { APP_VERSION } from '../../app/js/version.js';

const app = new URL('../../app/', import.meta.url);
const source = readFileSync(new URL('sw.js', app), 'utf8');

function files(path = './') {
  const result = [];
  for (const entry of readdirSync(new URL(path, app), { withFileTypes: true })) {
    const child = path + entry.name;
    if (child === './dev' || child === './sw.js') continue;
    if (entry.isDirectory()) result.push(...files(child + '/'));
    else if (entry.isFile()) result.push(child);
  }
  return result;
}

test('PRECACHE 按字典序覆盖站点文件，根目录只出现一次，不包含开发页和 worker', () => {
  const entries = source.match(/const\s+PRECACHE\s*=\s*\[([\s\S]*?)\]\s*;/);
  assert.ok(entries, '找不到 PRECACHE 数组');
  const precache = JSON.parse('[' + entries[1].replaceAll("'", '"').replace(/,\s*$/, '') + ']');
  assert.deepEqual(precache, ['./', ...files().sort()]);
});

test('缓存与应用版本一致', () => {
  const version = source.match(/const\s+VERSION\s*=\s*['"]([^'"]+)['"]/);
  assert.ok(version);
  assert.equal(version[1], APP_VERSION);
  assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/);
});

test('安装清单在相对路径下以横向全屏模式启动', () => {
  const manifest = JSON.parse(readFileSync(new URL('manifest.webmanifest', app), 'utf8'));
  assert.deepEqual(manifest, {
    name: '落音', short_name: '落音', display: 'fullscreen', orientation: 'landscape',
    background_color: '#0B1026', theme_color: '#0B1026', start_url: './', scope: './',
    icons: [
      { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
  });
});

for (const size of [180, 192, 512]) {
  test(`图标 icon-${size}.png 的签名和 IHDR 尺寸正确`, () => {
    const bytes = readFileSync(new URL(`icons/icon-${size}.png`, app));
    assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert.equal(bytes.readUInt32BE(8), 13);
    assert.equal(bytes.toString('ascii', 12, 16), 'IHDR');
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
  });
}
