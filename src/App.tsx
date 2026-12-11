import { Link, createBrowserRouter, Outlet, RouterProvider } from 'react-router';
import { Icon } from './components/Icon';
import { useAuth } from './lib/firebase/useAuth';
import { Custom } from './pages/Custom';
import { History } from './pages/History';
import { Home } from './pages/Home';
import { Play } from './pages/Play';

function Layout() {
  const { user, configured } = useAuth();
  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="brand">
          <Icon name="globe" size={22} className="brand-icon" />
          <span>
            wikigame<span className="plus">+</span>
          </span>
        </Link>
        <span className="spacer" />
        <Link to="/history" className="topbar-link">
          your games
        </Link>
        {configured && (
          <Link to="/account" className="btn btn-primary">
            {user && !user.isAnonymous ? (user.displayName ?? 'Account') : 'Sign in'}
          </Link>
        )}
      </header>
      <main>
        <Outlet />
      </main>
      <footer className="footer">
        <span>© {new Date().getFullYear()} wikigame+</span>
        <span className="spacer" />
        <Link to="/multiplayer">multiplayer</Link>
        <Link to="/custom">custom puzzle</Link>
        <Link to="/history">history</Link>
        <a href="https://en.wikipedia.org/wiki/Wikiracing" target="_blank" rel="noreferrer">
          about wikiracing
        </a>
        <span>Article text from Wikipedia, CC BY-SA</span>
      </footer>
    </div>
  );
}

const router = createBrowserRouter([
  {
    element: <Layout />,
    hydrateFallbackElement: <div className="page"><span className="spinner" /></div>,
    children: [
      { path: '/', element: <Home /> },
      { path: '/play', element: <Play /> },
      // Route-level code splitting: ECharts, Firebase and the analysis engine stay out of the initial bundle.
      { path: '/daily', lazy: async () => ({ Component: (await import('./pages/Daily')).Daily }) },
      { path: '/custom', element: <Custom /> },
      { path: '/history', element: <History /> },
      { path: '/analysis/:gameId', lazy: async () => ({ Component: (await import('./pages/Analysis')).AnalysisPage }) },
      { path: '/multiplayer', lazy: async () => ({ Component: (await import('./pages/Multiplayer')).Multiplayer }) },
      { path: '/room/:code', lazy: async () => ({ Component: (await import('./pages/Room')).Room }) },
      { path: '/account', lazy: async () => ({ Component: (await import('./pages/Account')).Account }) },
      { path: '*', element: <Home /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
