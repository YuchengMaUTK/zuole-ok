import { describe, expect, it } from 'vitest';
import {
  advance,
  deserializeQueue,
  EMPTY_QUEUE,
  enqueue,
  isSinging,
  markPlaying,
  loadQueue,
  moveBy,
  moveTo,
  moveToTop,
  peekNext,
  playNow,
  QUEUE_STORAGE_KEY,
  remove,
  saveQueue,
  serializeQueue,
  skipFailed,
  totalCount,
  updateCurrentMeta,
  type QueueSong,
  type QueueState,
} from './queue';

const song = (id: string): QueueSong => ({
  videoId: id.padEnd(11, '_'),
  title: `title ${id}`,
  author: `author ${id}`,
  thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
});
const ids = (s: QueueState) => s.upcoming.map((i) => i.title.replace('title ', ''));

function build(...names: string[]): QueueState {
  return names.reduce((s, n) => enqueue(s, song(n)), EMPTY_QUEUE);
}

class MemStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

describe('enqueue / playNow', () => {
  it('first song becomes current, later songs go to upcoming', () => {
    const s = build('a', 'b', 'c');
    expect(s.current?.title).toBe('title a');
    expect(ids(s)).toEqual(['b', 'c']);
    expect(totalCount(s)).toBe(3);
    expect(isSinging(s)).toBe(true);
  });
  it('does not mutate the input state', () => {
    const s = build('a', 'b');
    const before = JSON.stringify(s);
    enqueue(s, song('c'));
    remove(s, s.upcoming[0].key);
    moveTo(s, 0, 1);
    advance(s);
    expect(JSON.stringify(s)).toBe(before);
  });
  it('allows the same video twice with distinct keys', () => {
    const s = build('a', 'b', 'b');
    expect(s.upcoming[0].key).not.toBe(s.upcoming[1].key);
  });
  it('playNow replaces current but keeps upcoming', () => {
    const s = playNow(build('a', 'b'), song('z'));
    expect(s.current?.title).toBe('title z');
    expect(ids(s)).toEqual(['b']);
  });
  it('enqueue after finished keeps current (still on screen)', () => {
    const fin = advance(build('a')).state;
    expect(fin.finished).toBe(true);
    expect(isSinging(fin)).toBe(false);
    const s = enqueue(fin, song('b'));
    expect(s.current?.title).toBe('title a');
    expect(ids(s)).toEqual(['b']);
  });
});

describe('remove / reorder', () => {
  it('removes by key', () => {
    const s = build('a', 'b', 'c', 'd');
    expect(ids(remove(s, s.upcoming[1].key))).toEqual(['b', 'd']);
    expect(remove(s, 'nope')).toBe(s);
  });
  it('moveToTop makes an item the next song', () => {
    const s = build('a', 'b', 'c', 'd');
    const t = moveToTop(s, s.upcoming[2].key);
    expect(ids(t)).toEqual(['d', 'b', 'c']);
    expect(peekNext(t)?.title).toBe('title d');
    expect(moveToTop(s, s.upcoming[0].key)).toBe(s);
  });
  it('moveBy moves up/down and clamps at the edges', () => {
    const s = build('a', 'b', 'c', 'd');
    expect(ids(moveBy(s, s.upcoming[1].key, -1))).toEqual(['c', 'b', 'd']);
    expect(ids(moveBy(s, s.upcoming[1].key, 1))).toEqual(['b', 'd', 'c']);
    expect(moveBy(s, s.upcoming[0].key, -1)).toBe(s);
    expect(moveBy(s, s.upcoming[2].key, 1)).toBe(s);
  });
  it('moveTo supports drag from any index to any index', () => {
    const s = build('x', 'a', 'b', 'c', 'd');
    expect(ids(moveTo(s, 0, 3))).toEqual(['b', 'c', 'd', 'a']);
    expect(ids(moveTo(s, 3, 1))).toEqual(['a', 'd', 'b', 'c']);
    expect(ids(moveTo(s, 1, 99))).toEqual(['a', 'c', 'd', 'b']);
    expect(moveTo(s, 9, 0)).toBe(s);
  });
});

describe('advance / skipFailed', () => {
  it('takes the next song', () => {
    const { state, next } = advance(build('a', 'b', 'c'));
    expect(next?.title).toBe('title b');
    expect(state.current?.title).toBe('title b');
    expect(ids(state)).toEqual(['c']);
    expect(state.finished).toBe(false);
  });
  it('empty queue: keeps current on screen and marks finished', () => {
    const s = build('a');
    const { state, next } = advance(s);
    expect(next).toBeNull();
    expect(state.current).toBe(s.current);
    expect(state.finished).toBe(true);
    expect(advance(state).state).toBe(state);
  });
  it('skips a failed song to the one after it', () => {
    let s = build('a', 'bad', 'c');
    s = advance(s).state; // 'bad' 正在唱，然后报错
    const r = skipFailed(s, s.current!.key);
    expect(r.skipped).toBe(true);
    expect(r.next?.title).toBe('title c');
    expect(r.state.upcoming).toEqual([]);
  });
  it('consecutive failures keep skipping until the queue is empty, never stuck', () => {
    let s = build('a', 'bad1', 'bad2');
    s = advance(s).state;
    s = skipFailed(s, s.current!.key).state;
    expect(s.current?.title).toBe('title bad2');
    const last = skipFailed(s, s.current!.key);
    expect(last.next).toBeNull();
    expect(last.state.finished).toBe(true);
  });
  it('ignores a stale skip when the user already switched songs', () => {
    const s = build('a', 'b', 'c');
    const failedKey = s.current!.key;
    const switched = advance(s).state;
    const r = skipFailed(switched, failedKey);
    expect(r.skipped).toBe(false);
    expect(r.state).toBe(switched);
  });
});

describe('markPlaying', () => {
  it('replaying a finished song counts as singing again', () => {
    const fin = advance(build('a')).state;
    expect(isSinging(markPlaying(fin))).toBe(true);
    const s = build('a');
    expect(markPlaying(s)).toBe(s);
  });
});

describe('updateCurrentMeta', () => {
  it('fills meta only for the matching current video', () => {
    const s = enqueue(EMPTY_QUEUE, { ...song('a'), title: '' });
    const vid = s.current!.videoId;
    const meta = { title: 'T', author: 'A', thumbnailUrl: 'https://x/y.jpg' };
    expect(updateCurrentMeta(s, vid, meta).current?.title).toBe('T');
    expect(updateCurrentMeta(s, 'other______', meta)).toBe(s);
  });
});

describe('persistence', () => {
  it('round-trips through storage, storing only videoId + oEmbed meta', () => {
    const st = new MemStorage();
    const s = build('a', 'b', 'c');
    saveQueue(s, st);
    const raw = JSON.parse(st.getItem(QUEUE_STORAGE_KEY)!);
    expect(Object.keys(raw.current).sort()).toEqual(['author', 'thumbnailUrl', 'title', 'videoId']);
    expect(Object.keys(raw.upcoming[0]).sort()).toEqual(['author', 'thumbnailUrl', 'title', 'videoId']);
    const back = loadQueue(st);
    expect(back.current?.videoId).toBe(s.current?.videoId);
    expect(back.upcoming.map((i) => i.videoId)).toEqual(s.upcoming.map((i) => i.videoId));
    expect(back.upcoming[0].title).toBe('title b');
    expect(back.finished).toBe(false);
  });
  it('returns an empty queue for missing / corrupt data', () => {
    expect(loadQueue(new MemStorage())).toEqual(EMPTY_QUEUE);
    expect(deserializeQueue('{not json')).toEqual(EMPTY_QUEUE);
    expect(deserializeQueue('null')).toEqual(EMPTY_QUEUE);
    expect(loadQueue(null)).toEqual(EMPTY_QUEUE);
  });
  it('drops invalid entries and non-https thumbnails', () => {
    const raw = JSON.stringify({
      current: { videoId: 'bad id' },
      upcoming: [
        { videoId: 'mNKW_JjGnNQ', title: 'ok', author: 'x', thumbnailUrl: 'javascript:alert(1)' },
        { videoId: 123 },
        'nope',
        { videoId: 'QIjpD4UPALs', title: 5 },
      ],
    });
    const s = deserializeQueue(raw);
    expect(s.current).toBeNull();
    expect(s.upcoming.map((i) => i.videoId)).toEqual(['mNKW_JjGnNQ', 'QIjpD4UPALs']);
    expect(s.upcoming[0].thumbnailUrl).toBe('https://i.ytimg.com/vi/mNKW_JjGnNQ/hqdefault.jpg');
    expect(s.upcoming[1].title).toBe('');
  });
  it('serializeQueue does not include in-memory keys', () => {
    expect(serializeQueue(build('a', 'b'))).not.toContain('"key"');
  });
  it('ignores storage errors', () => {
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(loadQueue(throwing)).toEqual(EMPTY_QUEUE);
    expect(() => saveQueue(build('a'), throwing)).not.toThrow();
  });
});
