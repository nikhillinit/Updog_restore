import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import InvestmentRoundsStepV2 from '@/pages/InvestmentRoundsStepV2';
import { fundStore } from '@/stores/fundStore';
import { createWouterWrapper } from '../../utils/withWouter';

function renderInvestmentRoundsStep({ strict = false } = {}) {
  const { Wrapper } = createWouterWrapper('/fund-setup?step=2');
  const tree = (
    <Wrapper>
      <InvestmentRoundsStepV2 />
    </Wrapper>
  );
  return render(strict ? <React.StrictMode>{tree}</React.StrictMode> : tree);
}

function getGraduationInput(stageName: string) {
  return screen.getByRole('spinbutton', { name: `${stageName} graduation rate` });
}

describe('InvestmentRoundsStepV2', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();

    act(() => {
      fundStore.setState(
        {
          ...fundStore.getInitialState(),
          hydrated: true,
          draftFundId: null,
          draftServerReady: false,
        },
        true
      );
    });
  });

  it('switches profiles and adds a stage without offering unavailable profile actions', () => {
    renderInvestmentRoundsStep();

    const profile = screen.getByRole('button', { name: 'B2B SaaS' });
    fireEvent.click(profile);
    expect(profile).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'B2B SaaS' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /duplicate|add sector profile/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add Stage' }));
    expect(screen.getByText('6 investment stages defined')).toBeVisible();
  });

  it('loads pristine defaults with next-step enabled', () => {
    renderInvestmentRoundsStep();

    const gradInput = getGraduationInput('Series C');

    expect(gradInput).toHaveValue(0);
    expect(screen.getByTestId('next-step')).toBeEnabled();
  });

  it('restores edited rates and added stages without replacing them on the next edit', () => {
    const firstVisit = renderInvestmentRoundsStep();
    fireEvent.change(getGraduationInput('Seed'), { target: { value: '47' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Stage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Seed investment stage assumptions' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Seed exit rate' }), {
      target: { value: '8' },
    });
    const saved = fundStore.getState().stages;
    firstVisit.unmount();

    renderInvestmentRoundsStep({ strict: true });
    expect(fundStore.getState().stages).toBe(saved);
    expect(getGraduationInput('Seed')).toHaveValue(47);
    expect(getGraduationInput('New Stage')).toHaveValue(0);
    fireEvent.click(screen.getByRole('button', { name: 'Seed investment stage assumptions' }));
    expect(screen.getByRole('spinbutton', { name: 'Seed exit rate' })).toHaveValue(8);
    fireEvent.change(getGraduationInput('Series A'), { target: { value: '51' } });
    expect(fundStore.getState().stages).toHaveLength(6);
    expect(fundStore.getState().stages.find((stage) => stage.name === 'Seed')).toMatchObject({
      graduate: 47,
      exit: 8,
    });
  });

  it('does not replace the saved strategy when editing local assumptions', () => {
    const saved = fundStore.getState().stages;
    renderInvestmentRoundsStep();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Seed valuation' }), {
      target: { value: '15' },
    });
    expect(fundStore.getState().stages).toBe(saved);
  });

  it('disables next-step after an invalid terminal-stage edit', () => {
    renderInvestmentRoundsStep();

    const gradInput = getGraduationInput('Series C');

    fireEvent.change(gradInput, { target: { value: '10' } });
    expect(screen.getByText(/last stage must have a 0% graduation rate/i)).toBeInTheDocument();

    expect(screen.getByTestId('next-step')).toBeDisabled();
  });

  it('restores valid defaults after resetting an invalid terminal stage', () => {
    renderInvestmentRoundsStep();

    const nextButton = screen.getByTestId('next-step');
    const stageRoot = screen.getByRole('group', { name: 'Series C investment round' });
    const gradInput = getGraduationInput('Series C');

    fireEvent.change(gradInput, { target: { value: '90' } });
    expect(nextButton).toBeDisabled();

    fireEvent.click(
      within(stageRoot).getByRole('button', { name: 'Series C investment stage assumptions' })
    );
    fireEvent.click(within(stageRoot).getByRole('button', { name: /reset to defaults/i }));

    expect(getGraduationInput('Series C')).toHaveValue(0);
    expect(nextButton).toBeEnabled();
  });

  // F_1.3.6 5b: mount never syncs this step's table into the store (StrictMode double-invokes
  // mount effects, so a skip-first-run guard would still sync); a user edit does, and the stored
  // sector profiles and allocations survive both (the old mount sync cleared them).
  it('leaves the stored strategy alone on mount and syncs stages only after a user edit', () => {
    const markerStages = [
      { id: 'marker-stage', name: 'Marker', graduate: 30, exit: 10, months: 18 },
    ];
    const sectorProfiles = [
      { id: 'marker-sector', name: 'Climate', targetPercentage: 100, description: 'Marker' },
    ];
    const allocations = [
      { id: 'marker-alloc', category: 'New Investments', percentage: 100, description: 'Marker' },
    ];
    act(() => {
      fundStore.setState({ stages: markerStages, sectorProfiles, allocations });
    });

    renderInvestmentRoundsStep({ strict: true });

    expect(fundStore.getState().stages).toEqual(markerStages);
    expect(fundStore.getState().sectorProfiles).toEqual(sectorProfiles);
    expect(fundStore.getState().allocations).toEqual(allocations);

    fireEvent.change(getGraduationInput('Seed'), { target: { value: '45' } });

    const stages = fundStore.getState().stages;
    expect(stages.map((stage) => stage.name)).toEqual([
      'Pre-Seed',
      'Seed',
      'Series A',
      'Series B',
      'Series C',
    ]);
    expect(stages.find((stage) => stage.name === 'Seed')?.graduate).toBe(45);
    expect(fundStore.getState().sectorProfiles).toEqual(sectorProfiles);
    expect(fundStore.getState().allocations).toEqual(allocations);
  });
});
