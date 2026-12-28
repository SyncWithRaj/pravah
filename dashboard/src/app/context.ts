import { createBrowserHistory } from '@tanstack/history';
import { createContext, useContext } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import type { Asset, User, Nodes, Catalog } from '../lib/types';
import type { useLive } from '../lib/live';
import type { useTransfer } from '../features/transfer';

export const history = createBrowserHistory();
export const go = (page: string) => history.push('/' + page);
interface State extends ReturnType<typeof useLive> {
  user: User;
  admin: boolean;
  canUpload: boolean;
  present: boolean;
  nodes: UseQueryResult<Nodes>;
  catalog: UseQueryResult<Catalog>;
  page: number;
  setPage: (p: number) => void;
  file?: Asset;
  select: (id: string) => void;
  transfer: ReturnType<typeof useTransfer>;
}
export const Context = createContext<State | null>(null);
export function useApp() {
  return useContext(Context)!;
}
