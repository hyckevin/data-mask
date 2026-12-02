import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../brand/vi.css';
import './styles/app.css';
import './styles/daylight-override.css';
import { App } from './ui/App';

// 支持 ?theme=daylight 或用户本地浅色偏好（零闪烁切换）
if (typeof window !== 'undefined') {
  const params = new URLSearchParams(window.location.search);
  const urlTheme = params.get('theme');
  let savedTheme: string | null = null;
  try {
    savedTheme = localStorage.getItem('data-mask-theme-v1');
  } catch {
    // ignore
  }
  if (urlTheme === 'daylight' || (!urlTheme && savedTheme === 'daylight')) {
    document.documentElement.dataset.theme = 'daylight';
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
