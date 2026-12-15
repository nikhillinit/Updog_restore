import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import LoginPage from '@/pages/login';
import { AUTH_SESSION_QUERY_KEY, fetchAuthSession, type AuthSession } from '@/lib/auth-session';

const { navigateMock } = vi.hoisted(() => ({ navigateMock: vi.fn() }));
vi.mock('wouter', () => ({
  useLocation: () => ['/login', navigateMock],
}));

function makeRender(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return { qc, tree: React.createElement(QueryClientProvider, { client: qc }, ui) };
}

const session: AuthSession = {
  user: { id: 'user-1', email: 'admin@example.com', role: 'admin', fundIds: [] },
};

describe('LoginPage', () => {
  beforeEach(() => {
    window.localStorage.clear();
    navigateMock.mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('offers a retry for a failed session check without issuing a second request on mount', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 503 }))
      .mockResolvedValueOnce(new Response('{}', { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const { qc, tree } = makeRender(<LoginPage />);
    await qc.prefetchQuery({
      queryKey: AUTH_SESSION_QUERY_KEY,
      queryFn: fetchAuthSession,
      retry: false,
    });

    render(tree);
    expect(screen.getByRole('alert')).toHaveTextContent('Unable to verify your session');
    expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Username')).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(qc.getQueryData(AUTH_SESSION_QUERY_KEY)).toBeNull();
  });

  it('identifies the app and lets users check the password without submitting', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(makeRender(<LoginPage />).tree);
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in to Updog' })).toBeVisible();
    const password = screen.getByLabelText('Password');
    expect(password).toHaveAttribute('type', 'password');
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'admin' } });
    fireEvent.change(password, { target: { value: 'example' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password).toHaveAttribute('type', 'text');
    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(password).toHaveAttribute('type', 'password');
    expect(password).toHaveValue('example');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['Username', 'Password'])('clears the sign-in error when editing %s', async (field) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 401 })));
    render(makeRender(<LoginPage />).tree);
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'admin' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'incorrect' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid username or password.');
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    expect(navigateMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(field), { target: { value: 'updated' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('submits, publishes the cookie-backed session, and redirects home', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => session,
      } as Response)
    );
    const { qc, tree } = makeRender(React.createElement(LoginPage));
    render(tree);
    fireEvent.change(screen.getByLabelText(/username/i), { target: { value: 'admin' } });
    fireEvent.change(screen.getByLabelText(/password/i), {
      target: { value: 'admin-dev-2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    await waitFor(() => expect(qc.getQueryData(AUTH_SESSION_QUERY_KEY)).toEqual(session));
    expect(navigateMock).toHaveBeenCalledWith('/');
  });
});
