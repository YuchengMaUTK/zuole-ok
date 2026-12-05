import { describe, expect, it } from 'vitest';
import { advance, EMPTY_QUEUE, enqueue, playNow, upcomingCount, type QueueSong, type QueueState } from './queue';
import { continueTarget, keepSingMounted, visibilityAction } from './session';

const song = (id: string): QueueSong => ({
  videoId: id.padEnd(11, '_'),
  title: `title ${id}`,
  author: '',
  thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
});
const build = (...names: string[]): QueueState => names.reduce((s, n) => enqueue(s, song(n)), EMPTY_QUEUE);

describe('已点 N 首：不算正在唱的那首', () => {
  it('正在唱 1 首 + 已点 2 首 → N = 2', () => {
    expect(upcomingCount(build('a', 'b', 'c'))).toBe(2);
  });
  it('只有正在唱的 → N = 0', () => {
    expect(upcomingCount(build('a'))).toBe(0);
  });
  it('切到下一首后 N 减 1', () => {
    expect(upcomingCount(advance(build('a', 'b', 'c')).state)).toBe(1);
  });
});

describe('keepSingMounted：回首页不卸载演唱页', () => {
  it('第一次进入演唱页才挂载', () => {
    expect(keepSingMounted(false, 'home', true)).toBe(false);
    expect(keepSingMounted(false, 'sing', true)).toBe(true);
  });
  it('挂载后回到首页仍保持挂载（播放器、麦克风不重建）', () => {
    expect(keepSingMounted(true, 'home', true)).toBe(true);
    expect(keepSingMounted(true, 'sing', true)).toBe(true);
  });
  it('没有正在唱的歌时不挂载', () => {
    expect(keepSingMounted(true, 'sing', false)).toBe(false);
  });
});

describe('continueTarget：首页“继续”', () => {
  it('正在唱 → 回到同一首（同一个 key，不换歌）', () => {
    const s = build('a', 'b');
    const r = continueTarget(s);
    expect(r.state).toBe(s);
    expect(r.target?.key).toBe(s.current?.key);
  });
  it('已唱完且已点还有歌 → 开始下一首', () => {
    const fin = { ...build('a', 'b'), finished: true };
    const r = continueTarget(fin);
    expect(r.target?.title).toBe('title b');
    expect(r.state.finished).toBe(false);
    expect(upcomingCount(r.state)).toBe(0);
  });
  it('已唱完且已点为空 → 停在当前这首', () => {
    const fin = advance(build('a')).state;
    expect(continueTarget(fin).target?.title).toBe('title a');
  });
  it('没有正在唱、已点有歌 → 唱第一首', () => {
    const s: QueueState = { current: null, upcoming: build('x', 'y').upcoming, finished: false };
    expect(continueTarget(s).target?.title).toBe('title y');
  });
  it('什么都没有 → null', () => {
    expect(continueTarget(EMPTY_QUEUE).target).toBeNull();
  });
});

/** 模拟一个 IFrame 播放器，只记录调用 */
class FakePlayer {
  time = 0;
  playing = true;
  calls: string[] = [];
  pauseVideo() {
    this.playing = false;
    this.calls.push('pause');
  }
  playVideo() {
    this.playing = true;
    this.calls.push('play');
  }
  seekTo(t: number) {
    this.time = t;
    this.calls.push(`seek:${t}`);
  }
  loadVideoById() {
    this.time = 0;
    this.calls.push('load');
  }
}

function apply(p: FakePlayer, action: ReturnType<typeof visibilityAction>) {
  if (action === 'pause') p.pauseVideo();
  if (action === 'resume') p.playVideo();
}

describe('visibilityAction：回首页再继续，从离开时的进度接着唱', () => {
  it('隐藏 → pause；同一首重新显示 → 只 play，不 seek、不重新加载', () => {
    const s = build('a', 'b');
    const key = s.current!.key;
    const p = new FakePlayer();
    p.time = 83.4; // 唱到 1:23
    apply(p, visibilityAction(true, false, key, key));
    expect(p.playing).toBe(false);
    // 在首页加了一首歌，正在唱的不变
    const s2 = enqueue(s, song('c'));
    apply(p, visibilityAction(false, true, key, continueTarget(s2).target!.key));
    expect(p.calls).toEqual(['pause', 'play']);
    expect(p.time).toBe(83.4);
    expect(p.playing).toBe(true);
  });
  it('显示状态没变 → 什么都不做', () => {
    expect(visibilityAction(true, true, 'k', 'k')).toBeNull();
    expect(visibilityAction(false, false, 'k', 'k')).toBeNull();
  });
  it('回来时已经换了歌 → 交给切歌逻辑（不在这里 play 旧的）', () => {
    expect(visibilityAction(false, true, 'old', 'new')).toBeNull();
    expect(visibilityAction(false, true, null, 'new')).toBeNull();
  });
});

describe('playNow 的起始秒数', () => {
  it('只记在这一项上，不持久化', () => {
    const s = playNow(EMPTY_QUEUE, song('a'), 90);
    expect(s.current?.start).toBe(90);
    expect(playNow(EMPTY_QUEUE, song('a')).current?.start).toBeUndefined();
  });
});
