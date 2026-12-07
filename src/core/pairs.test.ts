import { describe, expect, it } from 'vitest';
import {
  PAIRS_KEY,
  getPair,
  guessRoles,
  loadPairs,
  mapTime,
  pairDisplayTitle,
  savePairs,
  setOffset,
  setPair,
  setVersionVolume,
  swapRoles,
  versionVolume,
  unpair,
  type PairMap,
} from './pairs';
import { EMPTY_QUEUE, deserializeQueue, enqueue, serializeQueue, switchVersion, type QueueSong } from './queue';
import { loadProgress, resumeStart, saveProgress } from './progress';
import { volumeRampSteps } from './volumeRamp';

const ACC = 'QIjpD4UPALs';
const ORI = 'JdDPVmfETy8';
const ACC_TITLE = '(伴奏版)張宇-雨一直下(DIY卡拉OK字幕)';
const ORI_TITLE = '張宇 Phil Chang -  雨一直下 Rain Keeps Falling (官方完整版MV)';

function memStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

const paired = (offset = 0): PairMap =>
  setPair({}, { videoId: ACC, title: ACC_TITLE, role: 'accompaniment' }, { videoId: ORI, title: ORI_TITLE }, offset);

describe('配对的保存和读取', () => {
  it('两个方向都存：从伴奏能找到原唱，从原唱能找到伴奏', () => {
    const st = memStorage();
    savePairs(paired(1.5), st);
    const map = loadPairs(st);
    expect(getPair(map, ACC)).toMatchObject({ partner: ORI, role: 'accompaniment', offset: 1.5 });
    expect(getPair(map, ORI)).toMatchObject({ partner: ACC, role: 'original', offset: 1.5 });
  });

  it('重新配对会拆掉旧的那一对', () => {
    const other = 'abcdefghijk';
    const map = setPair(paired(), { videoId: ACC, title: ACC_TITLE, role: 'accompaniment' }, { videoId: other, title: 'x' });
    expect(getPair(map, ACC)?.partner).toBe(other);
    expect(getPair(map, ORI)).toBeNull();
  });

  it('取消配对两边一起删', () => {
    const map = unpair(paired(), ORI);
    expect(getPair(map, ACC)).toBeNull();
    expect(getPair(map, ORI)).toBeNull();
  });

  it('互换原唱 / 伴奏：角色对调，时间差反过来', () => {
    const map = swapRoles(paired(2), ACC);
    expect(getPair(map, ACC)).toMatchObject({ role: 'original', offset: -2 });
    expect(getPair(map, ORI)).toMatchObject({ role: 'accompaniment', offset: -2 });
  });

  it('调对齐后两边同时更新并存下来', () => {
    const st = memStorage();
    savePairs(setOffset(paired(), ORI, 0.5), st);
    const map = loadPairs(st);
    expect(getPair(map, ACC)?.offset).toBe(0.5);
    expect(getPair(map, ORI)?.offset).toBe(0.5);
  });

  it('脏数据、单边配对、自己配自己都忽略', () => {
    const st = memStorage();
    for (const raw of ['{bad', 'null', '[]', JSON.stringify({ [ACC]: { partner: ORI, role: 'accompaniment', offset: 0, title: '' } }), JSON.stringify({ [ACC]: { partner: ACC, role: 'original' } })]) {
      st.setItem(PAIRS_KEY, raw);
      expect(getPair(loadPairs(st), ACC)).toBeNull();
    }
    expect(loadPairs(null)).toEqual({});
  });
});

describe('带偏移的进度换算', () => {
  it('原唱时间 = 伴奏时间 + offset', () => {
    expect(mapTime(60, 'accompaniment', 2.5)).toBe(62.5);
    expect(mapTime(62.5, 'original', 2.5)).toBe(60);
    expect(mapTime(30, 'accompaniment', -1.5)).toBe(28.5);
  });
  it('来回切换回到原位，偏移 0 时不变', () => {
    const t = mapTime(mapTime(83.4, 'accompaniment', 3), 'original', 3);
    expect(t).toBeCloseTo(83.4, 5);
    expect(mapTime(45, 'original', 0)).toBe(45);
  });
  it('不会换算成负数', () => {
    expect(mapTime(1, 'original', 3)).toBe(0);
    expect(mapTime(Number.NaN, 'original', 0)).toBe(0);
  });
});

describe('根据标题猜原唱 / 伴奏', () => {
  it('有伴奏 / 卡拉OK / Karaoke 标签的是伴奏', () => {
    expect(guessRoles(ACC_TITLE, ORI_TITLE)).toMatchObject({ current: 'accompaniment', pasted: 'original', guessed: true });
    expect(guessRoles(ORI_TITLE, ACC_TITLE)).toMatchObject({ current: 'original', pasted: 'accompaniment', guessed: true });
    expect(guessRoles('Song - Artist', 'Song - Artist (Karaoke Version)')).toMatchObject({ pasted: 'accompaniment' });
  });
  it('猜不出来：粘贴的当另一个版本（正在唱的当伴奏）', () => {
    expect(guessRoles('雨一直下 張宇', '張宇 雨一直下')).toEqual({ current: 'accompaniment', pasted: 'original', guessed: false });
  });
});

describe('标题：原唱、伴奏都显示同一个“歌名 · 歌手”', () => {
  it('配对后两边显示一样', () => {
    const map = paired();
    expect(pairDisplayTitle(map, ACC, ACC_TITLE)).toBe('雨一直下 · 張宇');
    expect(pairDisplayTitle(map, ORI, ORI_TITLE)).toBe('雨一直下 · 張宇');
  });
});

describe('刷新后记住当前是原唱还是伴奏', () => {
  const song = (videoId: string, title: string): QueueSong => ({ videoId, title, author: '', thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` });

  it('切到原唱后：刷新读回的正在唱是原唱，并从原唱的进度接着唱', () => {
    const st = memStorage();
    savePairs(paired(2), st);
    let q = enqueue(enqueue(EMPTY_QUEUE, song(ACC, ACC_TITLE)), song('abcdefghijk', 'next'));
    const key = q.current!.key;
    q = switchVersion(q, key, song(ORI, ORI_TITLE));
    expect(q.current!.key).toBe(key);
    saveProgress({ videoId: ORI, seconds: 62 }, st);
    st.setItem('q', serializeQueue(q));

    // —— 刷新 ——
    const restored = deserializeQueue(st.getItem('q'));
    const pairs = loadPairs(st);
    expect(restored.current!.videoId).toBe(ORI);
    expect(getPair(pairs, restored.current!.videoId)?.role).toBe('original');
    expect(resumeStart(restored.current!, loadProgress(st))).toBe(60);
    expect(restored.upcoming.map((i) => i.videoId)).toEqual(['abcdefghijk']);
  });

  it('已点里的一项也能先选好版本', () => {
    let q = enqueue(enqueue(EMPTY_QUEUE, song('abcdefghijk', 'now')), song(ACC, ACC_TITLE));
    const key = q.upcoming[0].key;
    q = switchVersion(q, key, song(ORI, ORI_TITLE));
    expect(q.upcoming[0]).toMatchObject({ key, videoId: ORI });
    expect(q.current!.videoId).toBe('abcdefghijk');
  });
});

describe('原唱、伴奏各记一个音量', () => {
  const DEFAULT = 80;

  it('在原唱上调只存给原唱，伴奏还是自己的', () => {
    let map = setVersionVolume(paired(), ACC, 60);
    map = setVersionVolume(map, ORI, 35);
    expect(versionVolume(map, ACC, DEFAULT)).toBe(60);
    expect(versionVolume(map, ORI, DEFAULT)).toBe(35);
    // 再调原唱，伴奏不变
    map = setVersionVolume(map, ORI, 40);
    expect(versionVolume(map, ACC, DEFAULT)).toBe(60);
    expect(versionVolume(map, ORI, DEFAULT)).toBe(40);
  });

  it('没调过的版本用当前全局默认值（默认值变了也跟着变）', () => {
    const map = setVersionVolume(paired(), ACC, 60);
    expect(versionVolume(map, ORI, DEFAULT)).toBe(80);
    expect(versionVolume(map, ORI, 55)).toBe(55);
    expect(versionVolume(paired(), ACC, 70)).toBe(70);
  });

  it('没配对的歌不记，始终用全局默认值', () => {
    const other = 'abcdefghijk';
    const map = setVersionVolume(paired(), other, 30);
    expect(map).toEqual(paired());
    expect(versionVolume(map, other, DEFAULT)).toBe(DEFAULT);
  });

  it('刷新后还记得各自的音量；没调过的仍然没有值', () => {
    const st = memStorage();
    savePairs(setVersionVolume(setOffset(paired(), ACC, 1), ORI, 42), st);
    const map = loadPairs(st);
    expect(versionVolume(map, ORI, DEFAULT)).toBe(42);
    expect(getPair(map, ACC)?.volume).toBeUndefined();
    expect(versionVolume(map, ACC, DEFAULT)).toBe(DEFAULT);
    expect(getPair(map, ACC)?.offset).toBe(1);
  });

  it('音量跟着视频走：互换角色、调对齐都不丢；取消配对后回到默认值', () => {
    let map = setVersionVolume(setVersionVolume(paired(), ACC, 60), ORI, 30);
    map = setOffset(swapRoles(map, ACC), ORI, 2);
    expect(getPair(map, ACC)).toMatchObject({ role: 'original', volume: 60 });
    expect(getPair(map, ORI)).toMatchObject({ role: 'accompaniment', volume: 30 });
    map = unpair(map, ACC);
    expect(versionVolume(map, ACC, DEFAULT)).toBe(DEFAULT);
  });

  it('越界和脏数据：限制在 0..100，非数字忽略', () => {
    expect(getPair(setVersionVolume(paired(), ACC, 130), ACC)?.volume).toBe(100);
    expect(getPair(setVersionVolume(paired(), ACC, -5), ACC)?.volume).toBe(0);
    const st = memStorage();
    const raw = JSON.parse(JSON.stringify(paired())) as Record<string, Record<string, unknown>>;
    raw[ACC].volume = 'loud';
    raw[ORI].volume = 55.6;
    st.setItem(PAIRS_KEY, JSON.stringify(raw));
    const map = loadPairs(st);
    expect(getPair(map, ACC)?.volume).toBeUndefined();
    expect(getPair(map, ORI)?.volume).toBe(56);
  });
});

describe('切换时的音量渐变', () => {
  it('分几步走到目标值，最后一步一定是目标值', () => {
    const steps = volumeRampSteps(80, 40, 240, 40);
    expect(steps).toHaveLength(6);
    expect(steps.at(-1)).toBe(40);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThan(steps[i - 1]);
    expect(volumeRampSteps(30, 90).at(-1)).toBe(90);
  });

  it('音量一样或起点读不到就直接设目标值', () => {
    expect(volumeRampSteps(50, 50)).toEqual([50]);
    expect(volumeRampSteps(NaN, 70)).toEqual([70]);
  });
});
