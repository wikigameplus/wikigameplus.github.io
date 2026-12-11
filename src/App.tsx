import { createBrowserRouter, NavLink, Outlet, RouterProvider } from 'react-router';
import { Icon } from './components/Icon';
import { useAuth } from './lib/firebase/useAuth';
import { Challenges } from './pages/Challenges';
import { Custom } from './pages/Custom';
import { History } from './pages/History';
import { Home } from './pages/Home';
import { Play } from './pages/Play';

function Layout() {
  const { user, configured } = useAuth();
  return (
    <div className="app">
      <header className="topnav">
        <NavLink to="/" className="brand">
          <Icon name="globe" size={22} className="brand-icon" />
          <span>
            WikiGame<span className="plus">+</span>
          </span>
        </NavLink>
        <nav>
          <NavLink to="/daily">Daily</NavLink>
          <NavLink to="/play?mode=standard">Play</NavLink>
          <NavLink to="/challenges">Challenges</NavLink>
          <NavLink to="/custom">Custom</NavLink>
          <NavLink to="/history">History</NavLink>
        </nav>
        {configured && (
          <NavLink to="/account" className="account-link">
            {user && !user.isAnonymous ? (user.displayName ?? 'Account') : 'Sign in'}
          </NavLink>
        )}
      </header>
      <main>
        <Outlet />
      </main>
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
      { path: '/challenges', element: <Challenges /> },
      { path: '/custom', element: <Custom /> },
      { path: '/history', element: <History /> },
      { path: '/analysis/:gameId', lazy: async () => ({ Component: (await import('./pages/Analysis')).AnalysisPage }) },
      { path: '/account', lazy: async () => ({ Component: (await import('./pages/Account')).Account }) },
      { path: '*', element: <Home /> },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
