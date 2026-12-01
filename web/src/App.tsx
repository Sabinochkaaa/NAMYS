import { lazy, Suspense } from 'react';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { I18nProvider, useI18n } from './i18n';
import { ConfigProvider } from './config';
import { Layout } from './components/Layout';
import Home from './pages/Home';
import { ErrorBoundary } from './components/ErrorBoundary';

const Report = lazy(() => import('./pages/Report'));
const Status = lazy(() => import('./pages/Status'));
const Stats = lazy(() => import('./pages/Stats'));
const Docs = lazy(() => import('./pages/Docs'));
const Relief = lazy(() => import('./relief/ReliefBoundary'));

function NotFound() {
  const { t } = useI18n();
  return (
    <div className="wrap page doc">
      <h1>{t.notFound}</h1>
      <p><Link to="/">{t.toHome}</Link></p>
    </div>
  );
}

function Loading() {
  const { t } = useI18n();
  return <div className="wrap page" role="status"><span className="spinner" aria-hidden="true" /> {t.loading}</div>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <I18nProvider>
        <ConfigProvider>
          <BrowserRouter>
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route element={<Layout />}>
                  <Route index element={<Home />} />
                  <Route path="report" element={<Report />} />
                  <Route path="status" element={<Status />} />
                  <Route path="stats" element={<Stats />} />
                  <Route path="relief" element={<Relief />} />
                  <Route path="privacy" element={<Docs kind="privacy" />} />
                  <Route path="rules" element={<Docs kind="rules" />} />
                  <Route path="limits" element={<Docs kind="limits" />} />
                  <Route path="help" element={<Docs kind="help" />} />
                  <Route path="*" element={<NotFound />} />
                </Route>
              </Routes>
            </Suspense>
          </BrowserRouter>
        </ConfigProvider>
      </I18nProvider>
    </ErrorBoundary>
  );
}
