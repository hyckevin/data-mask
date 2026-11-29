import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../brand/vi.css';
import './styles/app.css';
import { App } from './ui/App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
