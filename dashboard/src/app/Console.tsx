import { useEffect, useState } from 'react';
import { Context } from './context';
import { Layout } from './Layout';
import { useData } from '../lib/api';
import type { Catalog, Nodes, User } from '../lib/types';
import { useLive } from '../lib/live';
import { useTransfer } from '../features/transfer';
import { results } from '../features/Delivery';
export function Console({ user }: { user: User }) {
  const live = useLive();
  useEffect(() => () => results.set([]), []);
  const [page, setPage] = useState(1),
    [id, select] = useState(''),
    [present, setPresent] = useState(false);
  const nodes = useData<Nodes>('/admin/health/nodes', 5000);
  const catalog = useData<Catalog>(
    '/metadata/files?page=' + page + '&limit=50',
    user.role === 'ADMIN' ? 30000 : 0,
  );
  const files = catalog.data?.data || [];
  const file =
    files.find((f) => f.id === id) || files.find((f) => f.currentVersion);
  const transfer = useTransfer(user.id, (id) => {
    setPage(1);
    select(id);
  });
  const admin = user.role === 'ADMIN',
    canUpload = admin || user.role === 'STREAMER';
  useEffect(() => {
    if (page > 1 && catalog.data && !catalog.data.data.length)
      setPage(page - 1);
  }, [catalog.data, page]);
  useEffect(() => {
    if (transfer.active) {
      const alert = (e: BeforeUnloadEvent) => e.preventDefault();
      window.addEventListener('beforeunload', alert);
      return () => window.removeEventListener('beforeunload', alert);
    }
  }, [transfer.active]);
  return (
    <Context.Provider
      value={{
        ...live,
        user,
        nodes,
        catalog,
        page,
        setPage,
        file,
        select,
        admin,
        canUpload,
        transfer,
        present,
      }}
    >
      <Layout presentMode={() => setPresent(!present)} />
    </Context.Provider>
  );
}
