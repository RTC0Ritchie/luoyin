import { openDb } from '../js/store/db.js';
import { importPackBuffer } from '../js/store/importer.js';
import { importErrorText } from '../js/ui/format.js';

async function run() {
  const url = new URLSearchParams(location.search).get('url');
  if (!url) throw new Error('缺少 url 参数');
  const response = await fetch(url);
  if (!response.ok) throw new Error('读取歌曲包失败，状态码 ' + response.status);
  const buffer = await response.arrayBuffer();
  await openDb();
  return importPackBuffer(buffer);
}

const output = document.getElementById('result');
run().then(result => {
  output.textContent = JSON.stringify(result);
}).catch(error => {
  output.textContent = importErrorText(error);
});
