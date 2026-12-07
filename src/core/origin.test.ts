import { describe, expect, it } from 'vitest';
import { isIpHost, loopbackRedirectUrl } from './origin';

describe('loopbackRedirectUrl', () => {
  it('127.0.0.1 → localhost，保留端口、路径和 hash', () => {
    expect(loopbackRedirectUrl('http://127.0.0.1:5288/#/sing/mNKW_JjGnNQ?t=3')).toBe(
      'http://localhost:5288/#/sing/mNKW_JjGnNQ?t=3',
    );
    expect(loopbackRedirectUrl('http://127.0.0.1:4288/zuole-oki/#/sing/mNKW_JjGnNQ')).toBe(
      'http://localhost:4288/zuole-oki/#/sing/mNKW_JjGnNQ',
    );
    expect(loopbackRedirectUrl('http://127.0.0.1/')).toBe('http://localhost/');
  });
  it('只有主机名正好是 127.0.0.1 才跳转，其他任何主机都不跳', () => {
    for (const href of [
      'http://localhost:5288/',
      'http://localhost:4288/zuole-oki/#/sing/mNKW_JjGnNQ',
      'https://example.com/',
      'https://example.com/zuole-oki/#/sing/mNKW_JjGnNQ',
      'https://zuole-oki.example.github.io/zuole-oki/',
      'https://127.0.0.1.example.com/',
      'https://example.com/?next=http://127.0.0.1/',
      'https://example.com/#http://127.0.0.1:5288/',
      'http://127.0.0.2:5288/',
      'http://[::1]:5288/',
      'http://192.168.1.2:5288/',
      'http://0.0.0.0:5288/',
      'file:///index.html',
      'not a url',
    ]) {
      expect(loopbackRedirectUrl(href), href).toBeNull();
    }
  });
  it('isIpHost', () => {
    expect(isIpHost('127.0.0.1')).toBe(true);
    expect(isIpHost('[::1]')).toBe(true);
    expect(isIpHost('localhost')).toBe(false);
    expect(isIpHost('example.com')).toBe(false);
  });
});
