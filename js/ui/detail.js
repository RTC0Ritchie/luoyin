import { button, difficulties, el, group, songTiming, stepper } from './dom.js';
import { difficultyName, formatScore } from './format.js';
import { showDialog } from './dialog.js';

function difficultyButton(key, song, best, ctx) {
  const { level, noteCount } = song.manifest.charts[key];
  const choice = button('', () => ctx.play(song, key), 'difficulty ' + key);
  const heading = el('span', 'difficulty-name', difficultyName(key));
  heading.append(el('span', 'level', 'Lv.' + level));
  const previous = el('span', 'previous');
  if (best) {
    previous.append('最高分 ' + formatScore(best.score), el('strong', '', best.rating));
  } else {
    previous.textContent = '还没有成绩';
  }
  choice.append(heading, el('span', 'note-count', noteCount + ' 个音符'), previous);
  return choice;
}

export function mount(container, ctx) {
  const { db, songId } = ctx;
  const page = el('section', 'page detail');
  const header = el('header', 'page-header');
  header.append(button('返回', ctx.showList));
  page.append(header);
  container.append(page);

  function report(error) {
    if (!page.isConnected) return;
    page.inert = false;
    showDialog(page, { message: error.message, buttons: [{ label: '好', kind: 'primary' }] });
  }

  function confirmDelete() {
    showDialog(page, {
      message: '确定删除这首歌和它的全部成绩吗？',
      buttons: [
        { label: '取消', kind: 'secondary' },
        { label: '删除这首歌', kind: 'danger', onClick() {
          page.inert = true;
          db.deleteSong(songId).then(ctx.showList).catch(report);
        } },
      ],
    });
  }

  async function load() {
    const [song, best] = await Promise.all([db.getSong(songId), db.bestScores(songId)]);
    if (!page.isConnected) return;
    if (!song) return ctx.showList();
    header.append(button('删除这首歌', confirmDelete, 'danger'));
    const { manifest, songOffsetMs } = song;
    const info = group('song-info',
      el('h1', 'truncate', manifest.title),
      group('byline', el('span', 'truncate', manifest.artist), songTiming(manifest)),
    );
    const choices = group('difficulties',
      ...difficulties.map(key => difficultyButton(key, song, best[key], ctx)));
    const { missShield } = ctx.settings;
    if (missShield > 0) {
      choices.append(el('p', 'shield-note', `失误抵免：每局 ${missShield} 次（可在设置里修改）`));
    }
    const offset = stepper('本曲偏移', songOffsetMs, 100, value => {
      song.songOffsetMs = value;
      db.setSongOffset(songId, value).catch(report);
    });
    page.append(group('detail-body', info, choices, group('song-offset', '本曲偏移', offset)));
  }
  load().catch(report);
  return { destroy: () => page.remove() };
}
