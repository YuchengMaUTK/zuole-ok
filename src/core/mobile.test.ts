import { describe, expect, it } from 'vitest';
import {
  autoplayStalled,
  canFullscreenElement,
  canReadClipboard,
  headphoneTip,
  iosDevice,
  isMobileDevice,
  layoutFor,
  queueOpenByDefault,
  readClipboardText,
  volumeControllable,
  volumeKeyHint,
} from './mobile';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1',
  ipadOld: 'Mozilla/5.0 (iPad; CPU OS 12_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1 Mobile/15E148 Safari/604.1',
  // iPadOS 13+ 默认“请求桌面网站”：和 Mac 上的 Safari 一模一样
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
};

describe('窄屏布局切换', () => {
  it.each([
    [390, 844, 'phone'],
    [375, 667, 'phone'],
    [768, 1024, 'phone'],
    [844, 390, 'phone-landscape'],
    [667, 375, 'phone-landscape'],
    [932, 430, 'phone-landscape'],
    [820, 1180, 'tablet'],
    [1024, 768, 'tablet'],
    [769, 900, 'tablet'],
    [1180, 820, 'desktop'],
    [1280, 720, 'desktop'],
    [1440, 900, 'desktop'],
  ] as const)('%i×%i → %s', (w, h, want) => {
    expect(layoutFor(w, h)).toBe(want);
  });

  it('折叠屏：外屏像手机，内屏接近方形', () => {
    // iPhone Duo（CSS 尺寸按 3 倍推算）
    expect(layoutFor(466, 678)).toBe('phone');
    expect(layoutFor(678, 466)).toBe('phone-landscape');
    expect(layoutFor(626, 890)).toBe('phone');
    expect(layoutFor(890, 626)).toBe('tablet');
    // Galaxy Z Fold 6（Chrome DevTools 设备列表）
    expect(layoutFor(412, 968)).toBe('phone');
    expect(layoutFor(744, 860)).toBe('phone');
    expect(layoutFor(860, 744)).toBe('tablet');
  });

  it('手机上已点默认收起，桌面 / 平板 / 折叠屏内屏默认展开', () => {
    expect(queueOpenByDefault(390, 844)).toBe(false);
    expect(queueOpenByDefault(466, 678)).toBe(false);
    expect(queueOpenByDefault(844, 390)).toBe(false);
    expect(queueOpenByDefault(626, 890)).toBe(true);
    expect(queueOpenByDefault(744, 860)).toBe(true);
    expect(queueOpenByDefault(820, 1180)).toBe(true);
    expect(queueOpenByDefault(1440, 900)).toBe(true);
  });
});

describe('iOS 下隐藏伴奏音量滑杆', () => {
  it('iPhone（Safari 和 iOS 上的 Chrome 都是 WebKit）', () => {
    expect(iosDevice({ userAgent: UA.iphone, maxTouchPoints: 5 })).toBe('iphone');
    expect(iosDevice({ userAgent: UA.iphoneChrome, maxTouchPoints: 5 })).toBe('iphone');
    expect(volumeControllable({ userAgent: UA.iphone })).toBe(false);
    expect(volumeKeyHint({ userAgent: UA.iphone })).toBe('用手机音量键调');
  });

  it('老 iPad：UA 里有 iPad', () => {
    expect(iosDevice({ userAgent: UA.ipadOld, maxTouchPoints: 5 })).toBe('ipad');
    expect(volumeControllable({ userAgent: UA.ipadOld })).toBe(false);
  });

  it('iPadOS 13+ 伪装成 Mac：靠 maxTouchPoints 认出来', () => {
    const ipad = { userAgent: UA.mac, platform: 'MacIntel', maxTouchPoints: 5 };
    expect(iosDevice(ipad)).toBe('ipad');
    expect(volumeControllable(ipad)).toBe(false);
    expect(volumeKeyHint(ipad)).toBe('用 iPad 音量键调');
  });

  it('真 Mac（没有触控）照常显示滑杆', () => {
    const mac = { userAgent: UA.mac, platform: 'MacIntel', maxTouchPoints: 0 };
    expect(iosDevice(mac)).toBeNull();
    expect(volumeControllable(mac)).toBe(true);
    expect(volumeKeyHint(mac)).toBeNull();
    // maxTouchPoints 没有（老浏览器）也当成 Mac
    expect(volumeControllable({ userAgent: UA.mac, platform: 'MacIntel' })).toBe(true);
  });

  it('Android / Windows 能调', () => {
    expect(volumeControllable({ userAgent: UA.android, maxTouchPoints: 5 })).toBe(true);
    expect(volumeControllable({ userAgent: UA.windows, maxTouchPoints: 10 })).toBe(true);
    expect(volumeControllable(undefined)).toBe(true);
  });
});

describe('手机上第一次开麦的提示', () => {
  it('手机 / 平板说有线和蓝牙的区别', () => {
    expect(isMobileDevice({ userAgent: UA.iphone })).toBe(true);
    expect(isMobileDevice({ userAgent: UA.android })).toBe(true);
    expect(isMobileDevice({ userAgent: UA.mac, platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true);
    expect(isMobileDevice({ userAgent: UA.mac, platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false);
    expect(headphoneTip(true)).toBe('手机上建议戴有线耳机；蓝牙耳机延迟大');
    expect(headphoneTip(false)).toBe('建议戴耳机唱');
  });
});

describe('粘贴按钮', () => {
  it('不支持 clipboard.readText 时隐藏', () => {
    expect(canReadClipboard(undefined)).toBe(false);
    expect(canReadClipboard({})).toBe(false);
    expect(canReadClipboard({ clipboard: null })).toBe(false);
    expect(canReadClipboard({ clipboard: {} })).toBe(false);
    expect(canReadClipboard({ clipboard: { readText: 'nope' } })).toBe(false);
  });

  it('支持时显示；非安全上下文（http + IP）隐藏', () => {
    const nav = { clipboard: { readText: async () => 'x' } };
    expect(canReadClipboard(nav)).toBe(true);
    expect(canReadClipboard(nav, false)).toBe(false);
  });

  it('读失败（拒绝权限）静默返回空，不抛错', async () => {
    const denied = {
      clipboard: {
        readText: () => Promise.reject(new DOMException('denied', 'NotAllowedError')),
      },
    };
    await expect(readClipboardText(denied)).resolves.toBe('');
    const throws = {
      clipboard: {
        readText: () => {
          throw new Error('sync');
        },
      },
    };
    await expect(readClipboardText(throws)).resolves.toBe('');
    await expect(readClipboardText({})).resolves.toBe('');
    await expect(readClipboardText(undefined)).resolves.toBe('');
  });

  it('读到的内容去掉首尾空白；this 指向 clipboard', async () => {
    const clipboard = {
      value: '  https://youtu.be/dQw4w9WgXcQ \n',
      readText(this: { value: string }) {
        return Promise.resolve(this.value);
      },
    };
    await expect(readClipboardText({ clipboard })).resolves.toBe('https://youtu.be/dQw4w9WgXcQ');
  });
});

describe('全屏按钮', () => {
  const fn = () => undefined;
  it('iPhone：没有元素全屏 → 隐藏，退回播放器自己的全屏', () => {
    expect(canFullscreenElement({}, {})).toBe(false);
    expect(canFullscreenElement({ fullscreenEnabled: false }, { requestFullscreen: fn })).toBe(false);
    expect(canFullscreenElement(undefined, { requestFullscreen: fn })).toBe(false);
    expect(canFullscreenElement({ fullscreenEnabled: true }, null)).toBe(false);
  });
  it('标准 API 或 webkit 前缀（iPad Safari）都算支持', () => {
    expect(canFullscreenElement({ fullscreenEnabled: true }, { requestFullscreen: fn })).toBe(true);
    expect(canFullscreenElement({ webkitFullscreenEnabled: true }, { webkitRequestFullscreen: fn })).toBe(true);
  });
});

describe('自动播放被拦时显示“点一下继续”', () => {
  const t0 = 1_000_000;
  it('想播放但一直停在未开始 / 已就绪，过了等待时间才显示', () => {
    for (const state of [-1, 5, null]) {
      expect(autoplayStalled({ state, wantPlaySince: t0, now: t0 + 1000 })).toBe(false);
      expect(autoplayStalled({ state, wantPlaySince: t0, now: t0 + 3000 })).toBe(true);
    }
  });
  it('收到 onAutoplayBlocked 不必等', () => {
    expect(autoplayStalled({ state: -1, wantPlaySince: t0, now: t0 + 10, blockedEvent: true })).toBe(true);
  });
  it('放起来了 / 缓冲中 / 暂停 / 结束 / 不想播放：不显示', () => {
    for (const state of [1, 3, 2, 0]) expect(autoplayStalled({ state, wantPlaySince: t0, now: t0 + 60_000, blockedEvent: true })).toBe(false);
    expect(autoplayStalled({ state: -1, wantPlaySince: null, now: t0 + 60_000, blockedEvent: true })).toBe(false);
  });
});
