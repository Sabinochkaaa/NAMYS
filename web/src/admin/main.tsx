import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter/wght.css';
import '../styles.css';
import './admin.css';
import AdminApp from './AdminApp';
import { ErrorBoundary } from '../components/ErrorBoundary';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary><AdminApp /></ErrorBoundary>
  </StrictMode>,
);
