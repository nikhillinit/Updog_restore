import React from 'react';
import { useLocation } from 'wouter';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { ArrowRight } from 'lucide-react';
import { spreadIfDefined } from '@/lib/ts/spreadIfDefined';
import { useFundSelector, useFundAction } from '@/stores/useFundSelector';
import { useFundContext } from '@/contexts/FundContext';
import { prepareFundCommand, fundStore } from '@/stores/fundStore';
import { fundStoreToCreateV1 } from '@/adapters/fund-store-adapters';
import {
  createFund,
  handleCredentialRenewalMarker,
  normalizeCreateFundResponse,
} from '@/services/funds';
import { isDraftSaveInFlight, saveDraftAndSettle } from '@/services/fund-draft-settlement';
import { classifyWorkflowError } from '@/services/fund-workflow';
import { useFlag } from '@/hooks/useUnifiedFlag';
import { ModernStepContainer } from '@/components/wizard/ModernStepContainer';
import { NumericInput } from '@/components/ui/NumericInput';

type BootstrapStage = 'idle' | 'creating' | 'saving';
const BLOCKED_DRAFT_SYNC_STATUSES = new Set(['uncertain', 'stale', 'hydrating', 'error']);

const UNCERTAIN_CREATE_MESSAGE =
  'Could not confirm fund creation; it may have completed. Retry to check.';

function bootstrapErrorMessage(error: unknown, uncertainMessage: string, fallback: string) {
  if (classifyWorkflowError(error) === 'uncertain') return uncertainMessage;
  return error instanceof Error ? error.message : fallback;
}

export default function FundBasicsStep() {
  const [, navigate] = useLocation();

  // State
  const fundName = useFundSelector((s) => s.fundName);
  const fundSize = useFundSelector((s) => s.fundSize);
  const isEvergreen = useFundSelector((s) => s.isEvergreen);
  const fundLife = useFundSelector((s) => s.fundLife);
  const investmentPeriod = useFundSelector((s) => s.investmentPeriod);
  const managementFeeRate = useFundSelector((s) => s.managementFeeRate);
  const carriedInterest = useFundSelector((s) => s.carriedInterest);
  const fundedFromFeesPct = useFundSelector((s) => s.fundedFromFeesPct);
  const gpCommitment = useFundSelector((s) => s.gpCommitment);
  const managementFeeExemptsGp = useFundSelector((s) => s.managementFeeExemptsGp);
  const establishmentDate = useFundSelector((s) => s.establishmentDate);
  const modelInputsAsOfDate = useFundSelector((s) => s.modelInputsAsOfDate);
  const vintageYear = useFundSelector((s) => s.vintageYear);
  const draftFundId = useFundSelector((s) => s.draftFundId);
  const draftServerReady = useFundSelector((s) => s.draftServerReady);
  const draftSyncStatus = useFundSelector((s) => s.draftSyncStatus);
  const economicsEnabled = useFlag('enable_gp_economics_engine', { withDependencies: true });

  // Actions
  const updateFundBasics = useFundAction((s) => s.updateFundBasics);
  const updateCapitalStructure = useFundAction((s) => s.updateCapitalStructure);
  const setDraftFundId = useFundAction((s) => s.setDraftFundId);
  const setDraftServerReady = useFundAction((s) => s.setDraftServerReady);
  const { currentFund, setCurrentFund } = useFundContext();
  const [bootstrapStage, setBootstrapStage] = React.useState<BootstrapStage>('idle');
  const [bootstrapError, setBootstrapError] = React.useState<string | null>(null);
  const basicsRef = React.useRef<HTMLDivElement>(null);
  const [showRequiredErrors, setShowRequiredErrors] = React.useState(false);

  // Initialize with sensible defaults (10 year term, 5 year investment period)
  React.useEffect(() => {
    if (fundLife === undefined && investmentPeriod === undefined) {
      updateFundBasics({
        fundLife: 10,
        investmentPeriod: 5,
        managementFeeRate: 2.0,
        carriedInterest: 20,
      });
    }
  }, [fundLife, investmentPeriod, updateFundBasics]);

  const handleInputChange = (field: string, value: string | number | undefined) => {
    const updateData: Record<string, string | number | undefined> = { [field]: value };

    // Update the fund store
    updateFundBasics(updateData);

    // Sync critical fields to FundContext
    if (currentFund) {
      const updatedFund = { ...currentFund };

      switch (field) {
        case 'fundName':
          updatedFund.name = (value as string) || 'Untitled Fund';
          break;
        case 'fundSize':
          updatedFund.size = (value as number) || 0;
          break;
        case 'managementFeeRate':
          updatedFund.managementFee = value ? (value as number) / 100 : 0; // Convert from percentage to decimal
          break;
        case 'carriedInterest':
          updatedFund.carryPercentage = value ? (value as number) / 100 : 0; // Convert from percentage to decimal
          break;
      }

      setCurrentFund(updatedFund);
    }
  };

  const handleEvergreenToggle = (checked: boolean) => {
    const baseUpdate = { isEvergreen: checked };

    // Clear closed-end specific fields when switching to evergreen
    const update = checked
      ? baseUpdate // Evergreen: omit fundLife and investmentPeriod entirely
      : {
          ...baseUpdate,
          ...spreadIfDefined('fundLife', fundLife),
          ...spreadIfDefined('investmentPeriod', investmentPeriod),
        };

    updateFundBasics(update);
  };

  const fundNameMissing = !fundName?.trim();
  const fundSizeMissing = (fundSize ?? 0) <= 0;
  const modelInputsAsOfDateMissing = !modelInputsAsOfDate;
  const requiredBasicsMissing = fundNameMissing || fundSizeMissing || modelInputsAsOfDateMissing;
  const isBootstrapping = bootstrapStage !== 'idle';

  const handleNext = async () => {
    if (isBootstrapping) {
      return;
    }
    const liveSave = fundStore.getState();
    if (BLOCKED_DRAFT_SYNC_STATUSES.has(liveSave.draftSyncStatus)) return;
    if (
      liveSave.pendingCommand?.operation === 'save_draft' &&
      isDraftSaveInFlight(liveSave.sessionId, liveSave.pendingCommand)
    ) {
      return;
    }

    setShowRequiredErrors(true);
    if (requiredBasicsMissing && fundStore.getState().pendingCommand?.operation !== 'create') {
      // Focus after React has committed the inline errors, including on repeat attempts.
      requestAnimationFrame(() => {
        basicsRef.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus();
      });
      return;
    }

    setShowRequiredErrors(false);
    setBootstrapError(null);
    let activeDraftFundId = draftFundId;
    const capturedSession = fundStore.getState().sessionId;
    const stillCurrent = () => fundStore.getState().sessionId === capturedSession;

    if (activeDraftFundId == null) {
      setBootstrapStage('creating');

      let command;
      try {
        const store = fundStore.getState();
        const pending = store.pendingCommand;
        const payload =
          pending?.operation === 'create'
            ? (JSON.parse(pending.bodySignature) as ReturnType<typeof fundStoreToCreateV1>)
            : fundStoreToCreateV1(store);
        command = prepareFundCommand('create', null, payload, null);
      } catch (error) {
        setBootstrapError(
          error instanceof Error ? error.message : 'Could not prepare fund creation'
        );
        setBootstrapStage('idle');
        return;
      }
      try {
        const result = await createFund(command.payload, { idempotencyKey: command.key });
        if (!stillCurrent() || fundStore.getState().pendingCommand?.key !== command.key) return;
        const raw = result.body;
        const fund = normalizeCreateFundResponse(raw);
        setDraftFundId(fund.id);
        fundStore.getState().setDraftETag(result.etag);
        fundStore.getState().resolveCommand();
        if (handleCredentialRenewalMarker(raw)) {
          // Fund committed but this session's credential could not be renewed;
          // the session gate is now active. Keep the identity, stop writes.
          setBootstrapError('Session renewal required. Sign in again to continue editing.');
          setBootstrapStage('idle');
          return;
        }
        const normalizedSize =
          typeof fund['size'] === 'number' ? fund['size'] : Number(fund['size'] ?? 0);
        const now = new Date().toISOString();

        activeDraftFundId = fund.id;
        setDraftServerReady(false);
        setCurrentFund({
          id: fund.id,
          name:
            typeof fund['name'] === 'string' ? fund['name'] : fundName?.trim() || 'Untitled Fund',
          size:
            Number.isFinite(normalizedSize) && normalizedSize > 0
              ? normalizedSize
              : (fundSize ?? 0),
          managementFee: (managementFeeRate ?? 0) / 100,
          carryPercentage: (carriedInterest ?? 0) / 100,
          vintageYear: vintageYear ?? new Date().getFullYear(),
          ...(establishmentDate ? { establishmentDate } : {}),
          deployedCapital: 0,
          status: typeof fund['status'] === 'string' ? fund['status'] : 'draft',
          createdAt: typeof fund['createdAt'] === 'string' ? fund['createdAt'] : now,
          updatedAt: typeof fund['updatedAt'] === 'string' ? fund['updatedAt'] : now,
        });
        if (fundStore.getState().needsServerHydration) {
          setDraftServerReady(true);
          setBootstrapStage('idle');
          return;
        }
      } catch (error) {
        if (!stillCurrent() || fundStore.getState().pendingCommand?.key !== command.key) return;
        if (classifyWorkflowError(error) === 'rejected') {
          fundStore.getState().resolveCommand();
          fundStore.setState({ creationKey: null, needsServerHydration: false });
        }
        setBootstrapError(
          bootstrapErrorMessage(
            error,
            UNCERTAIN_CREATE_MESSAGE,
            'Failed to create fund draft identity'
          )
        );
        setBootstrapStage('idle');
        return;
      }
    }

    if (activeDraftFundId != null && !draftServerReady) {
      setBootstrapStage('saving');
      await saveDraftAndSettle(
        activeDraftFundId,
        { includeEconomicsAssumptions: economicsEnabled },
        (outcome) => {
          switch (outcome.kind) {
            case 'superseded':
              setBootstrapStage('idle');
              return;
            case 'not_dispatched':
              setBootstrapError(outcome.message);
              setBootstrapStage('idle');
              return;
            case 'saved':
              if (outcome.newerEdits) {
                setDraftServerReady(false);
                setBootstrapError(
                  'The previous save is confirmed. Save the newer changes before continuing.'
                );
                setBootstrapStage('idle');
                return;
              }
              setDraftServerReady(true);
              fundStore.getState().setDraftSyncStatus('synced');
              setBootstrapStage('idle');
              navigate('/fund-setup?step=2');
              return;
            case 'uncertain':
              fundStore.getState().setDraftSyncStatus('uncertain');
              setBootstrapStage('idle');
              return;
            case 'stale':
              setDraftServerReady(true);
              fundStore.getState().setDraftSyncStatus('stale');
              setBootstrapStage('idle');
              return;
            case 'rejected':
            case 'retry_same_key':
              setBootstrapError(outcome.message);
              setBootstrapStage('idle');
              return;
            default: {
              const exhaustive: never = outcome;
              return exhaustive;
            }
          }
        }
      );
      return;
    }

    setBootstrapStage('idle');
    navigate('/fund-setup?step=2');
  };

  return (
    <ModernStepContainer
      title="Fund Basics"
      description="Fund identity, capital, and economics structure"
    >
      <div className="space-y-8">
        {/* Fund Structure Section */}
        <div className="space-y-6">
          <div ref={basicsRef} className="grid gap-5 sm:grid-cols-2 sm:gap-6">
            <div className="space-y-2">
              <Label
                htmlFor="fund-name"
                className="block text-sm font-poppins font-medium text-pov-charcoal"
              >
                Fund Name *
              </Label>
              <Input
                id="fund-name"
                value={fundName || ''}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                  handleInputChange('fundName', e.target.value)
                }
                placeholder="Enter your fund name"
                data-testid="fund-name"
                required
                aria-required="true"
                aria-invalid={showRequiredErrors && fundNameMissing}
                aria-describedby={
                  showRequiredErrors && fundNameMissing ? 'fund-name-error' : undefined
                }
                className="h-11 text-base font-poppins border-presson-borderSubtle aria-[invalid=true]:border-presson-negative focus:border-presson-accent focus-visible:ring-presson-accent"
              />
              {showRequiredErrors && fundNameMissing && (
                <p id="fund-name-error" className="text-xs text-presson-negative">
                  Enter a fund name.
                </p>
              )}
            </div>

            <NumericInput
              label="Capital Committed ($M)"
              value={fundSize == null ? undefined : fundSize / 1_000_000}
              onChange={(value: number | undefined) =>
                handleInputChange(
                  'fundSize',
                  value == null ? undefined : Math.round(value * 1_000_000)
                )
              }
              mode="number"
              min={0}
              step={0.1}
              help="Total capital committed by LPs"
              required
              {...(showRequiredErrors && fundSizeMissing
                ? { error: 'Capital committed must be greater than zero' }
                : {})}
            />

            <div className="space-y-2">
              <Label
                htmlFor="establishment-date"
                className="block text-sm font-poppins font-medium text-pov-charcoal"
              >
                Establishment Date
              </Label>
              <Input
                id="establishment-date"
                type="date"
                value={establishmentDate ?? ''}
                onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
                  const value = event.target.value || undefined;
                  handleInputChange('establishmentDate', value);
                  handleInputChange('vintageYear', value ? Number(value.slice(0, 4)) : undefined);
                }}
                data-testid="establishment-date"
                aria-describedby="establishment-date-help"
                className="h-11 min-w-0 font-poppins border-presson-borderSubtle aria-[invalid=true]:border-presson-negative focus:border-presson-accent focus-visible:ring-presson-accent"
              />
              <p id="establishment-date-help" className="text-xs leading-5 text-presson-textMuted">
                Sets the start of the fund’s monthly schedule.
              </p>
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="model-inputs-as-of-date"
                className="block text-sm font-poppins font-medium text-pov-charcoal"
              >
                Model Inputs As-Of Date *
              </Label>
              <Input
                id="model-inputs-as-of-date"
                type="date"
                value={modelInputsAsOfDate ?? ''}
                onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                  handleInputChange('modelInputsAsOfDate', event.target.value || undefined)
                }
                data-testid="model-inputs-as-of-date"
                required
                aria-required="true"
                aria-invalid={showRequiredErrors && modelInputsAsOfDateMissing}
                aria-describedby={
                  showRequiredErrors && modelInputsAsOfDateMissing
                    ? 'model-date-error'
                    : 'model-date-help'
                }
                className="h-11 min-w-0 font-poppins border-presson-borderSubtle aria-[invalid=true]:border-presson-negative focus:border-presson-accent focus-visible:ring-presson-accent"
              />
              {showRequiredErrors && modelInputsAsOfDateMissing && (
                <p id="model-date-error" className="text-xs text-presson-negative">
                  Enter the date your inputs were current.
                </p>
              )}
              <p id="model-date-help" className="text-xs leading-5 text-presson-textMuted">
                Confirm when your inputs and assumptions were current. This date does not affect
                valuations or calculations.
              </p>
            </div>
          </div>
          <div className="flex items-center space-x-3 pt-6 border-t border-beige-200">
            <Switch
              id="evergreen"
              checked={isEvergreen || false}
              onCheckedChange={handleEvergreenToggle}
              data-testid="evergreen-toggle"
            />
            <Label
              htmlFor="evergreen"
              className="cursor-pointer block text-sm font-poppins font-medium text-pov-charcoal"
            >
              Evergreen Fund Structure
            </Label>
          </div>

          {!isEvergreen && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label
                  htmlFor="fund-life"
                  className="block text-sm font-poppins font-medium text-pov-charcoal"
                >
                  Fund Life (years)
                </Label>
                <Input
                  id="fund-life"
                  type="number"
                  min="1"
                  max="20"
                  value={fundLife || ''}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    handleInputChange('fundLife', parseFloat(e.target.value) || undefined)
                  }
                  placeholder="e.g., 10"
                  data-testid="fund-life"
                  className="h-11 font-poppins border-presson-borderSubtle aria-[invalid=true]:border-presson-negative focus:border-presson-accent focus-visible:ring-presson-accent"
                />
              </div>

              <div className="space-y-2">
                <Label
                  htmlFor="investment-period"
                  className="block text-sm font-poppins font-medium text-pov-charcoal"
                >
                  Investment Period (years)
                </Label>
                <Input
                  id="investment-period"
                  type="number"
                  min="1"
                  max="10"
                  value={investmentPeriod || ''}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    handleInputChange('investmentPeriod', parseFloat(e.target.value) || undefined)
                  }
                  placeholder="e.g., 3"
                  data-testid="investment-period"
                  className="h-11 font-poppins border-presson-borderSubtle aria-[invalid=true]:border-presson-negative focus:border-presson-accent focus-visible:ring-presson-accent"
                />
              </div>
            </div>
          )}
        </div>

        {/* Economics Section */}
        <section
          aria-labelledby="economics-title"
          className="space-y-5 border-t border-presson-borderSubtle pt-6"
        >
          <h3 id="economics-title" className="font-inter text-lg font-semibold">
            Economics
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <NumericInput
              label="Management Fee"
              value={managementFeeRate}
              onChange={(value: number | undefined) =>
                handleInputChange('managementFeeRate', value)
              }
              mode="percentage"
              min={0}
              max={5}
              step={0.1}
              help="Annual management fee (typically 2%)"
            />

            <NumericInput
              label="Carried Interest"
              value={carriedInterest}
              onChange={(value: number | undefined) => handleInputChange('carriedInterest', value)}
              mode="percentage"
              min={0}
              max={50}
              step={1}
              help="GP performance fee (typically 20%)"
            />

            <div data-testid="gp-commitment-amount">
              <NumericInput
                label="GP Commitment Amount ($)"
                value={gpCommitment}
                onChange={(value: number | undefined) =>
                  updateCapitalStructure({ gpCommitment: value })
                }
                mode="number"
                min={0}
                step={10000}
                help="Fixed GP capital commitment. It remains investment capital when fee-exempt."
              />
            </div>

            <div className="flex items-start gap-3 rounded-lg border border-beige-200 p-4">
              <Switch
                id="management-fee-exempts-gp"
                checked={managementFeeExemptsGp ?? false}
                onCheckedChange={(checked) =>
                  updateCapitalStructure({ managementFeeExemptsGp: checked })
                }
                data-testid="management-fee-exempts-gp"
              />
              <div className="space-y-1">
                <Label
                  htmlFor="management-fee-exempts-gp"
                  className="cursor-pointer block text-sm font-poppins font-medium text-pov-charcoal"
                >
                  Exclude GP commitment from management fee basis
                </Label>
                <p className="text-sm text-presson-textMuted">
                  Fee-paying commitments exclude fixed GP capital. GP capital still funds
                  investments.
                </p>
              </div>
            </div>

            <NumericInput
              label="Cashless GP Contribution"
              value={fundedFromFeesPct * 100}
              onChange={(value: number | undefined) =>
                updateCapitalStructure({ fundedFromFeesPct: (value ?? 0) / 100 })
              }
              mode="percentage"
              min={0}
              max={100}
              step={1}
              help="Percentage of GP commitment satisfied through non-cash fee offsets"
            />
          </div>
        </section>

        {/* Navigation */}
        <div className="space-y-2 pt-8 border-t border-beige-200 mt-8">
          {showRequiredErrors && requiredBasicsMissing && (
            <p
              id="fund-basics-required-error"
              role="alert"
              className="text-sm font-poppins text-error-dark"
            >
              Complete all required fund basics before continuing.
            </p>
          )}
          {bootstrapError && (
            <p role="alert" className="text-sm font-poppins text-error-dark">
              {bootstrapError}
            </p>
          )}

          <div className="flex justify-end">
            <Button
              data-testid="next-step"
              onClick={() => {
                void handleNext();
              }}
              disabled={isBootstrapping || BLOCKED_DRAFT_SYNC_STATUSES.has(draftSyncStatus)}
              className="flex w-full sm:w-auto items-center gap-2 bg-pov-charcoal hover:bg-charcoal-700 text-pov-white px-8 py-3 h-auto font-poppins font-medium transition-all duration-200"
            >
              {bootstrapStage === 'creating'
                ? 'Creating Draft...'
                : bootstrapStage === 'saving'
                  ? 'Saving draft…'
                  : 'Next Step'}
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
    </ModernStepContainer>
  );
}
