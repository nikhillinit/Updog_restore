import { useEffect, useRef } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useLocation } from 'wouter';

interface WizardStep {
  id: string;
  number: number;
  title: string;
  description: string;
}

interface ModernWizardProgressProps {
  steps: WizardStep[];
  currentStepId: string;
  visitedSteps: ReadonlySet<number>;
  enableNavigation: boolean;
}

export function ModernWizardProgress({
  steps,
  currentStepId,
  visitedSteps,
  enableNavigation,
}: ModernWizardProgressProps) {
  const [, navigate] = useLocation();
  const currentIndex = steps.findIndex((step) => step.id === currentStepId);

  const navigation = useRef<HTMLElement>(null);
  const previousStep = useRef(currentStepId);
  useEffect(() => {
    if (previousStep.current === currentStepId) return;
    previousStep.current = currentStepId;
    navigation.current?.focus({ preventScroll: true });
    navigation.current?.scrollIntoView?.({ block: 'start' });
  }, [currentStepId]);

  return (
    <nav
      ref={navigation}
      tabIndex={-1}
      aria-label="Fund setup steps"
      className="border-b border-presson-borderSubtle bg-presson-surface outline-none"
    >
      <div className="mx-auto max-w-6xl px-3 py-4 sm:px-6 lg:py-5">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2 px-1 lg:mb-4">
          <div>
            <div className="font-inter text-xs font-semibold uppercase tracking-[0.16em] text-presson-textMuted">
              PRESS ON VENTURES
            </div>
            <h1 className="mt-1 font-inter text-lg font-semibold tracking-tight text-presson-text sm:text-xl">
              Fund Construction Wizard
            </h1>
          </div>
          {currentIndex >= 0 && (
            <p
              aria-live="polite"
              className="font-inter text-sm tabular-nums text-presson-textMuted"
            >
              Step {currentIndex + 1} of {steps.length}
            </p>
          )}
        </div>
        <ol className="flex">
          {steps.map((step, index) => {
            const isCurrent = index === currentIndex;
            const isPrevious = index < currentIndex;
            const canJump = enableNavigation && !isCurrent && visitedSteps.has(step.number);

            return (
              <li key={step.id} className="relative min-w-0 flex-1">
                {index > 0 && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'absolute right-1/2 top-[21px] h-0.5 w-full',
                      index <= currentIndex ? 'bg-presson-accent' : 'bg-presson-borderSubtle'
                    )}
                  />
                )}
                <button
                  type="button"
                  onClick={() => navigate(`/fund-setup?step=${step.number}`)}
                  disabled={!canJump}
                  aria-label={`Step ${step.number}: ${step.title}`}
                  aria-current={isCurrent ? 'step' : undefined}
                  title={step.title}
                  className={cn(
                    'group relative z-10 flex min-h-11 w-full flex-col items-center rounded-presson-sm pt-1.5 font-inter focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-presson-accent',
                    !canJump && 'cursor-default'
                  )}
                >
                  <span
                    className={cn(
                      'flex size-8 items-center justify-center rounded-full border bg-presson-surface text-sm font-semibold tabular-nums',
                      isCurrent || isPrevious
                        ? 'border-presson-accent bg-presson-accent text-presson-accentOn'
                        : 'border-presson-borderSubtle text-presson-textMuted',
                      isCurrent && 'ring-4 ring-presson-highlight',
                      canJump &&
                        'border-presson-accent group-hover:ring-4 group-hover:ring-presson-highlight'
                    )}
                  >
                    {isPrevious ? <Check aria-hidden="true" className="size-4" /> : step.number}
                  </span>
                  <span
                    className={cn(
                      'sr-only mt-3 max-w-28 text-balance text-xs font-medium tracking-wide lg:not-sr-only lg:mt-3',
                      isCurrent ? 'font-semibold text-presson-text' : 'text-presson-textMuted',
                      canJump && 'group-hover:underline'
                    )}
                  >
                    {step.title}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </nav>
  );
}
