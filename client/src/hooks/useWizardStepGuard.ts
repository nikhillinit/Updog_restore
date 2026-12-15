import { useCallback, useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import { VALID_STEPS } from '@/pages/fund-setup-utils';

const STORAGE_KEY = 'wizard-visited-steps';
const MAX_STEP = VALID_STEPS.length;

interface Progress {
  sessionId: string;
  highestVisitedStep: number;
}

// The tab can switch funds or actors. Never inherit another workspace's shortcuts.
function readProgress(sessionId: string): Progress {
  try {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    if (stored) {
      const progress = JSON.parse(stored) as Progress;
      if (
        progress?.sessionId === sessionId &&
        Number.isInteger(progress.highestVisitedStep) &&
        progress.highestVisitedStep >= 1 &&
        progress.highestVisitedStep <= MAX_STEP
      ) {
        return progress;
      }
    }
  } catch {
    // Storage may be unavailable. Keep in-memory navigation working.
  }
  return { sessionId, highestVisitedStep: 1 };
}

export function resetWizardProgress(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage may be unavailable.
  }
}

export interface WizardStepGuardResult {
  canAccessStep: (stepNumber: number) => boolean;
  markStepVisited: (stepNumber: number) => void;
  highestVisitedStep: number;
  getRedirectUrl: (requestedStep: number) => string | null;
  visitedSteps: ReadonlySet<number>;
  resetProgress: () => void;
}

/** The next sequential route is reachable, but shortcuts are for revisiting steps only. */
export function useWizardStepGuard({
  sessionId,
  hasDraft,
  resumeReview = false,
}: {
  sessionId: string;
  hasDraft: boolean;
  resumeReview?: boolean;
}): WizardStepGuardResult {
  const [, setLocation] = useLocation();
  const [progress, setProgress] = useState(() => readProgress(sessionId));
  if (progress.sessionId !== sessionId) {
    setProgress(readProgress(sessionId));
  }

  // A verified draft opened by "Review and publish" can revisit all its inputs.
  const highestVisitedStep = resumeReview ? MAX_STEP : progress.highestVisitedStep;
  const visitedSteps = useMemo(
    () => new Set(Array.from({ length: highestVisitedStep }, (_, index) => index + 1)),
    [highestVisitedStep]
  );
  const nextStep = hasDraft ? Math.min(highestVisitedStep + 1, MAX_STEP) : 1;
  const canAccessStep = useCallback(
    (step: number) => Number.isInteger(step) && step >= 1 && step <= nextStep,
    [nextStep]
  );
  const markStepVisited = useCallback(
    (step: number) => {
      if (!canAccessStep(step) || step <= progress.highestVisitedStep) return;
      const updated = { sessionId, highestVisitedStep: step };
      setProgress(updated);
      try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // The in-memory state still tracks this workspace.
      }
    },
    [canAccessStep, progress.highestVisitedStep, sessionId]
  );
  const getRedirectUrl = useCallback(
    (step: number) => (canAccessStep(step) ? null : `/fund-setup?step=${nextStep}`),
    [canAccessStep, nextStep]
  );
  const resetProgress = useCallback(() => {
    resetWizardProgress();
    setProgress({ sessionId, highestVisitedStep: 1 });
    setLocation('/fund-setup?step=1');
  }, [sessionId, setLocation]);

  return {
    canAccessStep,
    markStepVisited,
    highestVisitedStep,
    getRedirectUrl,
    visitedSteps,
    resetProgress,
  };
}
