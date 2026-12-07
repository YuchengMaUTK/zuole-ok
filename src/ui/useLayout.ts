import { useEffect, useState } from 'react';
import { layoutFor, type Layout } from '../core/mobile';

/** 按实际视口大小（不看设备型号）算布局档位；转屏、折叠屏展开 / 合上时跟着变 */
export function useLayout(): Layout {
  const [layout, setLayout] = useState<Layout>(() => layoutFor(window.innerWidth, window.innerHeight));
  useEffect(() => {
    const update = () => setLayout(layoutFor(window.innerWidth, window.innerHeight));
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);
  return layout;
}
