let database;

// IndexedDB 无法投影对象的一部分。把清单中的标量编入索引，列表只遍历键。
const manifestFields = [
  'format', 'formatVersion', 'songId', 'title', 'artist', 'durationSec',
  'bpm', 'firstBeatSec', 'sampleRate', 'channels',
  'generator.name', 'generator.version', 'generator.seed',
  ...['easy', 'normal', 'hard'].flatMap(difficulty =>
    ['entry', 'level', 'noteCount'].map(field => `charts.${difficulty}.${field}`)),
];

function dbError(error) {
  const name = error?.name || 'AbortError';
  const failure = new Error(name + '：' + (error?.message || '事务已中止'));
  failure.name = name;
  return failure;
}

export function openDb(name = 'luoyin') {
  return new Promise((resolve, reject) => {
    let request;
    try {
      request = indexedDB.open(name, 1);
    } catch (error) {
      reject(dbError(error));
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      const songs = db.createObjectStore('songs', { keyPath: 'songId' });
      songs.createIndex('byImportedAt', [
        'importedAt', 'songOffsetMs', ...manifestFields.map(field => 'manifest.' + field),
      ]);
      db.createObjectStore('audio', { keyPath: 'songId' });
      const scores = db.createObjectStore('scores', { autoIncrement: true });
      scores.createIndex('bySong', ['songId', 'difficulty']);
    };
    request.onerror = () => reject(dbError(request.error));
    request.onsuccess = () => {
      database?.close();
      const db = request.result;
      db.onversionchange = () => db.close();
      database = db;
      resolve(db);
    };
  });
}

// 只在整个事务提交后返回结果。保留第一个请求的错误，避免被后续 AbortError 覆盖。
function transact(stores, mode, run) {
  return new Promise((resolve, reject) => {
    let tx, result, failure;
    try {
      tx = database.transaction(stores, mode);
      tx.oncomplete = () => resolve(result);
      tx.onerror = event => {
        if (!failure) failure = event.target.error;
      };
      tx.onabort = () => reject(dbError(failure || tx.error));
      run(tx, value => { result = value; });
    } catch (error) {
      failure = error;
      if (tx) tx.abort();
      else reject(dbError(error));
    }
  });
}

export function listSongs() {
  return transact('songs', 'readonly', (tx, done) => {
    const songs = [];
    const request = tx.objectStore('songs').index('byImportedAt').openKeyCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return done(songs);
      const [importedAt, songOffsetMs, ...values] = cursor.key;
      const manifest = { generator: {}, charts: { easy: {}, normal: {}, hard: {} } };
      manifestFields.forEach((field, i) => {
        const path = field.split('.');
        const key = path.pop();
        const parent = path.reduce((obj, part) => obj[part], manifest);
        parent[key] = values[i];
      });
      songs.push({ songId: cursor.primaryKey, manifest, songOffsetMs, importedAt });
      cursor.continue();
    };
  });
}

export function getSong(songId) {
  return transact('songs', 'readonly', (tx, done) => {
    const request = tx.objectStore('songs').get(songId);
    request.onsuccess = () => done(request.result ?? null);
  });
}

export function getAudio(songId) {
  return transact('audio', 'readonly', (tx, done) => {
    const request = tx.objectStore('audio').get(songId);
    request.onsuccess = () => done(request.result?.wav ?? null);
  });
}

export function putSong(record, wavArrayBuffer) {
  return transact(['songs', 'audio'], 'readwrite', tx => {
    tx.objectStore('songs').put(record);
    tx.objectStore('audio').put({ songId: record.songId, wav: wavArrayBuffer });
  });
}

export function setSongOffset(songId, ms) {
  return transact('songs', 'readwrite', tx => {
    const songs = tx.objectStore('songs');
    const request = songs.get(songId);
    request.onsuccess = () => {
      const song = request.result;
      if (song) {
        song.songOffsetMs = ms;
        songs.put(song);
      }
    };
  });
}

function songRange(songId) {
  // 数组键排在所有字符串难度之后。
  return IDBKeyRange.bound([songId], [songId, []], false, true);
}

export function deleteSong(songId) {
  return transact(['songs', 'audio', 'scores'], 'readwrite', tx => {
    tx.objectStore('songs').delete(songId);
    tx.objectStore('audio').delete(songId);
    const scores = tx.objectStore('scores');
    const request = scores.index('bySong').openKeyCursor(songRange(songId));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      scores.delete(cursor.primaryKey);
      cursor.continue();
    };
  });
}

export function addScore(songId, difficulty, result) {
  return transact('scores', 'readwrite', tx => {
    tx.objectStore('scores').add({ songId, difficulty, result, playedAt: Date.now() });
  });
}

export function bestScores(songId) {
  return transact('scores', 'readonly', (tx, done) => {
    const best = { easy: null, normal: null, hard: null };
    const request = tx.objectStore('scores').index('bySong').openCursor(songRange(songId));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return done(best);
      const { difficulty, result: { score, rating, fullCombo } } = cursor.value;
      if (!best[difficulty] || score > best[difficulty].score) {
        best[difficulty] = { score, rating, fullCombo };
      }
      cursor.continue();
    };
  });
}
