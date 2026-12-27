import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import { Analytics } from '@vercel/analytics/react';
import App from './App.tsx';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { installAutoHideScrollbar } from './lib/autoHideScrollbar';
import { installSaveShortcut } from './lib/saveShortcut';
import { installServiceWorkerUpdates } from './lib/swRegister';
import './index.css';

installAutoHideScrollbar();
installSaveShortcut();
installServiceWorkerUpdates();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary label="The application">
      <App />
    </ErrorBoundary>
    <Analytics />
  </StrictMode>,
);
