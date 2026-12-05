import { describe, expect, it } from 'vitest';
import { isIpHost, loopbackRedirectUrl } from './origin';

describe('loopbackRedirectUrl', () => {
  it('127.0.0.1 → localhost，保留端口、路径和 hash', () => {
    expect(loopbackRedirectUrl('http://127.0.0.1:5288/#/sing/mNKW_JjGnNQ?t=3')).toBe(
      'http://localhost:5288/#/sing/mNKW_JjGnNQ?t=3',
    );
    expect(loopbackRedirectUrl('http://[::1]:5288/')).toBe('http://localhost:5288/');
  });
  it('其他主机不跳转', () => {
    expect(loopbackRedirectUrl('http://localhost:5288/')).toBeNull();
    expect(loopbackRedirectUrl('https://ktv.example.com/')).toBeNull();
    expect(loopbackRedirectUrl('http://192.168.1.2:5288/')).toBeNull();
    expect(loopbackRedirectUrl('file:///index.html')).toBeNull();
    expect(loopbackRedirectUrl('not a url')).toBeNull();
  });
  it('isIpHost', () => {
    expect(isIpHost('127.0.0.1')).toBe(true);
    expect(isIpHost('[::1]')).toBe(true);
    expect(isIpHost('localhost')).toBe(false);
  });
});
