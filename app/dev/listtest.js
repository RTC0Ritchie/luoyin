import * as db from '../js/store/db.js';
import { importPackBuffer } from '../js/store/importer.js';
import { defaultSettings } from '../js/store/settings.js';
import { mount } from '../js/ui/list.js';
import { makePack, removeDb } from './testdb.js';

const app = document.getElementById('app');
const find = selector => app.querySelector(selector);
const rows = () => Array.from(app.querySelectorAll('button.song-row'));
const visibleRows = () => rows().filter(row => !row.hidden);
const tab = key => find(`.tabs button.tab[data-tab="${key}"]`);
const tabNames = () => Array.from(app.querySelectorAll('.tabs button.tab'), node => node.firstChild.textContent).join(',');
const tabCounts = () => Array.from(app.querySelectorAll('.tabs .tab-count'), node => node.textContent).join(',');
const emptyTab = () => visibleRows().length === 0 && find('p.tab-empty')?.textContent === '这一栏还没有歌曲。';
const message = () => find('dialog[open] .dialog-message').textContent;
const count = () => find('h1.select-count').textContent;
const empty = () => find('.guide')?.textContent === '还没有歌曲。点「导入歌曲包」，从"文件"里选择 .luoyin 文件。';
const steps = [];
let stepName;

async function check(name, test) {
  stepName = name;
  if (!await test()) throw new Error('检查未通过');
  steps.push({ name, ok: true });
}

async function waitFor(ready) {
  const start = performance.now();
  while (!ready()) {
    if (performance.now() - start > 5000) throw new Error('等待页面更新超时');
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
}

async function chooseFiles(...files) {
  const input = find('input[type="file"]');
  const dt = new DataTransfer();
  for (const [name, bytes] of files) dt.items.add(new File([bytes], name));
  input.files = dt.files;
  input.dispatchEvent(new Event('change'));
  await waitFor(() => find('dialog[open] button.primary')?.textContent === '好');
}

async function acceptImport(expectedRows = 3) {
  const previous = find('.library');
  find('dialog[open] button.primary').click();
  await waitFor(() => !previous.isConnected && rows().length === expectedRows);
}

async function run() {
  const dbName = 'luoyin-listtest-' + Date.now();
  const calls = [];
  let saves = 0;
  let connection, current;
  const ctx = {
    db, importPackBuffer, updateBanner: document.createElement('div'),
    settings: defaultSettings(),
    save() { saves++; },
    showList() {
      current?.destroy();
      current = mount(app, ctx);
    },
    showDetail(songId) { calls.push({ name: 'showDetail', songId }); },
    showSettings() { calls.push({ name: 'showSettings' }); },
  };
  try {
    stepName = '生成歌曲包';
    const a = await makePack({ title: '甲', sample: 1, category: 'western' });
    const b = await makePack({ title: '乙', sample: 2, category: 'jk' });
    const c = await makePack({ title: '丙', sample: 3, category: 'jk' });
    const fileA = ['a.luoyin', a.buffer];
    const fileB = ['b.luoyin', b.buffer];
    const fileC = ['c.luoyin', c.buffer];
    stepName = '打开临时数据库并挂载列表';
    connection = await db.openDb(dbName);
    ctx.showList();
    await check('空列表显示引导文字，隐藏管理按钮', async () => {
      await waitFor(empty);
      const input = find('input[type="file"]');
      return find('.manage').hidden && input.multiple && !input.hasAttribute('accept');
    });
    await check('一次导入四个文件，失败后继续并显示一条明细', async () => {
      await chooseFiles(fileA, ['bad.txt', 'not a pack'], fileB, fileC);
      const details = app.querySelectorAll('ul.dialog-details > li');
      return message() === '导入完成：新增 3 首，失败 1 个' &&
        details.length === 1 && details[0].textContent.startsWith('bad.txt：');
    });
    await check('确认后显示三首歌和管理按钮', async () => {
      await acceptImport();
      return !find('.manage').hidden;
    });
    await check('单文件更新甲，保留原提示且没有明细', async () => {
      await chooseFiles(fileA);
      const ok = message() === '已更新《甲》' && !find('ul.dialog-details');
      await acceptImport();
      return ok;
    });
    await check('批量更新两首歌，没有明细，列表仍有三首', async () => {
      await chooseFiles(fileA, fileB);
      const ok = message() === '导入完成：更新 2 首' && !find('ul.dialog-details');
      await acceptImport();
      return ok;
    });
    const page = find('section.page.library');
    const songs = rows();
    const headerHeight = find('.library-header').offsetHeight;
    await check('进入管理，原有行均未选中，删除禁用', () => {
      find('.manage').click();
      return page.classList.contains('selecting') && count() === '已选 0 首' &&
        find('.delete-selected').disabled && find('.library-header').offsetHeight === headerHeight &&
        songs.every(row => row.isConnected && row.getAttribute('aria-pressed') === 'false');
    });
    await check('选中第一行，删除可用，不进入详情', () => {
      songs[0].click();
      return count() === '已选 1 首' && songs[0].getAttribute('aria-pressed') === 'true' &&
        !find('.delete-selected').disabled && calls.length === 0;
    });
    await check('全选和取消全选', () => {
      const all = find('.select-all');
      all.click();
      if (count() !== '已选 3 首' || all.textContent !== '取消全选') return false;
      all.click();
      return count() === '已选 0 首' && all.textContent === '全选';
    });
    await check('完成后恢复标题和详情入口', () => {
      find('.select-done').click();
      songs[0].click();
      return !page.classList.contains('selecting') && find('h1').textContent === '落音' &&
        songs.every(row => row.isConnected && !row.hasAttribute('aria-pressed')) &&
        calls.length === 1 && calls[0].name === 'showDetail' && calls[0].songId === a.songId;
    });
    await check('取消删除后保留选择和三行歌曲', () => {
      find('.manage').click();
      songs[0].click();
      songs[1].click();
      find('.delete-selected').click();
      if (message() !== '确定删除选中的 2 首歌和它们的全部成绩吗？' ||
          find('dialog .danger').textContent !== '删除 2 首') return false;
      find('dialog .secondary').click();
      return page.classList.contains('selecting') && count() === '已选 2 首' && rows().length === 3;
    });
    await check('确认删除后只剩丙，退出选择并关闭对话框', async () => {
      find('.delete-selected').click();
      find('dialog .danger').click();
      await waitFor(() => rows().length === 1);
      const remaining = await db.listSongs();
      return page.isConnected && !page.classList.contains('selecting') && !find('dialog[open]') &&
        find('.song-name strong').textContent === '丙' &&
        remaining.length === 1 && remaining[0].songId === c.songId;
    });
    await check('全选删除后恢复引导文字，隐藏管理按钮', async () => {
      find('.manage').click();
      find('.select-all').click();
      find('.delete-selected').click();
      find('dialog .danger').click();
      await waitFor(empty);
      return find('.manage').hidden && !page.classList.contains('selecting');
    });
    await check('没有歌曲时隐藏分栏条', () => find('.tabs').hidden);
    await check('一次导入四首歌，全部显示并更新五栏数量', async () => {
      const d = await makePack({ title: '丁', sample: 4 });
      await chooseFiles(fileA, fileB, fileC, ['d.luoyin', d.buffer]);
      await acceptImport(4);
      return !find('.tabs').hidden && tabCounts() === '4,1,2,0,0' &&
        tab('all').getAttribute('aria-pressed') === 'true' && visibleRows().length === 4;
    });
    await check('日韩只显示乙和丙，并保存当前分栏', () => {
      const before = saves;
      tab('jk').click();
      const titles = visibleRows().map(row => row.querySelector('.song-name strong').textContent);
      return titles.length === 2 && titles.includes('乙') && titles.includes('丙') &&
        tab('jk').getAttribute('aria-pressed') === 'true' && tab('all').getAttribute('aria-pressed') === 'false' &&
        ctx.settings.libraryTab === 'jk' && saves > before;
    });
    await check('华语和纯音乐均显示空栏提示', () => {
      tab('chinese').click();
      if (!emptyTab()) return false;
      tab('instrumental').click();
      return emptyTab();
    });
    await check('只全选日韩歌曲，切换到欧美时清空选择', () => {
      tab('jk').click();
      find('.manage').click();
      find('.select-all').click();
      if (count() !== '已选 2 首' || find('.select-all').textContent !== '取消全选') return false;
      tab('western').click();
      const visible = visibleRows();
      return count() === '已选 0 首' && visible.length === 1 &&
        visible[0].querySelector('.song-name strong').textContent === '甲' &&
        rows().every(row => row.getAttribute('aria-pressed') === 'false');
    });
    await check('删除欧美歌曲后留在空栏，更新数量并退出管理', async () => {
      find('.select-all').click();
      find('.delete-selected').click();
      find('dialog .danger').click();
      await waitFor(() => rows().length === 3);
      return tab('western').getAttribute('aria-pressed') === 'true' && emptyTab() &&
        tabCounts() === '3,0,2,0,0' && !find('.library').classList.contains('selecting') && !find('.tabs').hidden;
    });
    await check('重新挂载列表后仍在欧美一栏', async () => {
      ctx.showList();
      await waitFor(() => rows().length === 3);
      return tab('western').getAttribute('aria-pressed') === 'true' && emptyTab();
    });
    await check('从全部删除剩余三首，恢复引导文字并隐藏分栏和管理按钮', async () => {
      tab('all').click();
      find('.manage').click();
      find('.select-all').click();
      if (count() !== '已选 3 首') return false;
      find('.delete-selected').click();
      find('dialog .danger').click();
      await waitFor(empty);
      return find('.tabs').hidden && find('.manage').hidden;
    });
    const builtInNames = '全部,欧美,日韩,华语,纯音乐';
    await check('导入三首歌，自定义栏排在五个内置分栏后，数量正确', async () => {
      const first = await makePack({ title: '甲', sample: 1, category: 'jk' });
      const second = await makePack({ title: '乙', sample: 2, category: '自定义栏' });
      const third = await makePack({ title: '丙', sample: 3, category: '自定义栏' });
      await chooseFiles(['a.luoyin', first.buffer], ['b.luoyin', second.buffer], ['c.luoyin', third.buffer]);
      await acceptImport();
      return !find('.tabs').hidden && tabNames() === builtInNames + ',自定义栏' && tabCounts() === '3,0,1,0,0,2';
    });
    await check('自定义栏只显示乙和丙，并保存当前分栏', () => {
      const before = saves;
      tab('自定义栏').click();
      const titles = visibleRows().map(row => row.querySelector('.song-name strong').textContent);
      return titles.length === 2 && titles.includes('乙') && titles.includes('丙') &&
        tab('自定义栏').getAttribute('aria-pressed') === 'true' &&
        ctx.settings.libraryTab === '自定义栏' && saves > before;
    });
    await check('删空自定义栏后只剩内置分栏，显示全部且不改写设置', async () => {
      const before = saves;
      find('.manage').click();
      find('.select-all').click();
      find('.delete-selected').click();
      find('dialog .danger').click();
      await waitFor(() => rows().length === 1);
      const visible = visibleRows();
      return !find('.tabs').hidden && tabNames() === builtInNames && !tab('自定义栏') &&
        tab('all').getAttribute('aria-pressed') === 'true' && visible.length === 1 &&
        visible[0].querySelector('.song-name strong').textContent === '甲' &&
        ctx.settings.libraryTab === '自定义栏' && saves === before;
    });
    await check('点击全部并删除最后一首歌，恢复引导文字并隐藏分栏', async () => {
      const before = saves;
      tab('all').click();
      if (ctx.settings.libraryTab !== 'all' || saves === before) return false;
      find('.manage').click();
      find('.select-all').click();
      find('.delete-selected').click();
      find('dialog .danger').click();
      await waitFor(empty);
      return find('.tabs').hidden;
    });
  } catch (error) {
    steps.push({ name: stepName, ok: false, error: error.message });
  } finally {
    current?.destroy();
    connection?.close();
    try {
      await removeDb(dbName);
    } catch (error) {
      steps.push({ name: '删除测试数据库', ok: false, error: error.message });
    }
  }
  app.hidden = true;
  for (const step of steps) {
    const item = document.createElement('li');
    item.textContent = step.name + (step.ok ? '：通过' : '：' + step.error);
    document.getElementById('checks').append(item);
  }
  const ok = steps.every(step => step.ok);
  document.getElementById('status').textContent = ok ? '全部通过' : '自测失败';
  const json = JSON.stringify({ ok, steps });
  document.title = json;
  document.getElementById('result').textContent = json;
  console.log('LISTTEST ' + json);
}

run();
