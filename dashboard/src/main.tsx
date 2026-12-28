import { createRoot } from 'react-dom/client';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { auth, logout, profile, queries } from './lib/api';
import { Console } from './app/Console';
import { Login } from './features/Auth';
import { Loading } from './components/ui';
import '@fontsource-variable/inter';
import './styles/main.css';

function App() {
  const session = auth.use();
  const q = useQuery({
    queryKey: ['profile'],
    queryFn: profile,
    enabled: !!session,
    retry: false,
  });
  if (!session) return <Login />;
  if (q.isPending) return <Loading />;
  if (
    q.error ||
    !q.data?.user ||
    !['ADMIN', 'STREAMER', 'USER', 'VIEWER'].includes(q.data.user.role)
  )
    return (
      <main className="login">
        <section className="panel pad stack">
          <h1>Session unavailable</h1>
          <p>{q.error?.message || 'A dashboard account is required.'}</p>
          <button onClick={() => void q.refetch()}>Retry</button>
          <button onClick={logout}>Sign out</button>
        </section>
      </main>
    );
  return <Console user={q.data.user} key={q.data.user.id} />;
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}>
    <App />
  </QueryClientProvider>,
);
