import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { Lock, LogOut, Menu, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { POVIcon } from '@/components/ui/POVLogo';
import { BRANDING } from '@/config/branding';
import Sidebar from '@/components/layout/sidebar';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, apiRequest, clearIdentityScopedQueries } from '@/lib/queryClient';
import { AUTH_SESSION_QUERY_KEY, type AuthSession } from '@/lib/auth-session';
import {
  getActiveNavigationId,
  getFooterNavigationItems,
  getNavigationItems,
  isNavigationItemEnabled,
  type NavigationItem,
  resolveNavigationHref,
  type NavigationContext,
} from '@/components/layout/navigation-config';
import { useFundContext } from '@/contexts/FundContext';
import { resolveDashboardView } from '@/lib/fund-routes';
import { bindFundWorkspaceActor, unbindFundWorkspaceActor } from '@/stores/fundStore';
import { clearPendingCreateCommands } from '@/hooks/useIdempotencyKey';

const DynamicFundHeader = lazy(() => import('@/components/layout/dynamic-fund-header'));
const FundConstructionKpiHeader = lazy(() =>
  import('@/components/wizard/FundConstructionKpiHeader').then((module) => ({
    default: module.FundConstructionKpiHeader,
  }))
);

const MOBILE_SETUP_HINT_ID = 'mobile-navigation-setup-hint';

function DisabledMobileNavigationItem({
  item,
  disabledReasonId,
}: {
  item: NavigationItem;
  disabledReasonId: string | undefined;
}) {
  return (
    <button
      type="button"
      disabled
      className="flex min-h-11 min-w-0 items-center gap-2 rounded-md px-2 py-2 text-left text-sm text-presson-textMuted"
      aria-disabled="true"
      aria-describedby={disabledReasonId}
    >
      <Lock aria-hidden="true" className="h-4 w-4 shrink-0" />
      <span className="min-w-0 break-words">{item.label}</span>
    </button>
  );
}

function EnabledMobileNavigationItem({
  item,
  href,
  isActive,
  onNavigate,
}: {
  item: NavigationItem;
  href: string;
  isActive: boolean;
  onNavigate: () => void;
}) {
  const Icon = item.icon;

  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-label={item.label}
      aria-current={isActive ? 'page' : undefined}
      className={`flex min-h-11 min-w-0 items-center gap-2 rounded-md px-2 py-2 text-sm font-medium motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-presson-accent focus-visible:ring-offset-2 ${
        isActive
          ? 'bg-presson-accent text-presson-accentOn'
          : 'text-presson-text hover:bg-presson-surfaceSubtle'
      }`}
    >
      <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
      <span className="min-w-0 break-words">{item.label}</span>
    </Link>
  );
}

function MobileNavigationItem({
  item,
  activeModule,
  navigationContext,
  onNavigate,
}: {
  item: NavigationItem;
  activeModule: string;
  navigationContext: NavigationContext;
  onNavigate: () => void;
}) {
  const href = resolveNavigationHref(item, navigationContext);
  const isActive = activeModule === item.id;
  const isDisabled = !isNavigationItemEnabled(item, navigationContext);
  const disabledReasonId = navigationContext.needsSetup ? MOBILE_SETUP_HINT_ID : undefined;

  if (!href || isDisabled) {
    return <DisabledMobileNavigationItem item={item} disabledReasonId={disabledReasonId} />;
  }

  return (
    <EnabledMobileNavigationItem
      item={item}
      href={href}
      isActive={isActive}
      onNavigate={onNavigate}
    />
  );
}

export function MobileNavigation({
  activeModule,
  onNavigate,
}: {
  activeModule: string;
  onNavigate: () => void;
}) {
  const [location] = useLocation();
  const { currentFund, needsSetup } = useFundContext();
  const navigationContext: NavigationContext = {
    location,
    currentFundId: currentFund?.id ?? null,
    needsSetup,
  };
  const items = [...getNavigationItems(), ...getFooterNavigationItems()];

  return (
    <nav className="lg:hidden border-b border-beige-200 bg-pov-white px-3 py-2" aria-label="Mobile">
      {needsSetup && (
        <p id={MOBILE_SETUP_HINT_ID} className="px-2 py-2 text-sm text-presson-textMuted">
          Complete fund setup to unlock the other sections.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {items.map((item) => (
          <MobileNavigationItem
            key={item.id}
            item={item}
            activeModule={activeModule}
            navigationContext={navigationContext}
            onNavigate={onNavigate}
          />
        ))}
      </div>
    </nav>
  );
}

export function AppLayout({
  children,
  session,
}: {
  children: React.ReactNode;
  session: AuthSession;
}) {
  const [location, navigate] = useLocation();
  const search = useSearch();
  const queryClient = useQueryClient();
  const [isMobileNavigationOpen, setIsMobileNavigationOpen] = useState(false);
  const navigationToggle = useRef<HTMLButtonElement>(null);
  const NavigationIcon = isMobileNavigationOpen ? X : Menu;
  const handleNavigationKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape' || !isMobileNavigationOpen || event.defaultPrevented) return;
    event.preventDefault();
    setIsMobileNavigationOpen(false);
    navigationToggle.current?.focus();
  };
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [boundActor, setBoundActor] = useState<{ id: string; role: string | null } | null>(null);
  // Recorded before the async bind, so an actor change while a bind is pending still
  // clears the previous actor's cached queries.
  const lastActorId = useRef<string | null>(null);
  const activeModule = getActiveNavigationId(location);
  const isFundSetupRoute = location.startsWith('/fund-setup');
  const isWorkspaceView = resolveDashboardView(location, search)?.view === 'workspace';
  const isForecastView = activeModule === 'financial-modeling';
  // The authenticated shell binds the tab's fund-workspace envelope to this actor.
  useEffect(() => {
    let cancelled = false;
    setBoundActor(null);
    if (lastActorId.current !== null && lastActorId.current !== session.user.id) {
      clearIdentityScopedQueries(queryClient);
    }
    lastActorId.current = session.user.id;
    void bindFundWorkspaceActor(session.user.id, session.user.role).then(() => {
      if (!cancelled) setBoundActor({ id: session.user.id, role: session.user.role });
    });
    return () => {
      cancelled = true;
    };
  }, [queryClient, session.user.id, session.user.role]);
  const finishLocalLogout = () => {
    setBoundActor(null);
    unbindFundWorkspaceActor();
    clearPendingCreateCommands();
    queryClient.setQueryData(AUTH_SESSION_QUERY_KEY, null);
    queryClient.removeQueries({
      predicate: (query) => query.queryKey[0] !== AUTH_SESSION_QUERY_KEY[0],
    });
    navigate('/login');
  };
  const handleLogout = async () => {
    if (isLoggingOut) return;
    setLogoutError(null);
    setIsLoggingOut(true);
    try {
      await apiRequest<void>('POST', '/api/auth/logout');
      finishLocalLogout();
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 503 &&
        error.errorCode === 'logout_incomplete'
      ) {
        finishLocalLogout();
        return;
      }
      setLogoutError(
        'Logout failed. Your session is still active; retry when the API is reachable.'
      );
      setIsLoggingOut(false);
    }
  };

  if (boundActor?.id !== session.user.id || boundActor.role !== session.user.role) return null;

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-pov-gray font-poppins text-charcoal">
      <header>
        {/* Workspace and forecasting own their context; forecasting also owns its published basis. */}
        {isFundSetupRoute ? (
          <Suspense fallback={null}>
            <FundConstructionKpiHeader />
          </Suspense>
        ) : isWorkspaceView || isForecastView ? null : (
          <Suspense fallback={null}>
            <DynamicFundHeader />
          </Suspense>
        )}
        <div onKeyDown={handleNavigationKeyDown}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-presson-borderSubtle bg-presson-surface px-4 py-1 lg:justify-end">
            <div className="mr-auto hidden items-center gap-3 pl-1 font-inter text-xl font-bold tracking-tight lg:flex">
              <POVIcon size="sm" />
              {BRANDING.app.name}
            </div>
            <Button
              ref={navigationToggle}
              variant="ghost"
              type="button"
              onClick={() => setIsMobileNavigationOpen((isOpen) => !isOpen)}
              aria-expanded={isMobileNavigationOpen}
              aria-controls="mobile-app-navigation"
              className="min-h-11 px-2 text-presson-text motion-reduce:transition-none lg:hidden"
            >
              <NavigationIcon aria-hidden="true" />
              Navigation
            </Button>
            {logoutError && (
              <p
                id="logout-error"
                role="alert"
                className="order-last basis-full pb-2 text-sm text-error-dark md:order-none md:basis-auto md:pb-0"
              >
                {logoutError}
              </p>
            )}
            <Button
              variant="ghost"
              type="button"
              onClick={() => void handleLogout()}
              disabled={isLoggingOut || !session.user}
              aria-describedby={logoutError ? 'logout-error' : undefined}
              className="min-h-11 min-w-11 text-charcoal-600"
            >
              <LogOut aria-hidden="true" className="size-4" />
              {isLoggingOut ? 'Logging out...' : 'Log out'}
            </Button>
          </div>
          <div id="mobile-app-navigation" hidden={!isMobileNavigationOpen}>
            {isMobileNavigationOpen && (
              <MobileNavigation
                activeModule={activeModule}
                onNavigate={() => setIsMobileNavigationOpen(false)}
              />
            )}
          </div>
        </div>
      </header>
      <div className="flex min-w-0 flex-1">
        <div className="relative z-20 hidden w-16 shrink-0 lg:block">
          <Sidebar activeModule={activeModule} />
        </div>
        <main className="min-w-0 flex-1 overflow-auto bg-pov-gray">{children}</main>
      </div>
    </div>
  );
}
