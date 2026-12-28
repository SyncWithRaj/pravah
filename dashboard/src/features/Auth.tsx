import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { ArrowRight } from 'lucide-react';
import { api, save, auth, environment } from '../lib/api';

export function Login() {
  const [signup, toggle] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<{ identifier: string; password: string; email: string }>();
  return (
    <main className="login">
      <form
        className="panel stack"
        onSubmit={handleSubmit(async ({ identifier, password, email }) => {
          try {
            if (signup) {
              const data = z
                .object({
                  username: z.string().min(3),
                  password: z.string().min(8),
                  email: z.email(),
                })
                .safeParse({ username: identifier, password, email });
              if (!data.success) {
                setError('root', {
                  message:
                    'Enter a valid email, a username of at least 3 characters and an 8+ character password.',
                });
                return;
              }
              await api('/auth/register', { data: data.data, anonymous: true });
            }
            const result = await api<NonNullable<ReturnType<typeof auth.read>>>(
              '/auth/login',
              { data: { identifier, password }, anonymous: true },
            );
            save(result);
          } catch (e) {
            setError('root', {
              message: e instanceof Error ? e.message : 'Sign in failed',
            });
          }
        })}
      >
        <div className="brand">
          <img src="/mark.svg" alt="" />
          Pravah
        </div>
        <div>
          <h1>{signup ? 'Create account' : 'Sign in to Pravah'}</h1>
          <p>CDN console · {environment}</p>
        </div>
        {signup && (
          <label>
            Email
            <input
              type="email"
              autoComplete="email"
              required
              {...register('email')}
            />
          </label>
        )}
        <label>
          {signup ? 'Username' : 'Username or email'}
          <input autoComplete="username" required {...register('identifier')} />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete={signup ? 'new-password' : 'current-password'}
            required
            {...register('password')}
          />
        </label>
        {errors.root && <p role="alert">{errors.root.message}</p>}
        {signup && (
          <p>
            New accounts have the User role. Uploads require Streamer or Admin
            access.
          </p>
        )}
        <button className="primary" disabled={isSubmitting}>
          {signup ? 'Create account' : 'Sign in'}
          <ArrowRight />
        </button>
        <button
          type="button"
          className="text"
          onClick={() => {
            reset();
            toggle(!signup);
          }}
        >
          {signup ? 'Back to sign in' : 'Create account'}
        </button>
      </form>
    </main>
  );
}
