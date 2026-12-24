import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Dialogos } from './ui/Dialogos';
import './index.css';
import './identidade.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <Dialogos />
  </StrictMode>,
);
