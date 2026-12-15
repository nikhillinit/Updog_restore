import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useWizardStepGuard } from '@/hooks/useWizardStepGuard';

const renderSpy = vi.fn();

vi.mock('wouter', () => ({
  useLocation: () => ['/fund-setup?step=2', vi.fn()],
}));

function GuardProbe({ sessionId = 'fund-a' } = {}) {
  renderSpy();
  const guard = useWizardStepGuard({ sessionId, hasDraft: true });

  return (
    <div>
      <div data-testid="can-step-3">{String(guard.canAccessStep(3))}</div>
      <button type="button" onClick={() => guard.markStepVisited(2)}>
        Mark Step 2
      </button>
    </div>
  );
}

describe('useWizardStepGuard', () => {
  beforeEach(() => {
    sessionStorage.clear();
    renderSpy.mockClear();
  });

  it('requires the initial draft before opening later steps by URL', () => {
    const { result } = renderHook(() =>
      useWizardStepGuard({ sessionId: 'fresh', hasDraft: false })
    );
    expect(result.current.getRedirectUrl(2)).toBe('/fund-setup?step=1');
    expect(result.current.getRedirectUrl(7)).toBe('/fund-setup?step=1');
  });

  it('updates accessible steps immediately after marking a step visited', async () => {
    render(<GuardProbe />);

    expect(screen.getByTestId('can-step-3')).toHaveTextContent('false');

    await userEvent.click(screen.getByRole('button', { name: 'Mark Step 2' }));

    expect(screen.getByTestId('can-step-3')).toHaveTextContent('true');
    expect(JSON.parse(sessionStorage.getItem('wizard-visited-steps') ?? '{}')).toEqual({
      sessionId: 'fund-a',
      highestVisitedStep: 2,
    });
  });

  it('restores progress for the same draft, but resets on a workspace change', async () => {
    const first = render(<GuardProbe />);
    await userEvent.click(screen.getByRole('button', { name: 'Mark Step 2' }));
    first.unmount();
    const next = render(<GuardProbe />);
    expect(screen.getByTestId('can-step-3')).toHaveTextContent('true');
    next.rerender(<GuardProbe sessionId="fund-b" />);
    expect(screen.getByTestId('can-step-3')).toHaveTextContent('false');
  });

  it('does not rerender when marking an already visited step', async () => {
    sessionStorage.setItem(
      'wizard-visited-steps',
      JSON.stringify({ sessionId: 'fund-a', highestVisitedStep: 2 })
    );
    render(<GuardProbe />);

    await userEvent.click(screen.getByRole('button', { name: 'Mark Step 2' }));

    expect(renderSpy).toHaveBeenCalledTimes(1);
  });
});
