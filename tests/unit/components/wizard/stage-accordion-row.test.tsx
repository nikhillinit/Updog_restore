import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StageAccordionRow, type StageData } from '@/components/wizard/StageAccordionRow';

const seedStage: StageData = {
  id: 'seed',
  name: 'Seed',
  roundSize: 3.5,
  valuation: 16,
  valuationType: 'Pre',
  esop: 20,
  gradRate: 30,
  monthsToNext: 18,
  exitRate: 10,
};

describe('StageAccordionRow', () => {
  beforeEach(() => {
    // Framer Motion restores the scroll position after measuring the expanded height.
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    return () => scroll.mockRestore();
  });

  it('toggles expanded details with keyboard activation', async () => {
    const user = userEvent.setup();
    render(<StageAccordionRow stage={seedStage} onChange={vi.fn()} />);

    const summary = screen.getByRole('button', { name: 'Seed investment stage assumptions' });
    expect(summary).toHaveAttribute('aria-expanded', 'false');

    await user.tab();
    expect(summary).toHaveFocus();
    await user.keyboard('{Enter}');

    expect(summary).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Advanced assumptions')).toBeInTheDocument();

    await user.keyboard(' ');

    expect(summary).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps the stage inputs and valuation controls outside the disclosure button', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<StageAccordionRow stage={seedStage} onChange={onChange} />);
    const summary = screen.getByRole('button', { name: 'Seed investment stage assumptions' });
    expect(within(summary).queryByRole('spinbutton')).not.toBeInTheDocument();
    expect(screen.getAllByRole('spinbutton')).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: 'Post' }));
    expect(onChange).toHaveBeenCalledWith('seed', 'valuationType', 'Post');
    expect(summary).toHaveAttribute('aria-expanded', 'false');
    await user.click(summary);
    expect(screen.getAllByRole('spinbutton')).toHaveLength(6);
    await waitFor(() => expect(screen.getByText('60.0%')).toBeVisible());
  });
});
