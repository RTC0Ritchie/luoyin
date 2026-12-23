import { button, difficulties, el, group, songTiming } from './dom.js';
import {
  difficultyName, importErrorText, importSummary, isQuotaExceededError,
  songTab, tabCounts, tabList, tabName,
} from './format.js';
import { showDialog } from './dialog.js';

function gear() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '-12 -12 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  const points = [];
  for (let i = 0; i < 8; i++) {
    for (const [angle, radius] of [[-13, 8], [-8, 10.5], [8, 10.5], [13, 8]]) {
      const a = (45 * i + angle) * Math.PI / 180;
      points.push([Math.cos(a) * radius, Math.sin(a) * radius]);
    }
  }
  path.setAttribute('d', 'M' + points.join('L') + 'Z M-3.5 0a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0');
  svg.append(path);
  return svg;
}

function emptyList() {
  const guide = el('p', 'guide');
  guide.append(
    el('strong', '', '还没有歌曲。'),
    el('span', '', '点「导入歌曲包」，从"文件"里选择 .luoyin 文件。'),
  );
  return group('empty', el('div', 'emblem'), guide);
}

function songRow({ songId, manifest }, best, onClick) {
  const row = button('', onClick, 'song-row');
  row.dataset.songId = songId;
  const tab = songTab(manifest);
  if (tab) row.dataset.tab = tab;
  const check = el('span', 'check');
  check.setAttribute('aria-hidden', 'true');
  const name = el('span', 'song-name');
  name.append(el('strong', 'truncate', manifest.title), el('span', 'truncate', manifest.artist));
  const badges = el('span', 'badges');
  for (const key of difficulties) {
    const badge = el('span', 'badge ' + key);
    badge.append(difficultyName(key), el('strong', '', best[key]?.rating ?? '–'));
    badges.append(badge);
  }
  row.append(check, name, songTiming(manifest), badges);
  return row;
}

function importProgress(page, initialText) {
  const status = el('span', '', initialText);
  const { close } = showDialog(page, { message: status, buttons: [] });
  function phase(text) {
    status.textContent = text;
    // 在同步解析和写入大缓冲区之前，先让浏览器绘制当前进度。
    return new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  }
  return { phase, close };
}

async function importFile(file, page, ctx) {
  const { phase, close } = importProgress(page, '正在读取…');
  let message, onClick;
  try {
    const buffer = await file.arrayBuffer();
    await phase('正在校验…');
    const { title, replaced, chartsChanged } = await ctx.importPackBuffer(buffer, () => phase('正在保存…'));
    message = (replaced ? '已更新' : '已导入') + '《' + title + '》';
    if (chartsChanged) message += '，谱面有变化，旧成绩已清除';
    onClick = ctx.showList;
  } catch (error) {
    message = importErrorText(error);
  }
  close();
  showDialog(page, { message, buttons: [{ label: '好', kind: 'primary', onClick }] });
}

async function importFiles(files, page, ctx) {
  const { phase, close } = importProgress(page, '');
  const results = [];
  for (const [i, file] of files.entries()) {
    const fileName = file.name;
    await phase(`正在导入 ${i + 1} / ${files.length}：${fileName}`);
    try {
      const { replaced, chartsChanged } = await ctx.importPackBuffer(await file.arrayBuffer());
      results.push({ fileName, status: replaced ? 'updated' : 'added', chartsChanged });
    } catch (error) {
      results.push({ fileName, status: 'failed', reason: importErrorText(error) });
      if (isQuotaExceededError(error)) {
        for (let j = i + 1; j < files.length; j++) {
          results.push({ fileName: files[j].name, status: 'skipped' });
        }
        break;
      }
    }
  }
  close();
  const { headline, details } = importSummary(results);
  const succeeded = results.some(({ status }) => status === 'added' || status === 'updated');
  showDialog(page, {
    message: headline, details,
    buttons: [{ label: '好', kind: 'primary', onClick: succeeded ? ctx.showList : undefined }],
  });
}

export function mount(container, ctx) {
  const page = el('section', 'page library');
  const input = el('input', 'import-input');
  input.type = 'file';
  input.multiple = true;
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  input.addEventListener('change', () => {
    const files = Array.from(input.files);
    input.value = '';
    if (files.length === 1) importFile(files[0], page, ctx);
    else if (files.length > 1) importFiles(files, page, ctx);
  });
  const title = el('h1', 'wordmark', '落音');
  const manage = button('管理', () => setSelecting(true), 'secondary manage');
  const settings = button('设置', () => ctx.showSettings(), 'secondary settings-link');
  settings.prepend(gear());
  const actions = group('actions', button('导入歌曲包', () => input.click(), 'primary import'), manage, settings);
  const selected = new Set();
  const count = el('h1', 'select-count');
  const selectAll = button('全选', toggleAll, 'secondary select-all');
  const remove = button('删除', confirmDelete, 'danger delete-selected');
  const done = button('完成', () => setSelecting(false), 'primary select-done');
  const selectionActions = group('actions', selectAll, remove, done);
  const header = el('header', 'library-header');
  header.append(title, actions);
  const tabs = group('tabs');
  manage.hidden = tabs.hidden = true;
  const list = group('song-list');
  const rows = list.getElementsByClassName('song-row');
  const tabEmpty = el('p', 'tab-empty', '这一栏还没有歌曲。');
  let currentTab = 'all';
  let visibleRows = [];
  page.append(ctx.updateBanner, header, tabs, list, input);
  container.append(page);

  function rebuildTabs(songs) {
    const keys = tabList(songs);
    const counts = tabCounts(songs);
    currentTab = keys.includes(ctx.settings.libraryTab) ? ctx.settings.libraryTab : 'all';
    tabs.replaceChildren();
    for (const key of keys) {
      const tab = button(tabName(key), () => selectTab(key), 'tab');
      tab.dataset.tab = key;
      tab.append(el('span', 'tab-count', counts[key]));
      tabs.append(tab);
    }
  }

  function updateTab() {
    for (const tab of tabs.children) {
      tab.setAttribute('aria-pressed', String(tab.dataset.tab === currentTab));
    }
    visibleRows = [];
    for (const row of rows) {
      row.hidden = currentTab !== 'all' && row.dataset.tab !== currentTab;
      if (!row.hidden) visibleRows.push(row);
    }
    if (rows.length && !visibleRows.length) list.append(tabEmpty);
    else tabEmpty.remove();
  }

  function selectTab(key) {
    const changed = currentTab !== key;
    currentTab = key;
    ctx.settings.libraryTab = key;
    ctx.save();
    updateTab();
    if (changed && page.classList.contains('selecting')) clearSelection();
    list.scrollTop = 0;
  }

  function updateSelection() {
    count.textContent = `已选 ${selected.size} 首`;
    selectAll.disabled = visibleRows.length === 0;
    selectAll.textContent = visibleRows.length && selected.size === visibleRows.length ? '取消全选' : '全选';
    remove.disabled = selected.size === 0;
  }

  function clearSelection() {
    selected.clear();
    for (const row of rows) row.setAttribute('aria-pressed', 'false');
    updateSelection();
  }

  function setSelecting(selecting) {
    page.classList.toggle('selecting', selecting);
    if (selecting) {
      header.replaceChildren(count, selectionActions);
      clearSelection();
    } else {
      selected.clear();
      header.replaceChildren(title, actions);
      for (const row of rows) row.removeAttribute('aria-pressed');
    }
  }

  function setSelected(row, value) {
    if (value) selected.add(row.dataset.songId);
    else selected.delete(row.dataset.songId);
    row.setAttribute('aria-pressed', String(value));
  }

  function onRowClick(event) {
    const row = event.currentTarget;
    const { songId } = row.dataset;
    if (!page.classList.contains('selecting')) {
      ctx.showDetail(songId);
      return;
    }
    setSelected(row, !selected.has(songId));
    updateSelection();
  }

  function toggleAll() {
    const value = selected.size !== visibleRows.length;
    for (const row of visibleRows) setSelected(row, value);
    updateSelection();
  }

  function confirmDelete() {
    showDialog(page, {
      message: `确定删除选中的 ${selected.size} 首歌和它们的全部成绩吗？`,
      buttons: [
        { label: '取消', kind: 'secondary' },
        { label: `删除 ${selected.size} 首`, kind: 'danger', onClick: deleteSelected },
      ],
    });
  }

  async function deleteSelected() {
    const progress = showDialog(page, { message: '正在删除…', buttons: [] });
    try {
      await ctx.db.deleteSongs([...selected]);
    } catch (error) {
      progress.close();
      showDialog(page, {
        message: '删除失败：' + error.message,
        buttons: [{ label: '好', kind: 'primary' }],
      });
      return;
    }
    progress.close();
    setSelecting(false);
    manage.hidden = tabs.hidden = true;
    list.replaceChildren();
    load().catch(showLoadError);
  }

  function showLoadError(error) {
    list.textContent = error.message;
  }

  async function load(opening) {
    if (opening) {
      // 首屏先绘制列表框架，打开数据库后才接受操作。
      page.inert = true;
      list.append(emptyList());
      await opening;
      page.inert = false;
    }
    const songs = await ctx.db.listSongs();
    if (!page.isConnected) return;
    rebuildTabs(songs);
    if (!songs.length) {
      if (!list.childElementCount) list.append(emptyList());
      updateTab();
      return;
    }
    const best = await Promise.all(songs.map(song => ctx.db.bestScores(song.songId)));
    if (!page.isConnected) return;
    list.replaceChildren(...songs.map((song, i) => songRow(song, best[i], onRowClick)));
    updateTab();
    manage.hidden = tabs.hidden = false;
  }
  load(ctx.opening).catch(showLoadError);
  return {
    destroy() {
      ctx.updateBanner.remove();
      page.remove();
    },
  };
}
