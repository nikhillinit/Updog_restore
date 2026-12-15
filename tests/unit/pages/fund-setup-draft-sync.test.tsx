import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { fundStore, hasFundWorkspaceSession, resetFundWorkspace } from '@/stores/fundStore';
import { fundStoreToDraftWriteV1 } from '@/adapters/fund-store-adapters';
import { ApiError } from '@/lib/queryClient';
import { FundWorkflowUncertainError } from '@/services/fund-workflow';
import { clearDraftSaveAcknowledgement } from '@/services/fund-draft-settlement';

const SERVER_ETAG = '"0000000000000001"';
const NEXT_ETAG = '"0000000000000002"';

const mockLocation = { value: '/fund-setup?step=1' };
const mockSetLocation = vi.fn((next: string) => {
  mockLocation.value = next;
});
const mockMarkStepVisited = vi.fn();
const mockFetchFundDraft = vi.fn();
const mockSaveFundDraft = vi.fn();
const mockFetchFundRevisionSource = vi.fn();
const mockStartFundRevision = vi.fn();

vi.mock('wouter', () => ({
  useLocation: () => [mockLocation.value.split('?')[0] ?? mockLocation.value, mockSetLocation],
  useSearch: () => mockLocation.value.split('?')[1] ?? '',
}));

vi.mock('@/pages/FundBasicsStep', () => ({ default: () => 'Fund Basics Step' }));
vi.mock('@/pages/InvestmentRoundsStepV2', () => ({ default: () => 'Investment Rounds Step' }));
vi.mock('@/pages/CapitalStructureStep', () => ({ default: () => 'Capital Structure Step' }));
vi.mock('@/pages/InvestmentStrategyStep', () => ({ default: () => 'Investment Strategy Step' }));
vi.mock('@/pages/InvestmentStrategyStepNew', () => ({
  default: () => 'Investment Strategy New Step',
}));
vi.mock('@/pages/DistributionsStep', () => ({ default: () => 'Distributions Step' }));
vi.mock('@/pages/CashflowManagementStep', () => ({ default: () => 'Cashflow Management Step' }));
vi.mock('@/pages/ReviewStep', () => ({ default: () => 'Review Step' }));
vi.mock('@/pages/steps/StepNotFound', () => ({ default: () => 'Step Not Found' }));

vi.mock('@/components/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/hooks/useWizardStepGuard', () => ({
  useWizardStepGuard: () => ({
    visitedSteps: new Set([1, 2, 3, 4, 5, 6, 7]),
    markStepVisited: mockMarkStepVisited,
    getRedirectUrl: () => null,
  }),
}));

vi.mock('@/lib/wizard-telemetry', () => ({
  emitWizard: vi.fn(),
}));

vi.mock('@/services/fund-drafts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/fund-drafts')>()),
  fetchFundDraft: (...args: unknown[]) => mockFetchFundDraft(...args),
  saveFundDraft: (...args: unknown[]) => mockSaveFundDraft(...args),
  fetchFundRevisionSource: (...args: unknown[]) => mockFetchFundRevisionSource(...args),
  startFundRevision: (...args: unknown[]) => mockStartFundRevision(...args),
}));

const stepTitles = [
  'FUND BASICS',
  'INVESTMENT ROUNDS',
  'CAPITAL ALLOCATION',
  'INVESTMENT STRATEGY',
  'DISTRIBUTIONS & WATERFALL',
  'CASHFLOW & LIQUIDITY',
  'REVIEW & CREATE',
];

function expectProgress(currentStep: number) {
  expect(screen.getByRole('heading', { name: 'Fund Construction Wizard' })).toBeInTheDocument();
  const buttons = screen.getAllByRole('button', { name: /^Step \d: / });
  expect(buttons).toHaveLength(7);

  buttons.forEach((button, index) => {
    const number = index + 1;
    expect(button).toHaveAccessibleName(`Step ${number}: ${stepTitles[index]}`);
    expect(button.parentElement).toHaveTextContent(stepTitles[index]!);
    expect(button).toHaveAttribute('type', 'button');
    // These routed renders have no persisted draft, even if the guard remembers all steps.
    expect(button).toBeDisabled();
    if (number < currentStep) {
      expect(button.querySelector('svg.lucide-check')).toBeInTheDocument();
    } else {
      expect(button).toHaveTextContent(String(number));
    }
    if (number === currentStep) {
      expect(button).toHaveAttribute('aria-current', 'step');
      expect(screen.getByText(`Step ${currentStep} of 7`)).toBeInTheDocument();
    } else {
      expect(button).not.toHaveAttribute('aria-current');
    }
  });
}

describe('FundSetup draft sync', () => {
  beforeEach(() => {
    clearDraftSaveAcknowledgement();
    vi.useRealTimers();
    mockLocation.value = '/fund-setup?step=1';
    mockSetLocation.mockReset();
    mockMarkStepVisited.mockReset();
    mockFetchFundDraft.mockReset();
    mockSaveFundDraft.mockReset();
    mockFetchFundRevisionSource.mockReset();
    mockStartFundRevision.mockReset();
    localStorage.clear();
    sessionStorage.clear();

    const initialState = fundStore.getInitialState();
    act(() => {
      fundStore.setState(
        {
          ...initialState,
          hydrated: true,
          draftFundId: null,
          draftServerReady: false,
        },
        true
      );
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders a fresh wizard without a draft-sync alert or draft service calls', async () => {
    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    expect(await screen.findByText('Fund Basics Step')).toBeInTheDocument();
    expect(fundStore.getState().creationKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.queryByTestId('draft-sync-error')).not.toBeInTheDocument();
    expect(screen.queryByTestId('draft-sync-status')).not.toBeInTheDocument();
    expect(mockFetchFundDraft).not.toHaveBeenCalled();
    expect(mockSaveFundDraft).not.toHaveBeenCalled();
  });

  it('keeps recovery controls visible without exposing edits after a failed read', async () => {
    fundStore.setState({
      draftFundId: 88,
      draftServerReady: true,
      needsServerHydration: true,
      draftETag: SERVER_ETAG,
    });
    mockFetchFundDraft
      .mockRejectedValueOnce(new Error('Temporary read failure'))
      .mockResolvedValueOnce({
        config: { fundName: 'Recovered server fund', fundSize: 25_000_000 },
        etag: SERVER_ETAG,
      });
    mockSaveFundDraft.mockResolvedValue({ config: {}, etag: NEXT_ETAG, replayed: false });
    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    expect(await screen.findByTestId('draft-sync-error')).toBeInTheDocument();
    expect(screen.queryByText('Fund Basics Step')).not.toBeInTheDocument();
    expect(screen.getByTestId('draft-recovery-required')).toHaveTextContent(
      'Recover the saved draft before editing.'
    );
    expect(screen.getByRole('button', { name: 'Step 2: INVESTMENT ROUNDS' })).toBeDisabled();
    expect(mockMarkStepVisited).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Retry Sync' }));
    expect(await screen.findByText('Fund Basics Step')).toBeInTheDocument();
    expect(fundStore.getState().fundName).toBe('Recovered server fund');
    expect(fundStore.getState().needsServerHydration).toBe(false);
    expect(mockSaveFundDraft).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Step 2: INVESTMENT ROUNDS' })).toBeEnabled();

    act(() => fundStore.getState().updateFundBasics({ fundName: 'First post-recovery edit' }));
    await waitFor(() =>
      expect(mockSaveFundDraft).toHaveBeenCalledWith(
        88,
        expect.objectContaining({ fundName: 'First post-recovery edit' }),
        expect.objectContaining({ etag: SERVER_ETAG })
      )
    );
  });

  it('keeps pending save recovery reachable without exposing editable steps', async () => {
    fundStore.setState({
      draftFundId: 88,
      draftServerReady: true,
      needsServerHydration: true,
      draftETag: SERVER_ETAG,
      pendingCommand: {
        operation: 'save_draft',
        key: crypto.randomUUID(),
        targetFundId: 88,
        expectedETag: SERVER_ETAG,
        bodySignature: '{"fundName":"Dispatched draft"}',
        dispatchedAt: new Date().toISOString(),
      },
    });
    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    expect(await screen.findByRole('button', { name: 'Check save status' })).toBeEnabled();
    expect(screen.queryByText('Fund Basics Step')).not.toBeInTheDocument();
    expect(mockFetchFundDraft).not.toHaveBeenCalled();
  });

  it.each([null, 88])(
    'keeps finalize recovery visible with incomplete values and draft identity %s',
    async (draftFundId) => {
      fundStore.setState({
        draftFundId,
        needsServerHydration: true,
        pendingCommand: {
          operation: 'finalize',
          key: crypto.randomUUID(),
          targetFundId: draftFundId,
          expectedETag: draftFundId === null ? null : SERVER_ETAG,
          bodySignature: '{"name":"Dispatched finalize"}',
          dispatchedAt: new Date().toISOString(),
        },
      });
      const { default: FundSetup } = await import('@/pages/fund-setup');
      render(<FundSetup />);
      expect(await screen.findByText('Review Step')).toBeInTheDocument();
      expect(mockFetchFundDraft).not.toHaveBeenCalled();
    }
  );

  it('labels the distributions step as the waterfall configuration step', async () => {
    mockLocation.value = '/fund-setup?step=5';

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    expect(screen.getByText('Distributions Step')).toBeInTheDocument();
    expect(screen.getByText('DISTRIBUTIONS & WATERFALL')).toBeInTheDocument();
  });

  it('does not recreate a local draft when publication clears the mounted review session', async () => {
    mockLocation.value = '/fund-setup?step=7';
    fundStore.getState().startNewFundSession();
    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    act(() => resetFundWorkspace());

    expect(fundStore.getState().creationKey).toBeNull();
    expect(hasFundWorkspaceSession(fundStore.getState())).toBe(false);
    expect(mockSaveFundDraft).not.toHaveBeenCalled();
  });

  it('keeps the result of a published review link visible without reopening the retired draft', async () => {
    mockLocation.value = '/fund-setup?step=7&fundId=88';
    fundStore.setState({ draftFundId: 88, draftServerReady: true });
    mockFetchFundDraft.mockResolvedValue({
      config: { fundName: 'Published fund' },
      etag: SERVER_ETAG,
    });
    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    await screen.findByText('Review Step');
    act(() => resetFundWorkspace());
    expect(screen.getByText('Review Step')).toBeInTheDocument();
    expect(fundStore.getState().draftFundId).toBeNull();
    expect(mockFetchFundDraft).toHaveBeenCalledTimes(1);
    expect(mockSetLocation).not.toHaveBeenCalled();
  });

  it('does not replace an unresolved creation when an explicit fund URL is opened', async () => {
    mockLocation.value = '/fund-setup?fundId=99';
    const pending = {
      operation: 'create' as const,
      targetFundId: null,
      key: crypto.randomUUID(),
      expectedETag: null,
      bodySignature: '{}',
      dispatchedAt: new Date().toISOString(),
    };
    act(() => fundStore.setState({ fundName: 'Pending creation', pendingCommand: pending }));
    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    expect(await screen.findByTestId('draft-switch-blocked')).toHaveTextContent('Pending creation');
    expect(
      screen.queryByRole('button', { name: 'Discard local draft and open selected fund' })
    ).not.toBeInTheDocument();
    expect(fundStore.getState().pendingCommand).toEqual(pending);
    expect(fundStore.getState().draftFundId).toBeNull();
    expect(mockFetchFundDraft).not.toHaveBeenCalled();
  });

  it('does not show the wrong review when the selected fund conflicts with local edits', async () => {
    mockLocation.value = '/fund-setup?step=7&fundId=99';
    act(() => fundStore.setState({ creationKey: crypto.randomUUID(), fundName: 'Local draft' }));
    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    expect(await screen.findByTestId('draft-switch-blocked')).toHaveTextContent('Local draft');
    expect(screen.queryByText('Review Step')).not.toBeInTheDocument();
    expect(mockMarkStepVisited).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Return to current draft' }));
    expect(mockSetLocation).toHaveBeenCalledWith('/fund-setup');
  });

  it('does not replace unnamed pre-create edits when an explicit fund URL is opened', async () => {
    mockLocation.value = '/fund-setup?fundId=99';
    act(() =>
      fundStore.setState({
        creationKey: null,
        fundName: undefined,
        fundSize: 25_000_000,
      })
    );

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    expect(await screen.findByTestId('draft-switch-blocked')).toBeInTheDocument();
    expect(fundStore.getState().draftFundId).toBeNull();
    expect(fundStore.getState().fundSize).toBe(25_000_000);
    expect(mockFetchFundDraft).not.toHaveBeenCalled();
  });

  it('keeps local edits on cancel and opens the selected fund only after discard confirmation', async () => {
    mockLocation.value = '/fund-setup?fundId=99';
    mockFetchFundDraft.mockResolvedValue({ config: { fundName: 'Fund 99' }, etag: SERVER_ETAG });
    act(() =>
      fundStore.setState({
        creationKey: crypto.randomUUID(),
        fundName: 'Local draft',
        fundSize: 25_000_000,
      })
    );

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    const discardButton = await screen.findByRole('button', {
      name: 'Discard local draft and open selected fund',
    });

    await userEvent.click(discardButton);
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Unsaved changes to Local draft');
    await userEvent.click(screen.getByRole('button', { name: 'Keep local draft' }));

    expect(fundStore.getState().draftFundId).toBeNull();
    expect(fundStore.getState().fundName).toBe('Local draft');
    expect(fundStore.getState().fundSize).toBe(25_000_000);
    expect(screen.getByTestId('draft-switch-blocked')).toBeInTheDocument();

    await userEvent.click(discardButton);
    await userEvent.click(screen.getByRole('button', { name: 'Discard and open' }));

    await waitFor(() => expect(fundStore.getState().draftFundId).toBe(99));
    await waitFor(() => expect(mockFetchFundDraft).toHaveBeenCalledWith(99));
    expect(screen.queryByTestId('draft-switch-blocked')).not.toBeInTheDocument();
  });

  it('clears a blocked draft-switch warning after same-mount navigation to the bare wizard', async () => {
    mockLocation.value = '/fund-setup?fundId=99';
    act(() =>
      fundStore.setState({
        creationKey: crypto.randomUUID(),
        fundName: 'Local draft',
      })
    );

    const { default: FundSetup } = await import('@/pages/fund-setup');
    const { rerender } = render(<FundSetup />);
    expect(await screen.findByTestId('draft-switch-blocked')).toHaveTextContent('Local draft');

    mockLocation.value = '/fund-setup';
    rerender(<FundSetup />);

    await waitFor(() =>
      expect(screen.queryByTestId('draft-switch-blocked')).not.toBeInTheDocument()
    );
    expect(screen.getByText('Fund Basics Step')).toBeInTheDocument();
  });

  it('switches a confirmed synced server draft to another explicit fund', async () => {
    mockLocation.value = '/fund-setup?fundId=99';
    mockFetchFundDraft.mockResolvedValue({ config: { fundName: 'Fund 99' }, etag: SERVER_ETAG });
    act(() =>
      fundStore.setState({
        draftFundId: 55,
        draftServerReady: true,
        draftSyncStatus: 'synced',
        fundName: 'Fund 55',
      })
    );

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    await waitFor(() => expect(fundStore.getState().draftFundId).toBe(99));
    await waitFor(() => expect(mockFetchFundDraft).toHaveBeenCalledWith(99));
    expect(screen.queryByTestId('draft-switch-blocked')).not.toBeInTheDocument();
  });

  it('keeps all wizard editing steps closed while publication status is unresolved', async () => {
    mockLocation.value = '/fund-setup?step=1';
    act(() =>
      fundStore.setState({
        draftFundId: 55,
        draftServerReady: true,
        pendingCommand: {
          operation: 'finalize',
          targetFundId: 55,
          key: crypto.randomUUID(),
          expectedETag: SERVER_ETAG,
          bodySignature: '{}',
          dispatchedAt: new Date().toISOString(),
        },
      })
    );
    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    expect(await screen.findByText('Review Step')).toBeInTheDocument();
    expect(screen.queryByText('Fund Basics Step')).not.toBeInTheDocument();
    for (const button of screen.getAllByRole('button', { name: /^Step \d: / }))
      expect(button).toBeDisabled();
    expect(mockSaveFundDraft).not.toHaveBeenCalled();
    expect(mockSetLocation).toHaveBeenCalledWith('/fund-setup?step=7', { replace: true });
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 99])('renders progress for routed step %i', async (step) => {
    mockLocation.value = `/fund-setup?step=${step}`;
    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    expectProgress(step === 99 ? 0 : step);
    if (step === 99) {
      expect(screen.getByText('Step Not Found')).toBeInTheDocument();
    }
  });

  it('updates progress on the same mount across backward, review, and invalid navigation', async () => {
    mockLocation.value = '/fund-setup?step=5';
    const { default: FundSetup } = await import('@/pages/fund-setup');
    const { rerender } = render(<FundSetup />);
    expectProgress(5);

    for (const step of [2, 7, 99]) {
      mockLocation.value = `/fund-setup?step=${step}`;
      rerender(<FundSetup />);
      expectProgress(step === 99 ? 0 : step);
    }
    expect(screen.getByText('Step Not Found')).toBeInTheDocument();
  });

  it.each([1, 2, 3, 4, 6, 7])('revisits an accessible step %i after hydration', async (step) => {
    mockLocation.value = '/fund-setup?step=5';
    fundStore.setState({ draftFundId: 88, draftServerReady: true });
    mockFetchFundDraft.mockResolvedValue({ config: { fundName: 'Test Fund' }, etag: SERVER_ETAG });
    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    await screen.findByText('Distributions Step');
    expect(screen.getByRole('button', { name: /Step 5:/ })).toBeDisabled();
    await userEvent.click(
      screen.getByRole('button', { name: `Step ${step}: ${stepTitles[step - 1]}` })
    );
    expect(mockSetLocation).toHaveBeenCalledExactlyOnceWith(`/fund-setup?step=${step}`);
  });

  it('does not navigate when the disabled review circle is clicked', async () => {
    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    const review = screen.getByRole('button', { name: 'Step 7: REVIEW & CREATE' });

    expect(review).toBeDisabled();
    await userEvent.click(review);
    expect(mockSetLocation).not.toHaveBeenCalled();
  });

  it('hydrates a recovered authoritative draft from the server before rendering the routed step', async () => {
    mockFetchFundDraft.mockResolvedValue({
      config: {
        fundName: 'Server Fund',
        fundSize: 123_000_000,
        managementFeeRate: 2,
        carriedInterest: 20,
        stages: [{ id: 'srv-stage', name: 'Seed', graduate: 30, exit: 10, months: 18 }],
        sectorProfiles: [{ id: 'srv-sector', name: 'FinTech', targetPercentage: 100 }],
        allocations: [{ id: 'srv-alloc', category: 'New Investments', percentage: 100 }],
        followOnChecks: { A: 100, B: 200, C: 300 },
      },
      etag: SERVER_ETAG,
    });

    act(() => {
      fundStore.setState({
        ...fundStore.getState(),
        fundName: 'Local Cache Fund',
        draftFundId: 88,
        draftServerReady: true,
      });
    });

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    expect(screen.getByTestId('draft-hydrating')).toBeInTheDocument();

    await waitFor(() => {
      expect(mockFetchFundDraft).toHaveBeenCalledWith(88);
    });

    await waitFor(() => {
      expect(screen.getByText('Fund Basics Step')).toBeInTheDocument();
    });

    expect(fundStore.getState().fundName).toBe('Server Fund');
    expect(fundStore.getState().draftServerReady).toBe(true);
    expect(fundStore.getState().draftETag).toBe(SERVER_ETAG);
    expect(screen.getByTestId('draft-sync-status')).toHaveTextContent('Latest draft saved');
    // Hydration is not a save: no "saved at" time for a draft loaded from the server.
    expect(screen.getByTestId('draft-sync-status')).not.toHaveTextContent(/saved at/);
  });

  it('autosaves edits made after a same-tab reload restores a server-ready draft', async () => {
    mockSaveFundDraft.mockResolvedValue({ config: {}, etag: NEXT_ETAG, replayed: false });

    act(() => {
      fundStore.setState({
        ...fundStore.getState(),
        fundName: 'Restored Fund',
        draftFundId: 88,
        draftServerReady: true,
        draftETag: SERVER_ETAG,
      });
    });
    mockFetchFundDraft.mockResolvedValue({
      config: fundStoreToDraftWriteV1(fundStore.getState(), { includeEconomicsAssumptions: false }),
      etag: SERVER_ETAG,
    });

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    await waitFor(() =>
      expect(screen.getByTestId('draft-sync-status')).toHaveTextContent('Latest draft saved')
    );
    expect(screen.getByTestId('draft-sync-status')).not.toHaveTextContent(/saved at/);
    await waitFor(() => expect(mockSaveFundDraft).not.toHaveBeenCalled());

    act(() => {
      fundStore.setState({ ...fundStore.getState(), fundName: 'Edited after reload' });
    });

    expect(screen.getByTestId('draft-sync-status')).toHaveTextContent('Saving draft');
    await waitFor(() => {
      expect(mockSaveFundDraft).toHaveBeenCalledWith(
        88,
        expect.objectContaining({ fundName: 'Edited after reload' }),
        expect.objectContaining({ etag: SERVER_ETAG })
      );
    });
    await waitFor(() =>
      expect(screen.getByTestId('draft-sync-status')).toHaveTextContent(/Latest draft saved at /)
    );
    expect(fundStore.getState().draftETag).toBe(NEXT_ETAG);
  });

  it('treats restored edits ahead of the acknowledged revision as unsettled and saves them', async () => {
    mockSaveFundDraft.mockResolvedValue({ config: {}, etag: NEXT_ETAG, replayed: false });
    act(() => {
      fundStore.setState({
        ...fundStore.getState(),
        fundName: 'Server Name',
        draftFundId: 88,
        draftServerReady: true,
        draftETag: SERVER_ETAG,
      });
    });
    mockFetchFundDraft.mockResolvedValue({
      config: fundStoreToDraftWriteV1(fundStore.getState(), { includeEconomicsAssumptions: false }),
      etag: SERVER_ETAG,
    });
    act(() => {
      fundStore.setState({ ...fundStore.getState(), fundName: 'Unsaved Local Edit' });
    });

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    await waitFor(() =>
      expect(screen.getByTestId('draft-sync-status')).toHaveTextContent('Saving draft')
    );
    expect(fundStore.getState().draftSyncStatus).toBe('saving');
    await waitFor(() => {
      expect(mockSaveFundDraft).toHaveBeenCalledWith(
        88,
        expect.objectContaining({ fundName: 'Unsaved Local Edit' }),
        expect.objectContaining({ etag: SERVER_ETAG })
      );
    });
    await waitFor(() => expect(fundStore.getState().draftSyncStatus).toBe('synced'));
  });

  it('holds local values and asks for a choice when the acknowledged revision is stale', async () => {
    mockFetchFundDraft.mockResolvedValue({
      config: { fundName: 'Server Fund', fundSize: 5 },
      etag: NEXT_ETAG,
    });

    act(() => {
      fundStore.setState({
        ...fundStore.getState(),
        fundName: 'Local Edits',
        draftFundId: 88,
        draftServerReady: true,
        draftETag: SERVER_ETAG,
      });
    });

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    await waitFor(() => {
      expect(screen.getByTestId('draft-stale')).toBeInTheDocument();
    });
    expect(fundStore.getState().fundName).toBe('Local Edits');
    expect(mockSaveFundDraft).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Load server draft' }));

    await waitFor(() => {
      expect(fundStore.getState().fundName).toBe('Server Fund');
    });
    expect(fundStore.getState().draftETag).toBe(NEXT_ETAG);
    expect(screen.getByTestId('draft-sync-status')).toHaveTextContent('Latest draft saved');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    expect(mockSaveFundDraft).not.toHaveBeenCalled();
  });

  it('keeps local values and resubmits them over the current revision on request', async () => {
    mockFetchFundDraft.mockResolvedValue({
      config: { fundName: 'Server Fund' },
      etag: NEXT_ETAG,
    });
    mockSaveFundDraft.mockResolvedValue({
      config: {},
      etag: '"0000000000000003"',
      replayed: false,
    });

    act(() => {
      fundStore.setState({
        ...fundStore.getState(),
        fundName: 'Local Edits',
        draftFundId: 88,
        draftServerReady: true,
        draftETag: SERVER_ETAG,
      });
    });

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    await waitFor(() => expect(screen.getByTestId('draft-stale')).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: 'Keep my changes' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Overwrite saved draft' }));

    await waitFor(() => {
      expect(mockSaveFundDraft).toHaveBeenCalledWith(
        88,
        expect.objectContaining({ fundName: 'Local Edits' }),
        expect.objectContaining({ etag: NEXT_ETAG })
      );
    });
    expect(fundStore.getState().draftETag).toBe('"0000000000000003"');
  });

  it('rebuilds the stale choice from ETags for the state a workspace 412 leaves behind', async () => {
    mockFetchFundDraft.mockResolvedValue({
      config: { fundName: 'Server Fund' },
      etag: NEXT_ETAG,
    });
    mockSaveFundDraft.mockResolvedValue({
      config: {},
      etag: '"0000000000000003"',
      replayed: false,
    });

    act(() => {
      fundStore.setState({
        ...fundStore.getState(),
        fundName: 'Local Edits',
        draftFundId: 88,
        draftServerReady: true,
        draftETag: SERVER_ETAG,
        draftSyncStatus: 'stale',
        pendingCommand: null,
      });
    });

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    // The preset status already renders the banner; wait for the recovery read first.
    await waitFor(() => expect(mockFetchFundDraft).toHaveBeenCalledWith(88));
    expect(mockFetchFundDraft).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('draft-stale')).toBeInTheDocument());
    expect(fundStore.getState().fundName).toBe('Local Edits');
    expect(mockSaveFundDraft).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Keep my changes' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Overwrite saved draft' }));

    await waitFor(() =>
      expect(mockSaveFundDraft).toHaveBeenCalledWith(
        88,
        expect.objectContaining({ fundName: 'Local Edits' }),
        expect.objectContaining({ etag: NEXT_ETAG })
      )
    );
  });

  it('overwrites a newer server revision when local content was acknowledged at an older ETag', async () => {
    act(() => {
      fundStore.setState({
        ...fundStore.getState(),
        fundName: 'Local Edits',
        draftFundId: 88,
        draftServerReady: true,
        draftETag: SERVER_ETAG,
      });
    });
    mockFetchFundDraft
      .mockResolvedValueOnce({
        config: fundStoreToDraftWriteV1(fundStore.getState()),
        etag: SERVER_ETAG,
      })
      .mockResolvedValueOnce({
        config: { fundName: 'Server Revision' },
        etag: '"0000000000000003"',
      });
    mockSaveFundDraft.mockResolvedValue({
      config: {},
      etag: NEXT_ETAG,
      replayed: false,
    });

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    await waitFor(() => expect(mockFetchFundDraft).toHaveBeenCalledTimes(1));
    act(() => fundStore.setState({ draftSyncStatus: 'stale' }));

    await userEvent.click(screen.getByRole('button', { name: 'Keep my changes' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Overwrite saved draft' }));

    await waitFor(() =>
      expect(mockSaveFundDraft).toHaveBeenCalledWith(
        88,
        expect.objectContaining({ fundName: 'Local Edits' }),
        expect.objectContaining({ etag: '"0000000000000003"' })
      )
    );
  });

  it('autosaves the routed wizard to the server after draft identity bootstrap', async () => {
    mockSaveFundDraft.mockResolvedValue({ config: {}, etag: NEXT_ETAG, replayed: false });

    act(() => {
      fundStore.setState({
        ...fundStore.getState(),
        fundName: 'Initial Draft',
        draftFundId: 55,
        draftServerReady: false,
      });
    });

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    act(() => {
      fundStore.setState({
        ...fundStore.getState(),
        fundName: 'Changed Draft Name',
      });
    });

    expect(screen.getByTestId('draft-sync-status')).toHaveTextContent('Saving draft');

    await waitFor(() => {
      expect(mockSaveFundDraft).toHaveBeenCalledWith(
        55,
        expect.objectContaining({ fundName: 'Changed Draft Name' }),
        expect.objectContaining({ key: expect.any(String), etag: null })
      );
    });

    expect(fundStore.getState().draftServerReady).toBe(true);
    expect(fundStore.getState().draftETag).toBe(NEXT_ETAG);
    expect(fundStore.getState().pendingCommand).toBeNull();
    expect(screen.getByTestId('draft-sync-status')).toHaveTextContent('Latest draft saved');
  });

  it('keeps the command key across an uncertain save and replays it on retry', async () => {
    mockSaveFundDraft
      .mockRejectedValueOnce(new FundWorkflowUncertainError('Request timed out', true))
      .mockResolvedValueOnce({ config: {}, etag: NEXT_ETAG, replayed: true });

    act(() => {
      fundStore.setState({ ...fundStore.getState(), draftFundId: 55, draftServerReady: false });
    });

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    act(() => {
      fundStore.setState({ ...fundStore.getState(), fundName: 'Uncertain Draft' });
    });

    await waitFor(() => expect(screen.getByTestId('draft-uncertain')).toBeInTheDocument());
    const pending = fundStore.getState().pendingCommand;
    expect(pending?.operation).toBe('save_draft');

    await userEvent.click(screen.getByRole('button', { name: 'Check save status' }));

    await waitFor(() => expect(mockSaveFundDraft).toHaveBeenCalledTimes(2));
    expect(mockSaveFundDraft.mock.calls[1]?.[2]).toMatchObject({ key: pending?.key });
    await waitFor(() =>
      expect(screen.getByTestId('draft-sync-status')).toHaveTextContent('Latest draft saved')
    );
    expect(fundStore.getState().pendingCommand).toBeNull();
  });

  it.each([
    new FundWorkflowUncertainError('lost response', false),
    new ApiError(409, 'Retry command', 'REQUEST_IN_PROGRESS'),
  ])(
    'holds edits behind an unresolved save and replays the original request: %s',
    async (failure) => {
      let rejectFirst!: (error: unknown) => void;
      mockSaveFundDraft
        .mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              rejectFirst = reject;
            })
        )
        .mockResolvedValue({ config: {}, etag: NEXT_ETAG, replayed: true });
      act(() =>
        fundStore.setState({ draftFundId: 55, draftETag: SERVER_ETAG, draftServerReady: false })
      );
      const { default: FundSetup } = await import('@/pages/fund-setup');
      const view = render(<FundSetup />);
      act(() => fundStore.setState({ fundName: 'Original request' }));
      await waitFor(() => expect(mockSaveFundDraft).toHaveBeenCalledTimes(1));
      const original = mockSaveFundDraft.mock.calls[0];
      act(() => fundStore.setState({ fundName: 'Edited while saving' }));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 650));
      });
      await act(async () => {
        rejectFirst(failure);
      });
      expect(mockSaveFundDraft).toHaveBeenCalledTimes(1);
      // A new mount must not fetch over, replace, or forget the uncertain request.
      view.unmount();
      act(() => fundStore.setState({ draftServerReady: true }));
      render(<FundSetup />);
      await userEvent.click(await screen.findByRole('button', { name: 'Check save status' }));
      await waitFor(() => expect(mockSaveFundDraft).toHaveBeenCalledTimes(3));
      expect(mockSaveFundDraft.mock.calls[1]).toEqual(original);
      expect(mockSaveFundDraft.mock.calls[2]?.[1]).toMatchObject({
        fundName: 'Edited while saving',
      });
      expect(mockSaveFundDraft.mock.calls[2]?.[2]).toMatchObject({ etag: NEXT_ETAG });
      expect(mockSaveFundDraft.mock.calls[2]?.[2].key).not.toBe(original?.[2].key);
      expect(mockFetchFundDraft).not.toHaveBeenCalled();
      expect(fundStore.getState().pendingCommand).toBeNull();
    }
  );

  it('reports a stale revision on save without rebasing local values', async () => {
    mockSaveFundDraft.mockRejectedValueOnce(
      new ApiError(412, 'Draft revision is stale', 'PRECONDITION_FAILED', undefined, undefined, {
        current: NEXT_ETAG,
      })
    );

    act(() => {
      fundStore.setState({ ...fundStore.getState(), draftFundId: 55, draftServerReady: false });
    });

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    act(() => {
      fundStore.setState({ ...fundStore.getState(), fundName: 'Conflicting Draft' });
    });

    await waitFor(() => expect(screen.getByTestId('draft-stale')).toBeInTheDocument());
    expect(fundStore.getState().fundName).toBe('Conflicting Draft');
    expect(fundStore.getState().pendingCommand).toBeNull();
  });

  it('reports a missing draft after save and does not schedule another PUT', async () => {
    mockSaveFundDraft.mockRejectedValueOnce(
      new ApiError(404, 'No active draft', 'NO_ACTIVE_DRAFT')
    );
    act(() => {
      fundStore.setState({ ...fundStore.getState(), draftFundId: 55, draftServerReady: false });
    });
    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    act(() => {
      fundStore.setState({ ...fundStore.getState(), fundName: 'Missing Draft' });
    });
    await waitFor(() =>
      expect(screen.getByTestId('draft-missing')).toHaveTextContent('No active draft')
    );
    expect(fundStore.getState().draftSyncStatus).toBe('error');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    expect(mockSaveFundDraft).toHaveBeenCalledTimes(1);
  });

  it.each(['Load server draft', 'Keep my changes'])(
    'ignores stale %s results after a session switch',
    async (action) => {
      let resolveRead!: (value: unknown) => void;
      mockFetchFundDraft.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRead = resolve;
          })
      );
      act(() =>
        fundStore.setState({ draftFundId: 55, draftServerReady: false, fundName: 'Old session' })
      );
      const { default: FundSetup } = await import('@/pages/fund-setup');
      render(<FundSetup />);
      act(() => fundStore.getState().setDraftSyncStatus('stale'));
      await userEvent.click(screen.getByRole('button', { name: action }));
      if (action === 'Keep my changes') {
        await userEvent.click(await screen.findByRole('button', { name: 'Overwrite saved draft' }));
      }
      expect(mockFetchFundDraft).toHaveBeenCalledTimes(1);
      act(() =>
        fundStore.setState({ sessionId: 'replacement-session', fundName: 'New actor values' })
      );
      await act(async () => {
        resolveRead({ config: { fundName: 'Old actor server snapshot' }, etag: NEXT_ETAG });
      });
      expect(fundStore.getState().fundName).toBe('New actor values');
      expect(fundStore.getState().draftETag).toBeNull();
      expect(mockSaveFundDraft).not.toHaveBeenCalled();
    }
  );

  it('retries authoritative draft hydration when the initial server load fails', async () => {
    mockFetchFundDraft.mockRejectedValueOnce(new Error('Draft load failed')).mockResolvedValueOnce({
      config: {
        fundName: 'Recovered Fund',
        fundSize: 75_000_000,
        stages: [{ id: 'recovered-stage', name: 'Seed', graduate: 30, exit: 10, months: 18 }],
        sectorProfiles: [{ id: 'recovered-sector', name: 'AI', targetPercentage: 100 }],
        allocations: [{ id: 'recovered-alloc', category: 'New Investments', percentage: 100 }],
        followOnChecks: { A: 10, B: 20, C: 30 },
      },
      etag: SERVER_ETAG,
    });

    act(() => {
      fundStore.setState({
        ...fundStore.getState(),
        draftFundId: 90,
        draftServerReady: true,
      });
    });

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    await waitFor(() => {
      expect(screen.getByTestId('draft-sync-error')).toHaveTextContent('Draft load failed');
    });
    expect(screen.queryByText('Fund Basics Step')).not.toBeInTheDocument();
    expect(screen.getByTestId('draft-recovery-required')).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Retry Sync' }));

    await waitFor(() => {
      expect(mockFetchFundDraft).toHaveBeenCalledTimes(2);
    });

    await waitFor(() => {
      expect(screen.getByText('Fund Basics Step')).toBeInTheDocument();
    });

    expect(fundStore.getState().fundName).toBe('Recovered Fund');
  });

  it('stops on a fund with no active draft and offers its model instead of recreating one', async () => {
    mockFetchFundDraft.mockRejectedValueOnce(new ApiError(404, 'No draft found'));

    act(() => {
      fundStore.setState({
        ...fundStore.getState(),
        fundName: 'Local Cache Fund',
        draftFundId: 91,
        draftServerReady: true,
      });
    });

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);

    await waitFor(() => {
      expect(mockFetchFundDraft).toHaveBeenCalledWith(91);
    });

    await waitFor(() => {
      expect(screen.getByTestId('draft-missing')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('draft-hydrating')).not.toBeInTheDocument();
    expect(fundStore.getState().draftFundId).toBe(91);
    expect(fundStore.getState().draftServerReady).toBe(true);
    expect(fundStore.getState().fundName).toBe('Local Cache Fund');
    expect(mockSaveFundDraft).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Open model' }));
    expect(mockSetLocation).toHaveBeenCalledWith('/fund-model-results/91');
  });

  it.each([false, true])(
    'starts a same-fund revision with hydration recovery %s',
    async (needsServerHydration) => {
      mockFetchFundDraft.mockRejectedValueOnce(new ApiError(404, 'No draft found'));
      mockFetchFundRevisionSource.mockResolvedValueOnce({
        sourceConfigId: 701,
        sourceConfigVersion: 4,
        config: { fundName: 'Published baseline', fundSize: 20_000_000 },
        etag: SERVER_ETAG,
      });
      mockStartFundRevision.mockResolvedValueOnce({
        config: { fundName: 'Published baseline', fundSize: 20_000_000 },
        etag: NEXT_ETAG,
        replayed: false,
      });
      act(() => {
        fundStore.setState({
          draftFundId: 91,
          draftServerReady: true,
          needsServerHydration,
          fundName: 'Local stale cache',
        });
      });

      const { default: FundSetup } = await import('@/pages/fund-setup');
      render(<FundSetup />);
      await userEvent.click(await screen.findByTestId('start-fund-revision'));

      await waitFor(() => expect(mockStartFundRevision).toHaveBeenCalledTimes(1));
      expect(mockStartFundRevision).toHaveBeenCalledWith(
        91,
        { sourceConfigId: 701, sourceConfigVersion: 4 },
        expect.objectContaining({ etag: SERVER_ETAG })
      );
      await waitFor(() => expect(screen.getByText('Fund Basics Step')).toBeInTheDocument());
      expect(fundStore.getState()).toMatchObject({
        draftFundId: 91,
        draftServerReady: true,
        needsServerHydration: false,
        draftETag: NEXT_ETAG,
        pendingCommand: null,
        fundName: 'Published baseline',
        fundSize: 20_000_000,
      });
    }
  );

  it.each([false, true])(
    'replays an uncertain revision with hydration recovery %s',
    async (needsServerHydration) => {
      mockFetchFundDraft.mockRejectedValueOnce(new ApiError(404, 'No draft found'));
      mockFetchFundRevisionSource.mockResolvedValueOnce({
        sourceConfigId: 701,
        sourceConfigVersion: 4,
        config: { fundName: 'Published baseline' },
        etag: SERVER_ETAG,
      });
      mockStartFundRevision
        .mockRejectedValueOnce(new FundWorkflowUncertainError('Lost acknowledgement', false))
        .mockResolvedValueOnce({
          config: { fundName: 'Published baseline' },
          etag: NEXT_ETAG,
          replayed: true,
        });
      act(() =>
        fundStore.setState({ draftFundId: 91, draftServerReady: true, needsServerHydration })
      );

      const { default: FundSetup } = await import('@/pages/fund-setup');
      render(<FundSetup />);
      await userEvent.click(await screen.findByTestId('start-fund-revision'));
      await waitFor(() => expect(fundStore.getState().pendingCommand?.source).toBe('published'));
      expect(screen.getByTestId('draft-missing')).toHaveTextContent(
        'Could not confirm the revision; it may have completed'
      );
      const first = mockStartFundRevision.mock.calls[0];

      await userEvent.click(screen.getByTestId('start-fund-revision'));
      await waitFor(() => expect(mockStartFundRevision).toHaveBeenCalledTimes(2));
      expect(mockStartFundRevision.mock.calls[1]).toEqual(first);
      expect(mockFetchFundRevisionSource).toHaveBeenCalledTimes(1);
      expect(fundStore.getState().pendingCommand).toBeNull();
      expect(fundStore.getState().needsServerHydration).toBe(false);
    }
  );

  it('replays an uncertain revision into conflict recovery with the same request', async () => {
    let rejectRecoveryRead!: (error: unknown) => void;
    let resolveRecoveryRead!: (value: { config: Record<string, unknown>; etag: string }) => void;
    mockFetchFundDraft
      .mockRejectedValueOnce(new ApiError(404, 'No draft found'))
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectRecoveryRead = reject;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRecoveryRead = resolve;
          })
      );
    mockFetchFundRevisionSource.mockResolvedValueOnce({
      sourceConfigId: 701,
      sourceConfigVersion: 4,
      config: { fundName: 'Published baseline' },
      etag: SERVER_ETAG,
    });
    mockStartFundRevision
      .mockRejectedValueOnce(new FundWorkflowUncertainError('Lost acknowledgement', false))
      .mockRejectedValueOnce(new ApiError(409, 'A draft already exists', 'ACTIVE_DRAFT_EXISTS'));
    act(() => fundStore.setState({ draftFundId: 91, draftServerReady: true }));

    const { default: FundSetup } = await import('@/pages/fund-setup');
    const view = render(<FundSetup />);
    await userEvent.click(await screen.findByTestId('start-fund-revision'));
    await waitFor(() => expect(fundStore.getState().pendingCommand?.source).toBe('published'));
    expect(screen.getByTestId('draft-missing')).toHaveTextContent(
      'Could not confirm the revision; it may have completed'
    );
    const firstRequest = mockStartFundRevision.mock.calls[0];

    view.unmount();
    render(<FundSetup />);
    await userEvent.click(await screen.findByTestId('start-fund-revision'));
    expect(await screen.findByTestId('draft-hydrating')).toBeInTheDocument();
    await act(async () => rejectRecoveryRead(new Error('Temporary read failure')));
    expect(await screen.findByTestId('draft-sync-error')).toHaveTextContent(
      'Temporary read failure'
    );
    expect(mockStartFundRevision.mock.calls[1]).toEqual(firstRequest);
    expect(mockFetchFundRevisionSource).toHaveBeenCalledTimes(1);
    expect(fundStore.getState()).toMatchObject({
      pendingCommand: null,
      needsServerHydration: true,
    });
    expect(mockSaveFundDraft).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Retry Sync' }));
    expect(await screen.findByTestId('draft-hydrating')).toBeInTheDocument();
    await act(async () =>
      resolveRecoveryRead({
        config: { fundName: 'Revision from another tab' },
        etag: NEXT_ETAG,
      })
    );
    await waitFor(() => expect(fundStore.getState().draftSyncStatus).toBe('synced'));
    expect(fundStore.getState()).toMatchObject({
      fundName: 'Revision from another tab',
      pendingCommand: null,
      needsServerHydration: false,
      draftETag: NEXT_ETAG,
    });
    expect(mockStartFundRevision).toHaveBeenCalledTimes(2);
    expect(mockSaveFundDraft).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'loads a concurrently created draft with read retry %s',
    async (retryRead) => {
      mockFetchFundDraft.mockRejectedValueOnce(new ApiError(404, 'No draft found'));
      if (retryRead) mockFetchFundDraft.mockRejectedValueOnce(new Error('Temporary read failure'));
      mockFetchFundDraft.mockResolvedValue({
        config: { fundName: 'Revision from another tab', fundSize: 25_000_000 },
        etag: NEXT_ETAG,
      });
      mockFetchFundRevisionSource.mockResolvedValueOnce({
        sourceConfigId: 701,
        sourceConfigVersion: 4,
        config: { fundName: 'Published baseline' },
        etag: SERVER_ETAG,
      });
      mockStartFundRevision.mockRejectedValueOnce(
        new ApiError(409, 'A draft already exists', 'ACTIVE_DRAFT_EXISTS')
      );
      act(() => fundStore.setState({ draftFundId: 91, draftServerReady: true }));

      const { default: FundSetup } = await import('@/pages/fund-setup');
      render(<FundSetup />);
      await userEvent.click(await screen.findByTestId('start-fund-revision'));

      if (retryRead) {
        expect(await screen.findByTestId('draft-sync-error')).toHaveTextContent(
          'Temporary read failure'
        );
        expect(fundStore.getState().needsServerHydration).toBe(true);
        expect(screen.queryByText('Fund Basics Step')).not.toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Retry Sync' }));
      }
      await waitFor(() => expect(fundStore.getState().fundName).toBe('Revision from another tab'));
      expect(screen.queryByTestId('draft-missing')).not.toBeInTheDocument();
      expect(screen.getByText('Fund Basics Step')).toBeInTheDocument();
      expect(fundStore.getState()).toMatchObject({
        draftETag: NEXT_ETAG,
        draftSyncStatus: 'synced',
        needsServerHydration: false,
        pendingCommand: null,
      });
      expect(mockStartFundRevision).toHaveBeenCalledTimes(1);
      expect(mockSaveFundDraft).not.toHaveBeenCalled();
    }
  );

  it('arms hydration atomically before clearing a conflicting revision command', async () => {
    let resolveDraft!: (value: { config: Record<string, unknown>; etag: string }) => void;
    mockFetchFundDraft
      .mockRejectedValueOnce(new ApiError(404, 'No draft found'))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveDraft = resolve;
          })
      );
    mockFetchFundRevisionSource.mockResolvedValueOnce({
      sourceConfigId: 701,
      sourceConfigVersion: 4,
      config: { fundName: 'Published baseline' },
      etag: SERVER_ETAG,
    });
    mockStartFundRevision.mockRejectedValueOnce(
      new ApiError(409, 'A draft already exists', 'ACTIVE_DRAFT_EXISTS')
    );
    act(() =>
      fundStore.setState({
        draftFundId: 91,
        draftServerReady: true,
        needsServerHydration: false,
      })
    );
    const observed: Array<{ pending: boolean; hydration: boolean }> = [];
    const unsubscribe = fundStore.subscribe((state) => {
      observed.push({
        pending: state.pendingCommand !== null,
        hydration: state.needsServerHydration,
      });
    });

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    await userEvent.click(await screen.findByTestId('start-fund-revision'));

    await waitFor(() =>
      expect(fundStore.getState()).toMatchObject({
        pendingCommand: null,
        needsServerHydration: true,
      })
    );
    expect(screen.getByTestId('draft-hydrating')).toBeInTheDocument();
    const commandStarted = observed.findIndex((state) => state.pending);
    expect(commandStarted).toBeGreaterThanOrEqual(0);
    expect(observed.slice(commandStarted).some((state) => !state.pending && !state.hydration)).toBe(
      false
    );
    expect(mockSaveFundDraft).not.toHaveBeenCalled();

    await act(async () => {
      resolveDraft({
        config: { fundName: 'Revision from another tab' },
        etag: NEXT_ETAG,
      });
    });
    await waitFor(() => expect(fundStore.getState().draftSyncStatus).toBe('synced'));
    expect(fundStore.getState()).toMatchObject({
      pendingCommand: null,
      needsServerHydration: false,
      draftETag: NEXT_ETAG,
    });
    expect(mockSaveFundDraft).not.toHaveBeenCalled();
    unsubscribe();
  });

  it.each(['fund', 'session'] as const)(
    'ignores a failed revision source after the %s changes',
    async (changedIdentity) => {
      let rejectSource!: (error: Error) => void;
      mockFetchFundDraft.mockRejectedValueOnce(new ApiError(404, 'No draft found'));
      mockFetchFundRevisionSource.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectSource = reject;
          })
      );
      act(() => fundStore.setState({ draftFundId: 91, draftServerReady: true }));

      const { default: FundSetup } = await import('@/pages/fund-setup');
      render(<FundSetup />);
      await userEvent.click(await screen.findByTestId('start-fund-revision'));
      act(() =>
        fundStore.setState({
          ...(changedIdentity === 'fund'
            ? { draftFundId: 92, draftServerReady: false }
            : { sessionId: crypto.randomUUID() }),
          draftSyncStatus: 'synced',
        })
      );
      await act(async () => rejectSource(new Error('Old source failed')));

      expect(fundStore.getState().draftSyncStatus).toBe('synced');
      expect(screen.queryByText('Old source failed')).not.toBeInTheDocument();
      expect(mockStartFundRevision).not.toHaveBeenCalled();
      expect(fundStore.getState().pendingCommand).toBeNull();
    }
  );

  it('shows a rejected revision message while keeping revision recovery available', async () => {
    mockFetchFundDraft.mockRejectedValueOnce(new ApiError(404, 'No draft found'));
    mockFetchFundRevisionSource.mockResolvedValueOnce({
      sourceConfigId: 701,
      sourceConfigVersion: 4,
      config: { fundName: 'Published baseline' },
      etag: SERVER_ETAG,
    });
    mockStartFundRevision.mockRejectedValueOnce(
      new ApiError(403, 'You do not have permission to start this revision')
    );
    act(() => fundStore.setState({ draftFundId: 91, draftServerReady: true }));

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    await userEvent.click(await screen.findByTestId('start-fund-revision'));

    await waitFor(() =>
      expect(screen.getByTestId('draft-missing')).toHaveTextContent(
        'You do not have permission to start this revision'
      )
    );
    expect(screen.getByTestId('start-fund-revision')).toHaveTextContent('Start revision');
    expect(fundStore.getState().pendingCommand).toBeNull();
  });

  it('does not dispatch a revision after the workspace changes during source load', async () => {
    let resolveSource!: (value: unknown) => void;
    mockFetchFundDraft.mockRejectedValueOnce(new ApiError(404, 'No draft found'));
    mockFetchFundRevisionSource.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSource = resolve;
        })
    );
    act(() => fundStore.setState({ draftFundId: 91, draftServerReady: true }));

    const { default: FundSetup } = await import('@/pages/fund-setup');
    render(<FundSetup />);
    await userEvent.click(await screen.findByTestId('start-fund-revision'));
    act(() => fundStore.getState().resumeServerDraft(92));
    await act(async () => {
      resolveSource({
        sourceConfigId: 701,
        sourceConfigVersion: 4,
        config: { fundName: 'Old published source' },
        etag: SERVER_ETAG,
      });
    });

    expect(mockStartFundRevision).not.toHaveBeenCalled();
    expect(fundStore.getState().draftFundId).toBe(92);
    expect(fundStore.getState().pendingCommand).toBeNull();
  });
});
