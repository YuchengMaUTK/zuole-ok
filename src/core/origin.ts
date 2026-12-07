/**
 * YouTube 对以 IP 地址作为来源（如 http://127.0.0.1:5288）的嵌入更严格：
 * 部分有版权管理的伴奏视频会直接报错 150，而同一台机器用 http://localhost 打开则可以正常播放。
 * 开发服务器仍然只监听 127.0.0.1，这里只是把浏览器地址栏里的主机名换成 localhost。
 * 只认主机名正好是 127.0.0.1：发布到任何域名上都不会跳转。
 */
export function loopbackRedirectUrl(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.hostname !== '127.0.0.1') return null;
  url.hostname = 'localhost';
  return url.toString();
}

export function isIpHost(hostname: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.startsWith('[');
}
