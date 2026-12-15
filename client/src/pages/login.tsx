import { useState, type FormEvent } from 'react';
import { useLocation } from 'wouter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { POVLogo } from '@/components/ui/POVLogo';
import { BRANDING } from '@/config/branding';
import { useLogin } from '@/hooks/useLogin';
import { useAuthSession } from '@/lib/auth-session';

export default function LoginPage() {
  const [, navigate] = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const login = useLogin();
  // The router already checks the session. Observe that result without retrying on mount.
  const session = useAuthSession(false);

  if (session.isError) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-presson-surfaceSubtle p-6">
        <Card className="w-full max-w-md p-6 text-center">
          <div role="alert">
            <h1 className="font-inter text-xl font-semibold text-presson-text">
              Unable to verify your session
            </h1>
            <p className="mt-2 text-sm text-presson-textMuted">
              Check your connection and try again.
            </p>
          </div>
          <Button type="button" className="mt-4 min-h-11" onClick={() => void session.refetch()}>
            Try again
          </Button>
        </Card>
      </main>
    );
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (login.isPending) return;
    setShowPassword(false);
    login.mutate({ username, password }, { onSuccess: () => navigate('/') });
  };

  const errorMessage =
    login.error != null
      ? login.error.status === 401
        ? 'Invalid username or password.'
        : 'Sign-in failed. Please try again.'
      : null;

  return (
    <main className="flex min-h-dvh items-center justify-center bg-presson-surfaceSubtle px-4 py-8 font-poppins text-presson-text">
      <Card className="w-full max-w-md rounded-presson-lg border-presson-borderSubtle shadow-presson-card">
        <CardHeader className="items-start space-y-6 sm:px-8 sm:pt-8">
          <POVLogo size="sm" />
          <h1 className="font-inter text-2xl font-bold tracking-tight">
            Sign in to {BRANDING.app.name}
          </h1>
        </CardHeader>
        <CardContent className="sm:px-8 sm:pb-8">
          <form aria-label="Sign in" onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="username">Username</Label>
              <Input
                id="username"
                name="username"
                className="h-11 border-presson-borderSubtle focus-visible:ring-presson-accent"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                readOnly={login.isPending}
                value={username}
                onChange={(event) => {
                  setUsername(event.target.value);
                  if (login.isError) login.reset();
                }}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <div className="relative">
                <Input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  className="h-11 border-presson-borderSubtle pr-20 focus-visible:ring-presson-accent"
                  autoComplete="current-password"
                  autoCapitalize="none"
                  spellCheck={false}
                  readOnly={login.isPending}
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (login.isError) login.reset();
                  }}
                  required
                />
                <Button
                  type="button"
                  variant="ghost"
                  data-testid="toggle-password"
                  aria-controls="password"
                  className="absolute inset-y-0 right-0 h-11 w-16 px-2 text-presson-textMuted focus-visible:ring-presson-accent"
                  disabled={login.isPending}
                  onClick={() => setShowPassword((visible) => !visible)}
                >
                  {showPassword ? 'Hide' : 'Show'}
                  <span className="sr-only"> password</span>
                </Button>
              </div>
            </div>
            {errorMessage && (
              <p role="alert" className="text-sm text-presson-negative">
                {errorMessage}
              </p>
            )}
            <Button
              type="submit"
              disabled={login.isPending}
              className="h-11 w-full bg-presson-accent text-presson-accentOn hover:bg-presson-accent/90 focus-visible:ring-presson-accent"
            >
              {login.isPending ? 'Signing in...' : 'Sign in'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
