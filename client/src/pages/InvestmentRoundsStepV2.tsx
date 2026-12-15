/**
 * InvestmentRoundsStepV2 - Redesigned investment rounds wizard step
 *
 * Features:
 * - Accordion-based stage editing with progressive disclosure
 * - Sector profile controls for switching between profiles
 * - Inline validation callout with real-time metrics
 * - Framer Motion animations
 * - Pre/Post valuation toggle with animated indicator
 *
 * This is a redesign based on Magic Patterns prototype for improved UX.
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useLocation } from 'wouter';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ModernStepContainer } from '@/components/wizard/ModernStepContainer';
import type { StageData } from '@/components/wizard/StageAccordionRow';
import { StageAccordionRow } from '@/components/wizard/StageAccordionRow';
import { SectorProfileSwitcher } from '@/components/wizard/SectorProfileSwitcher';
import type { ValidationIssue } from '@/components/wizard/InvestmentValidationCallout';
import { InvestmentValidationCallout } from '@/components/wizard/InvestmentValidationCallout';
import { InfoBanner } from '@/components/wizard/InfoBanner';
import { ProfileHeader } from '@/components/wizard/ProfileHeader';
import { fundStore } from '@/stores/fundStore';
import { useFundAction } from '@/stores/useFundSelector';
import { DEFAULT_PROFILES, DEFAULT_STAGES } from './constants';

function newStageDefaults(id: string, name: string): StageData {
  return {
    id,
    name,
    roundSize: 10,
    valuation: 50,
    valuationType: 'Pre',
    esop: 10,
    gradRate: 0, // The fund store requires zero graduation for the last stage.
    monthsToNext: 18,
    exitRate: 10,
  };
}

function initialStages(): StageData[] {
  const saved = fundStore.getState().stages;
  // Fresh workspaces have a separate, three-stage strategy. Only restore the
  // editor's own template and appended stages, without writing on mount.
  if (!DEFAULT_STAGES.every((stage, index) => saved[index]?.id === stage.id)) {
    return DEFAULT_STAGES.map((stage) => ({ ...stage }));
  }
  return saved.map(({ id, name, graduate, exit }, index) => ({
    ...(DEFAULT_STAGES[index] ?? newStageDefaults(id, name)),
    name,
    gradRate: graduate,
    exitRate: exit,
  }));
}

export default function InvestmentRoundsStepV2() {
  const [, navigate] = useLocation();
  const [activeProfileId, setActiveProfileId] = useState('default');
  const [stages, setStages] = useState<StageData[]>(initialStages);
  const [validationStatus, setValidationStatus] = useState<'success' | 'warning' | 'error'>(
    'success'
  );
  const [validationIssues, setValidationIssues] = useState<ValidationIssue[]>([]);

  // Get the fromInvestmentStrategy action to sync data to fundStore
  const fromInvestmentStrategy = useFundAction((s) => s.fromInvestmentStrategy);
  // Only a user edit in this step syncs stages to the store. Mount never does:
  // the mount sync replaced the stored stages and scheduled a second draft save.
  const userEditedRef = useRef(false);

  const activeProfile = useMemo(
    () => DEFAULT_PROFILES.find((p) => p.id === activeProfileId) || DEFAULT_PROFILES[0]!,
    [activeProfileId]
  );

  // Handle stage field changes
  const handleStageChange = useCallback(
    (id: string, field: keyof StageData, value: StageData[keyof StageData]) => {
      // Local-only assumptions must not replace the draft's entire strategy.
      if (field === 'gradRate' || field === 'exitRate') userEditedRef.current = true;
      setStages((prev) =>
        prev.map((stage) => (stage.id === id ? { ...stage, [field]: value } : stage))
      );
    },
    []
  );

  // Add new stage
  const handleAddStage = useCallback(() => {
    const id = `custom-${Date.now()}`;
    userEditedRef.current = true;
    setStages((prev) => {
      const number = prev.length - DEFAULT_STAGES.length + 1;
      const name = number === 1 ? 'New Stage' : `New Stage ${number}`;
      return [...prev, newStageDefaults(id, name)];
    });
  }, []);

  // Reset stage to defaults
  const handleResetStage = (id: string) => {
    const stage = stages.find((item) => item.id === id);
    if (!stage) return;
    const defaults = DEFAULT_STAGES.find((s) => s.id === id) ?? newStageDefaults(id, stage.name);
    if (stage.gradRate !== defaults.gradRate || stage.exitRate !== defaults.exitRate) {
      userEditedRef.current = true;
    }
    setStages((prev) => prev.map((item) => (item.id === id ? defaults : item)));
  };

  // Real-time validation
  useEffect(() => {
    const issues: ValidationIssue[] = [];

    stages.forEach((stage, index) => {
      if (stage.gradRate < 0 || stage.gradRate > 100) {
        issues.push({
          field: stage.name,
          message: 'Graduation rate must be between 0-100%',
          severity: 'error',
        });
      } else if (index === stages.length - 1 && stage.gradRate !== 0) {
        issues.push({
          field: stage.name,
          message: 'The last stage must have a 0% graduation rate.',
          severity: 'error',
        });
      }
      if (stage.exitRate < 0 || stage.exitRate > 100) {
        issues.push({
          field: stage.name,
          message: 'Exit rate must be between 0-100%',
          severity: 'error',
        });
      }
      if (stage.gradRate + stage.exitRate > 100) {
        issues.push({
          field: stage.name,
          message: 'Graduation + exit rates cannot exceed 100%',
          severity: 'error',
        });
      }
      if (stage.roundSize <= 0) {
        issues.push({
          field: stage.name,
          message: 'Round size must be greater than 0',
          severity: 'error',
        });
      }
      if (stage.valuation <= 0) {
        issues.push({
          field: stage.name,
          message: 'Valuation must be greater than 0',
          severity: 'error',
        });
      }
    });

    setValidationIssues(issues);
    setValidationStatus(
      issues.length === 0
        ? 'success'
        : issues.some((i) => i.severity === 'error')
          ? 'error'
          : 'warning'
    );
  }, [stages]);

  // Sync user-edited stages to fundStore; keep the stored sector profiles and
  // allocations (an empty array would clear them).
  useEffect(() => {
    if (!userEditedRef.current) return;
    userEditedRef.current = false;
    const stagesForStore = stages.map((stage) => ({
      id: stage.id,
      name: stage.name,
      graduationRate: stage.gradRate,
      exitRate: stage.exitRate,
    }));
    const { sectorProfiles, allocations } = fundStore.getState();
    fromInvestmentStrategy({ stages: stagesForStore, sectorProfiles, allocations });
  }, [stages, fromInvestmentStrategy]);

  // Check if we have validation errors
  const hasErrors = validationIssues.some((i) => i.severity === 'error');

  return (
    <ModernStepContainer
      title="Investment Rounds"
      description="Define the investment stages, valuations, and progression rates"
    >
      <SectorProfileSwitcher
        profiles={DEFAULT_PROFILES}
        activeProfileId={activeProfileId}
        onSelectProfile={setActiveProfileId}
      />
      <ProfileHeader
        profileName={activeProfile.name}
        {...(activeProfile.isDefault !== undefined && { isDefault: activeProfile.isDefault })}
        stageCount={stages.length}
        onAddStage={handleAddStage}
      />

      {/* Info Banner */}
      <InfoBanner
        title="Later rounds support portfolio trajectory modeling"
        description="Keep later-stage rounds when they affect valuation step-ups or exit timing, even if the fund does not initially enter at those rounds. Participation levels are configured in Capital Allocation."
      />

      {/* Stage Accordion Rows */}
      <div className="space-y-4">
        {stages.map((stage) => (
          <StageAccordionRow
            key={stage.id}
            stage={stage}
            onChange={handleStageChange}
            onReset={handleResetStage}
            hasError={validationIssues.some((issue) => issue.field === stage.name)}
          />
        ))}
      </div>
      {/* Validation Callout */}
      <div className="mt-8">
        <InvestmentValidationCallout
          status={validationStatus}
          issues={validationIssues}
          stages={stages}
        />
      </div>

      {/* Navigation */}
      <div className="flex flex-wrap justify-between gap-2 pt-6 mt-6 border-t border-presson-borderSubtle">
        <Button
          data-testid="previous-step"
          variant="outline"
          onClick={() => navigate('/fund-setup?step=1')}
          className="min-h-11 px-3 sm:px-6"
        >
          <ArrowLeft className="h-4 w-4" />
          Previous
        </Button>
        <Button
          data-testid="next-step"
          onClick={() => navigate('/fund-setup?step=3')}
          disabled={hasErrors}
          className="min-h-11 px-3 sm:px-6"
        >
          Next Step
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </ModernStepContainer>
  );
}
