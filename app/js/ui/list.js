import { button, difficulties, el, group, songTiming } from './dom.js';
import { difficultyName, importErrorText } from './format.js';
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

function songRow({ songId, manifest }, best, ctx) {
  const row = button('', () => ctx.showDetail(songId), 'song-row');
  const name = el('span', 'song-name');
  name.append(el('strong', 'truncate', manifest.title), el('span', 'truncate', manifest.artist));
  const badges = el('span', 'badges');
  for (const key of difficulties) {
    const badge = el('span', 'badge ' + key);
    badge.append(difficultyName(key), el('strong', '', best[key]?.rating ?? '–'));
    badges.append(badge);
  }
  row.append(name, songTiming(manifest), badges);
  return row;
}

async function importFile(file, page, ctx) {
  const status = el('span', '', '正在读取…');
  const progress = showDialog(page, { message: status, buttons: [] });
  function phase(text) {
    status.textContent = text;
    // 在同步解析和写入大缓冲区之前，先让浏览器绘制当前进度。
    return new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  }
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
  progress.close();
  showDialog(page, { message, buttons: [{ label: '好', kind: 'primary', onClick }] });
}

export function mount(container, ctx) {
  const page = el('section', 'page library');
  const input = el('input', 'import-input');
  input.type = 'file';
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  input.addEventListener('change', () => {
    const file = input.files[0];
    input.value = '';
    if (file) importFile(file, page, ctx);
  });
  const settings = button('设置', () => ctx.showSettings(), 'secondary settings-link');
  settings.prepend(gear());
  const actions = group('actions', button('导入歌曲包', () => input.click(), 'primary import'), settings);
  const header = el('header', 'library-header');
  header.append(el('h1', 'wordmark', '落音'), actions);
  const list = group('song-list');
  page.append(ctx.updateBanner, header, input, list);
  container.append(page);

  async function load() {
    if (ctx.opening) {
      // 首屏先绘制列表框架，打开数据库后才接受操作。
      page.inert = true;
      list.append(emptyList());
      await ctx.opening;
      page.inert = false;
    }
    const songs = await ctx.db.listSongs();
    if (!page.isConnected) return;
    if (!songs.length) {
      if (!list.childElementCount) list.append(emptyList());
      return;
    }
    const best = await Promise.all(songs.map(song => ctx.db.bestScores(song.songId)));
    if (page.isConnected) list.replaceChildren(...songs.map((song, i) => songRow(song, best[i], ctx)));
  }
  load().catch(error => { list.textContent = error.message; });
  return {
    destroy() {
      ctx.updateBanner.remove();
      page.remove();
    },
  };
}
