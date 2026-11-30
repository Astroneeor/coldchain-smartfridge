import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { Store } from './store';
import { useTheme } from './theme';

interface Ctx {
  store: Store;
  /** Bumps after any write so screens reload. */
  version: number;
  changed: () => void;
}

const StoreCtx = createContext<Ctx | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [store, setStore] = useState<Store | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const changed = useCallback(() => setVersion((v) => v + 1), []);
  const c = useTheme();

  useEffect(() => {
    Store.open().then(setStore, (e) => setError(String(e)));
  }, []);

  if (error) {
    return <View style={{ flex: 1, padding: 24, backgroundColor: c.bg }}><Text style={{ color: c.bad }}>Couldn't open storage: {error}</Text></View>;
  }
  if (!store) {
    return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg }}><ActivityIndicator /></View>;
  }
  return <StoreCtx.Provider value={{ store, version, changed }}>{children}</StoreCtx.Provider>;
}

export function useStore(): Ctx {
  const v = useContext(StoreCtx);
  if (!v) throw new Error('useStore outside StoreProvider');
  return v;
}

/** Runs an async loader whenever deps or the store version change. */
export function useLoad<T>(load: (store: Store) => Promise<T>, deps: unknown[]): T | undefined {
  const { store, version } = useStore();
  const [value, setValue] = useState<T>();
  useEffect(() => {
    let live = true;
    load(store).then((v) => live && setValue(v));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, version, ...deps]);
  return value;
}
