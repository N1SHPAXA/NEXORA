import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ToastProvider} from './components/ToastContext.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <ToastProvider>
      <App />
    </ToastProvider>
  </ErrorBoundary>
);
