import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../brand/vi.css';
import './styles/app.css';
import './styles/daylight-override.css';
import { App } from './ui/App';

// 支持 ?theme=daylight（嵌入 localtools 晴空桌面时零闪烁切换浅色主题）
if (typeof window !== 'undefined') {
  const params = new URLSearchParams(window.location.search);
  if (params.get('theme') === 'daylight') {
    document.documentElement.dataset.theme = 'daylight';
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
