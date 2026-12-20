import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const app = new URL('../../app/', import.meta.url);

test('主屏幕应用使用 100vh 铺满屏幕，不使用 inset 简写定位', () => {
  const css = readFileSync(new URL('css/app.css', app), 'utf8');
  assert.match(css, /display-mode: standalone/);
  assert.match(css, /100vh/);
  assert.doesNotMatch(css, /inset\s*:\s*0/);
});

test('主站脚本、页面、样式和清单没有外链或从根目录起算的资源路径', () => {
  for (const file of readdirSync(app, { recursive: true })) {
    const path = file.replaceAll('\\', '/');
    if (path.startsWith('dev/') || !/\.(js|html|css|webmanifest)$/.test(path)) continue;
    const text = readFileSync(new URL(path, app), 'utf8');
    const source = text.replace(/(['"])http:\/\/www\.w3\.org\/2000\/svg\1/g, '');
    assert.doesNotMatch(source, /https?:\/\//i, path);
    assert.doesNotMatch(source, /["'\x60]\//, path);
    assert.doesNotMatch(source, /(?:url\(\s*|\b(?:src|href|srcset|poster)\s*=\s*)\//i, path);
    if (path === 'index.html') {
      assert.doesNotMatch(text, /\b(?:href|src|srcset)\s*=\s*['"]?\s*(?:[a-z][a-z\d+.-]*:|\/)/i, path);
    }
  }
});
