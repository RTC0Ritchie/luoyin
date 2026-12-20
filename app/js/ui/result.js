import { button, el, group } from './dom.js';
import { deviationText, formatScore } from './format.js';

export function mount(container, ctx) {
  const { result, song, difficulty, newRecord } = ctx;
  const page = el('section', 'page result');
  const grade = group('grade', el('h1', 'rating', result.rating));
  if (result.fullCombo) grade.append(el('span', 'combo', '全连'));
  const score = group('score', el('strong', '', formatScore(result.score)));
  if (newRecord) score.append(el('span', 'record', '新纪录'));
  const stats = group('stats');
  const { gold, perfect, great, miss } = result.counts;
  for (const [label, value, kind] of [
    ['最大连击', result.maxCombo, 'combo-max'], ['绝佳', gold, 'gold'],
    ['完美', perfect, 'perfect'], ['不错', great, 'great'], ['错过', miss, 'miss'],
  ]) {
    stats.append(group('stat ' + kind, el('span', '', label), el('strong', '', value)));
  }
  const error = group('deviation',
    el('span', '', deviationText(result.meanErrMs)),
    el('span', '', '偏差标准差 ' + Math.round(result.stdErrMs) + ' ms'),
  );
  const statistics = group('statistics', stats, error);
  if (result.shieldTotal > 0) {
    statistics.append(el('p', 'shield-note', `失误抵免：用了 ${result.shieldUsed} / ${result.shieldTotal} 次`));
  }
  const actions = group('actions',
    button('返回', () => ctx.showDetail(song.songId)),
    button('再来一次', () => ctx.play(song, difficulty), 'primary'),
  );
  page.append(group('summary', grade, score), statistics, actions);
  container.append(page);
  return { destroy: () => page.remove() };
}
