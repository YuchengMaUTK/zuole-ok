import { describe, expect, it } from 'vitest';
import { MIN_RESUME_SECONDS, PROGRESS_KEY, RESUME_REWIND_SECONDS, clearProgress, loadProgress, resumeStart, saveProgress } from './progress';

function memStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe('刷新后接着唱', () => {
  it('存进度 → 刷新 → 同一首从上次位置（回退两秒）接着唱', () => {
    const st = memStorage();
    saveProgress({ videoId: 'abcdefghijk', seconds: 83.7 }, st);
    const saved = loadProgress(st);
    expect(saved).toEqual({ videoId: 'abcdefghijk', seconds: 83 });
    expect(resumeStart({ videoId: 'abcdefghijk' }, saved)).toBe(83 - RESUME_REWIND_SECONDS);
  });

  it('不是同一首、没存过、刚开头：从头唱', () => {
    const st = memStorage();
    expect(resumeStart({ videoId: 'abcdefghijk' }, loadProgress(st))).toBe(0);
    saveProgress({ videoId: 'zzzzzzzzzzz', seconds: 120 }, st);
    expect(resumeStart({ videoId: 'abcdefghijk' }, loadProgress(st))).toBe(0);
    saveProgress({ videoId: 'abcdefghijk', seconds: MIN_RESUME_SECONDS - 1 }, st);
    expect(resumeStart({ videoId: 'abcdefghijk' }, loadProgress(st))).toBe(0);
  });

  it('链接里带 t= 时听链接的', () => {
    expect(resumeStart({ videoId: 'abcdefghijk', start: 30 }, { videoId: 'abcdefghijk', seconds: 90 })).toBe(30);
  });

  it('唱完 / 换歌后清掉进度', () => {
    const st = memStorage();
    saveProgress({ videoId: 'abcdefghijk', seconds: 60 }, st);
    clearProgress(st);
    expect(loadProgress(st)).toBeNull();
  });

  it('脏数据当作没存过', () => {
    const st = memStorage();
    for (const raw of ['{bad', '{"videoId":3,"seconds":10}', '{"videoId":"a","seconds":-5}', '{"videoId":"a","seconds":"x"}', 'null']) {
      st.setItem(PROGRESS_KEY, raw);
      expect(loadProgress(st)).toBeNull();
    }
    expect(loadProgress(null)).toBeNull();
  });
});
