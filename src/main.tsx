import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { ErrorBoundary } from './ui/ErrorBoundary';
import './ui/styles.css';
import { loopbackRedirectUrl } from './core/origin';

// 见 core/origin.ts：用 localhost 而不是 127.0.0.1 作为页面来源，避免部分视频嵌入报错 150
const redirect = loopbackRedirectUrl(location.href);
if (redirect) location.replace(redirect);

if (!redirect) createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
