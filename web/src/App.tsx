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
const Legal = lazy(() => import('./pages/Legal'));
const Play = lazy(() => import('./pages/Play'));
const AdminApp = lazy(() => import('./admin/AdminApp'));

function NotFound() {
  const { t } = useI18n();
  return (
    <div className="wrap legal">
      <h1>{t.notFound}</h1>
      <p><Link to="/">{t.toHome}</Link></p>
    </div>
  );
}

function Loading() {
  const { t } = useI18n();
  return <div className="wrap" style={{ padding: '48px 24px' }}>{t.loading}</div>;
}

export default function App() {
  return (
    <ErrorBoundary>
    <I18nProvider>
      <ConfigProvider>
        <BrowserRouter>
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/admin/*" element={<AdminApp />} />
              <Route element={<Layout />}>
                <Route index element={<Home />} />
                <Route path="report" element={<Report />} />
                <Route path="status" element={<Status />} />
                <Route path="stats" element={<Stats />} />
                <Route path="play" element={<Play />} />
                <Route path="privacy" element={<Legal kind="privacy" />} />
                <Route path="rules" element={<Legal kind="rules" />} />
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
