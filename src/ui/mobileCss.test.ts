import { describe, expect, it } from 'vitest';
import { MQ_COMPACT, MQ_PHONE, MQ_PHONE_LANDSCAPE } from '../core/mobile';
import css from './styles.css?raw';
import html from '../../index.html?raw';

/** CSS 的 @media 和 core/mobile.ts 的 layoutFor 用同一套条件，免得两边改了一边 */
describe('窄屏布局的 CSS 和 layoutFor 一致', () => {
  it.each([MQ_PHONE, MQ_PHONE_LANDSCAPE, MQ_COMPACT])('styles.css 有 @media %s', (mq) => {
    expect(css).toContain(`@media ${mq}`);
  });

  it('手机布局里按钮点击区域至少 44px', () => {
    const phone = css.slice(css.indexOf(`@media ${MQ_PHONE}`));
    expect(phone).toMatch(/\.icon-btn\s*\{[^}]*width:\s*44px/);
  });

  it('适配 iPhone 安全区', () => {
    expect(html).toMatch(/name="viewport"[^>]*viewport-fit=cover/);
    for (const side of ['top', 'bottom', 'left', 'right']) expect(css).toContain(`env(safe-area-inset-${side})`);
  });
});
