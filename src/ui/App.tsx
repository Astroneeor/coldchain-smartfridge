import { useEffect, useState } from 'preact/hooks';
import { Store, indexedDbPersistence } from '../db/db';
import { ImportScreen } from './ImportScreen';
import { LiveScreen } from './LiveScreen';
import { TripDetail } from './TripDetail';
import { TripEditor } from './TripEditor';
import { TripsList } from './TripsList';

export type Route =
  | { name: 'trips' }
  | { name: 'import' }
  | { name: 'live' }
  | { name: 'trip'; id: number }
  | { name: 'edit'; id: number }
  | { name: 'new'; device: string; from: number; to: number };

export function parseRoute(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  const q = new URLSearchParams(query);
  if (parts[0] === 'import') return { name: 'import' };
  if (parts[0] === 'live') return { name: 'live' };
  if (parts[0] === 'new' && q.get('device')) {
    return { name: 'new', device: q.get('device')!, from: Number(q.get('from')), to: Number(q.get('to')) };
  }
  if (parts[0] === 'trip' && parts[1]) {
    const id = Number(parts[1]);
    return parts[2] === 'edit' ? { name: 'edit', id } : { name: 'trip', id };
  }
  return { name: 'trips' };
}

export function go(hash: string) {
  location.hash = hash;
}

export function App() {
  const [store, setStore] = useState<Store | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [route, setRoute] = useState<Route>(parseRoute(location.hash));
  const [version, setVersion] = useState(0);
  const changed = () => setVersion((v) => v + 1);

  useEffect(() => {
    Store.open({ wasmUrl: `${import.meta.env.BASE_URL}sql-wasm.wasm`, persistence: indexedDbPersistence() })
      .then(async (s) => {
        await s.prune();
        setStore(s);
      })
      .catch((e) => setError(String(e)));
    const onHash = () => {
      setRoute(parseRoute(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  if (error) return <main class="wrap"><p class="error">Could not open local storage: {error}</p></main>;
  if (!store) return <main class="wrap"><p class="muted">Loading…</p></main>;

  const props = { store, changed, version };
  return (
    <>
      <header class="top">
        <a class="brand" href="#/">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v13.5M9 5h3M9 8h3M9 11h3M12 22a4 4 0 0 0 2-7.5V4a2 2 0 0 0-4 0v10.5A4 4 0 0 0 12 22z" /></svg>
          Cold-chain trips
        </a>
        <nav class="top-actions">
          {route.name !== 'live' && <a class="btn small" href="#/live">Live</a>}
          {route.name !== 'import' && <a class="btn primary small" href="#/import">Get data from box</a>}
        </nav>
      </header>
      <main class="wrap">
        {route.name === 'trips' && <TripsList {...props} />}
        {route.name === 'import' && <ImportScreen {...props} />}
        {route.name === 'live' && <LiveScreen />}
        {route.name === 'trip' && <TripDetail {...props} id={route.id} />}
        {route.name === 'edit' && <TripEditor {...props} tripId={route.id} />}
        {route.name === 'new' && <TripEditor {...props} device={route.device} from={route.from} to={route.to} />}
      </main>
    </>
  );
}

export interface ScreenProps {
  store: Store;
  changed: () => void;
  version: number;
}
