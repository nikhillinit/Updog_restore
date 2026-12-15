import { useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Link, useLocation } from 'wouter';
import { useFundContext } from '@/contexts/FundContext';
import {
  getNavigationItems,
  getFooterNavigationItems,
  isNavigationItemEnabled,
  resolveNavigationHref,
  type NavigationContext,
  type NavigationItem,
} from './navigation-config';
import { PanelLeftClose, PanelLeftOpen, Plus } from 'lucide-react';

interface SidebarProps {
  activeModule: string;
  className?: string;
}

function baseNavClassName(expanded: boolean, isActive: boolean, isDisabled: boolean): string {
  return cn(
    'w-full min-h-11 min-w-11 flex items-center rounded-md transition-colors font-poppins relative group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/40 focus-visible:ring-offset-2',
    expanded ? 'space-x-3 px-3 py-2.5' : 'justify-center p-2.5',
    isDisabled
      ? 'text-charcoal-400 cursor-not-allowed'
      : isActive
        ? 'bg-pov-charcoal text-pov-white font-medium'
        : 'text-pov-charcoal hover:bg-pov-gray'
  );
}

function NavItemContent({
  item,
  expanded,
  isActive,
}: {
  item: NavigationItem;
  expanded: boolean;
  isActive: boolean;
}) {
  const Icon = item.icon;

  return (
    <>
      <Icon className="h-5 w-5 flex-shrink-0 pointer-events-none" />
      {expanded && (
        <span className={cn('text-sm whitespace-nowrap', isActive && 'font-medium')}>
          {item.label}
        </span>
      )}

      {!expanded && (
        <div className="absolute left-full ml-2 px-2 py-1 bg-pov-charcoal text-pov-white text-xs rounded-md opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none whitespace-nowrap z-50">
          {item.label}
        </div>
      )}
    </>
  );
}

function FooterNavItemContent({
  item,
  expanded,
  isActive,
}: {
  item: NavigationItem;
  expanded: boolean;
  isActive: boolean;
}) {
  const Icon = item.icon;

  return (
    <>
      <Icon className="h-4 w-4 flex-shrink-0 pointer-events-none" />
      {expanded && (
        <span className={cn('text-sm whitespace-nowrap', isActive && 'font-medium')}>
          {item.label}
        </span>
      )}

      {!expanded && (
        <div className="absolute left-full ml-2 px-2 py-1 bg-pov-charcoal text-pov-white text-xs rounded-md opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none whitespace-nowrap z-50">
          {item.label}
        </div>
      )}
    </>
  );
}

function NavigationButton({
  item,
  href,
  isActive,
  isDisabled,
  expanded,
  compact = false,
}: {
  item: NavigationItem;
  href: string | null;
  isActive: boolean;
  isDisabled: boolean;
  expanded: boolean;
  compact?: boolean;
}) {
  const title = !expanded ? item.label : undefined;
  const ariaLabel = !expanded ? item.label : undefined;
  const disabledReason = isDisabled ? 'Complete fund setup to access this route.' : undefined;
  const disabledReasonId = disabledReason ? `sidebar-disabled-reason-${item.id}` : undefined;
  const className = compact
    ? cn(
        'w-full min-h-11 min-w-11 flex items-center rounded-md transition-colors font-poppins relative group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/40 focus-visible:ring-offset-2',
        expanded ? 'space-x-3 px-3 py-2' : 'justify-center p-2',
        isActive
          ? 'bg-pov-charcoal text-pov-white font-medium'
          : isDisabled
            ? 'text-charcoal-400 cursor-not-allowed'
            : 'text-pov-charcoal hover:bg-pov-gray hover:text-charcoal-700'
      )
    : baseNavClassName(expanded, isActive, isDisabled);

  if (href && !isDisabled) {
    return (
      <Link
        href={href}
        title={title}
        aria-label={ariaLabel}
        className={className}
        aria-current={isActive ? 'page' : undefined}
        data-active={isActive ? 'true' : 'false'}
      >
        {compact ? (
          <FooterNavItemContent item={item} expanded={expanded} isActive={isActive} />
        ) : (
          <NavItemContent item={item} expanded={expanded} isActive={isActive} />
        )}
      </Link>
    );
  }

  return (
    <button
      type="button"
      disabled
      title={title}
      aria-label={ariaLabel}
      aria-disabled="true"
      aria-describedby={disabledReasonId}
      data-active={isActive ? 'true' : 'false'}
      className={className}
    >
      {disabledReason && (
        <span id={disabledReasonId} className="sr-only">
          {disabledReason}
        </span>
      )}
      {compact ? (
        <FooterNavItemContent item={item} expanded={expanded} isActive={isActive} />
      ) : (
        <NavItemContent item={item} expanded={expanded} isActive={isActive} />
      )}
    </button>
  );
}

export default function Sidebar({ activeModule, className }: SidebarProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const ToggleIcon = isExpanded ? PanelLeftClose : PanelLeftOpen;
  const [location] = useLocation();
  const { needsSetup, currentFund } = useFundContext();

  const navigationItems = getNavigationItems();
  const footerItems = getFooterNavigationItems();
  const navigationContext: NavigationContext = {
    location,
    currentFundId: currentFund?.id ?? null,
    needsSetup,
  };

  return (
    <aside
      className={cn(
        'flex h-full flex-col border-r border-presson-borderSubtle bg-presson-surface',
        isExpanded ? 'w-64 shadow-presson-lg' : 'w-16',
        className
      )}
      onFocusCapture={(event) => {
        if (event.target !== toggle.current && event.target.matches(':focus-visible'))
          setIsExpanded(true);
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setIsExpanded(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && isExpanded) {
          setIsExpanded(false);
          toggle.current?.focus();
        }
      }}
    >
      <div className="border-b border-presson-borderSubtle p-2">
        <button
          type="button"
          aria-label={isExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
          aria-expanded={isExpanded}
          ref={toggle}
          onClick={() => setIsExpanded(!isExpanded)}
          className="flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-sm font-medium hover:bg-presson-surfaceSubtle focus-visible:ring-2 focus-visible:ring-presson-accent"
        >
          <ToggleIcon aria-hidden="true" className="size-5 shrink-0" />
          {isExpanded && 'Navigation'}
        </button>
        {currentFund && isExpanded && (
          <div className="mt-2 rounded-md bg-presson-surfaceSubtle px-3 py-2">
            <p className="truncate text-sm font-medium">{currentFund.name}</p>
            <p className="font-mono text-xs text-presson-textMuted">
              ${(currentFund.size / 1000000).toFixed(0)}M Fund
            </p>
          </div>
        )}
      </div>

      <nav
        aria-label="Primary"
        className="flex-1 p-2 overflow-x-hidden overflow-y-auto custom-scrollbar bg-white"
      >
        {needsSetup && isExpanded && (
          <div className="mb-4 rounded-lg border border-warning/50 bg-warning/10 p-3">
            <div className="flex items-center space-x-2 mb-2">
              <Plus className="h-4 w-4 text-warning-dark" />
              <span className="font-poppins text-sm font-medium text-warning-dark">
                Setup Required
              </span>
            </div>
            <p className="font-poppins text-xs text-warning-dark mb-3">
              Configure your fund to access all features
            </p>
            <Link
              href="/dashboard"
              className="block w-full bg-pov-charcoal text-pov-white px-3 py-2 rounded-md text-sm font-medium hover:bg-charcoal-700 transition-all duration-200 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/40 focus-visible:ring-offset-2"
            >
              Open fund workspace
            </Link>
          </div>
        )}

        <ul className="space-y-1">
          {navigationItems.map((item) => {
            const href = resolveNavigationHref(item, navigationContext);
            const isActive = activeModule === item.id;
            const isDisabled = !isNavigationItemEnabled(item, navigationContext);

            return (
              <li key={item.id}>
                <NavigationButton
                  item={item}
                  href={href}
                  isActive={isActive}
                  isDisabled={isDisabled}
                  expanded={isExpanded}
                />
              </li>
            );
          })}
        </ul>
      </nav>

      {footerItems.length > 0 && (
        <div className="border-t border-beige-200 p-2 bg-pov-gray">
          <ul className="space-y-1">
            {footerItems.map((item) => {
              const href = resolveNavigationHref(item, navigationContext);
              const isActive = activeModule === item.id;
              const isDisabled = !isNavigationItemEnabled(item, navigationContext);

              return (
                <li key={item.id}>
                  <NavigationButton
                    item={item}
                    href={href}
                    isActive={isActive}
                    isDisabled={isDisabled}
                    expanded={isExpanded}
                    compact
                  />
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </aside>
  );
}
