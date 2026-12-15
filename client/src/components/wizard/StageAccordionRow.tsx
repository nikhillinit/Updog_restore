/**
 * StageAccordionRow - Expandable accordion row for investment stage editing
 *
 * Features:
 * - Collapsed view shows core metrics (round size, valuation, grad rate, duration)
 * - Expanded view reveals advanced fields (ESOP, exit rate, failure rate)
 * - Framer Motion animations for smooth expand/collapse
 * - Pre/Post valuation toggle
 * - Field-level validation with inline errors
 * - Keyboard accessible
 */

import { useState, useCallback, useId } from 'react';
import { ChevronDown, ChevronUp, HelpCircle, RotateCcw, Plus } from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export interface StageData {
  id: string;
  name: string;
  roundSize: number;
  valuation: number;
  valuationType: 'Pre' | 'Post';
  esop: number;
  gradRate: number;
  monthsToNext: number;
  exitRate: number;
}

interface StageAccordionRowProps {
  stage: StageData;
  onChange: (id: string, field: keyof StageData, value: StageData[keyof StageData]) => void;
  onReset?: (id: string) => void;
  hasError?: boolean;
  defaultExpanded?: boolean;
}

export function StageAccordionRow({
  stage,
  onChange,
  onReset,
  hasError = false,
  defaultExpanded = false,
}: StageAccordionRowProps) {
  const detailsId = useId();
  const reduceMotion = useReducedMotion();
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const [errors, setErrors] = useState<Partial<Record<keyof StageData, string>>>({});
  const [touched, setTouched] = useState<Partial<Record<keyof StageData, boolean>>>({});

  const validateField = useCallback((field: keyof StageData, value: number): string | null => {
    if (field === 'gradRate' || field === 'exitRate' || field === 'esop') {
      if (value < 0 || value > 100) {
        const fieldName =
          field === 'gradRate' ? 'Graduation rate' : field === 'exitRate' ? 'Exit rate' : 'ESOP';
        return `${fieldName} must be between 0-100%`;
      }
    }
    if (field === 'roundSize' && value <= 0) {
      return 'Round size must be greater than 0';
    }
    if (field === 'valuation' && value <= 0) {
      return 'Valuation must be greater than 0';
    }
    if (field === 'monthsToNext' && value <= 0) {
      return 'Duration must be greater than 0';
    }
    return null;
  }, []);

  const handleNumberChange = useCallback(
    (field: keyof StageData, value: string) => {
      const numValue = parseFloat(value);
      setTouched((prev) => ({ ...prev, [field]: true }));

      if (value === '' || isNaN(numValue)) {
        setErrors((prev) => ({ ...prev, [field]: 'Required field' }));
        return;
      }

      const error = validateField(field, numValue);
      setErrors((prev) => ({ ...prev, [field]: error || undefined }));

      if (!error) {
        onChange(stage.id, field, numValue);
      }
    },
    [onChange, stage.id, validateField]
  );

  const handleBlur = useCallback((field: keyof StageData) => {
    setTouched((prev) => ({ ...prev, [field]: true }));
  }, []);

  const hasFieldError = (field: keyof StageData) => touched[field] && errors[field];
  const advancedFieldsCount = 3; // ESOP, Exit Rate, Failure Rate

  const failureRate = Math.max(0, 100 - stage.gradRate - stage.exitRate);

  return (
    <div
      role="group"
      aria-label={`${stage.name} investment round`}
      className={cn(
        'min-w-0 [container-type:inline-size] border rounded-lg bg-pov-white motion-safe:transition-shadow duration-200',
        isExpanded
          ? 'ring-2 ring-pov-charcoal border-pov-charcoal shadow-lg'
          : 'border-beige-200 hover:border-pov-charcoal/50 hover:shadow-md',
        hasError && 'ring-2 ring-error border-error',
        'focus-within:ring-2 focus-within:ring-pov-charcoal focus-within:border-pov-charcoal'
      )}
    >
      <div className="grid grid-cols-2 items-end gap-3 p-3 [&_input]:min-w-0 [&_input]:[appearance:textfield] [&_input::-webkit-inner-spin-button]:appearance-none [@container(min-width:44rem)]:grid-cols-[1.6fr_1fr_1fr_1fr_1fr_1fr]">
        <button
          type="button"
          className="group col-span-full flex items-center gap-2 self-center rounded-md min-h-11 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-presson-accent focus-visible:ring-offset-2 [@container(min-width:44rem)]:col-span-1"
          onClick={() => setIsExpanded((open) => !open)}
          aria-expanded={isExpanded}
          aria-controls={isExpanded ? detailsId : undefined}
          aria-label={`${stage.name} investment stage assumptions`}
        >
          <span
            className={cn(
              'p-2 rounded-lg motion-safe:transition-colors',
              isExpanded
                ? 'bg-pov-charcoal text-pov-white shadow-sm'
                : 'bg-pov-gray text-charcoal-500 group-hover:bg-pov-gray'
            )}
          >
            {isExpanded ? (
              <ChevronUp aria-hidden="true" className="w-5 h-5" />
            ) : (
              <ChevronDown aria-hidden="true" className="w-5 h-5" />
            )}
          </span>
          <span className="min-w-0 break-words">
            <span className="font-semibold text-base text-pov-charcoal block font-poppins">
              {stage.name}
            </span>
            {!isExpanded && (
              <span className="text-xs text-presson-textMuted flex items-center gap-1 mt-0.5">
                <Plus aria-hidden="true" className="w-3 h-3" />
                {advancedFieldsCount} more fields
              </span>
            )}
          </span>
        </button>

        {/* Round Size */}
        <div className="min-w-0">
          <label className="text-[11px] text-charcoal-500 uppercase tracking-wider font-semibold mb-2 block">
            Round size
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-charcoal-500 font-medium text-sm">
              $
            </span>
            <Input
              type="number"
              step="0.1"
              value={stage.roundSize}
              onChange={(e) => handleNumberChange('roundSize', e.target.value)}
              onBlur={() => handleBlur('roundSize')}
              aria-label={`${stage.name} round size`}
              className={cn(
                'h-11 pl-5 pr-6 font-poppins',
                hasFieldError('roundSize') && 'border-error/50 focus:border-error'
              )}
            />
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-presson-textMuted text-xs font-medium">
              M
            </span>
          </div>
        </div>

        {/* Valuation */}
        <div className="min-w-0">
          <label className="text-[11px] text-charcoal-500 uppercase tracking-wider font-semibold mb-2 block">
            Valuation
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-charcoal-500 font-medium text-sm">
              $
            </span>
            <Input
              type="number"
              step="0.1"
              value={stage.valuation}
              onChange={(e) => handleNumberChange('valuation', e.target.value)}
              onBlur={() => handleBlur('valuation')}
              aria-label={`${stage.name} valuation`}
              className={cn(
                'h-11 pl-5 pr-6 font-poppins',
                hasFieldError('valuation') && 'border-error/50 focus:border-error'
              )}
            />
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-presson-textMuted text-xs font-medium">
              M
            </span>
          </div>
        </div>

        {/* Valuation basis follows its input in the keyboard order. */}
        <div className="col-span-full [@container(min-width:44rem)]:col-span-1">
          <div className="text-[11px] text-charcoal-500 uppercase tracking-wider font-semibold mb-2">
            <span className="[@container(min-width:44rem)]:hidden">Valuation </span>basis
          </div>
          <div
            className="grid grid-cols-2 gap-1 rounded-lg border border-presson-borderSubtle bg-presson-surfaceSubtle p-1"
            role="group"
            aria-label={`${stage.name} valuation basis`}
          >
            {(['Pre', 'Post'] as const).map((basis) => (
              <button
                key={basis}
                type="button"
                className={cn(
                  'min-h-[34px] rounded-md text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-presson-accent',
                  stage.valuationType === basis
                    ? 'bg-presson-surface text-presson-text shadow-sm'
                    : 'text-presson-textMuted hover:text-presson-text'
                )}
                onClick={() => onChange(stage.id, 'valuationType', basis)}
                aria-pressed={stage.valuationType === basis}
              >
                {basis}
              </button>
            ))}
          </div>
        </div>
        {/* Graduation Rate */}
        <div className="min-w-0">
          <label className="text-[11px] text-charcoal-500 uppercase tracking-wider font-semibold mb-2 flex items-center gap-1.5">
            Grad rate
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger
                  type="button"
                  aria-label={`About ${stage.name} graduation rate`}
                  className="rounded-sm focus-visible:ring-2 focus-visible:ring-presson-accent"
                >
                  <HelpCircle
                    aria-hidden="true"
                    className="w-3.5 h-3.5 text-presson-textMuted hover:text-charcoal-600 cursor-help"
                  />
                </TooltipTrigger>
                <TooltipContent className="max-w-[min(16rem,calc(100vw-2rem))]">
                  <p>Percentage of companies that successfully raise the next round</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </label>
          <div className="relative">
            <Input
              type="number"
              step="1"
              value={stage.gradRate}
              onChange={(e) => handleNumberChange('gradRate', e.target.value)}
              onBlur={() => handleBlur('gradRate')}
              aria-label={`${stage.name} graduation rate`}
              className={cn(
                'h-11 pr-8 font-poppins',
                hasFieldError('gradRate') && 'border-error/50 focus:border-error'
              )}
            />
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-presson-textMuted text-xs font-medium">
              %
            </span>
          </div>
        </div>

        {/* Duration */}
        <div className="min-w-0">
          <label className="text-[11px] text-charcoal-500 uppercase tracking-wider font-semibold mb-2 block">
            Duration
          </label>
          <div className="relative">
            <Input
              type="number"
              step="1"
              value={stage.monthsToNext}
              onChange={(e) => handleNumberChange('monthsToNext', e.target.value)}
              onBlur={() => handleBlur('monthsToNext')}
              aria-label={`${stage.name} duration in months`}
              className={cn(
                'h-11 pr-10 font-poppins',
                hasFieldError('monthsToNext') && 'border-error/50 focus:border-error'
              )}
            />
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-presson-textMuted text-xs font-medium">
              mo
            </span>
          </div>
        </div>
      </div>

      {/* Expanded Details */}
      <AnimatePresence>
        {isExpanded && (
          <motion.div
            id={detailsId}
            initial={reduceMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.2, ease: 'easeInOut' }}
            className="overflow-hidden border-t border-beige-200 bg-pov-gray/50"
          >
            <div className="grid items-end gap-3 p-3 [@container(min-width:40rem)]:grid-cols-[1fr_3fr]">
              <div className="min-w-0">
                <h4 className="text-sm font-semibold text-pov-charcoal mb-1 font-poppins">
                  Advanced assumptions
                </h4>
                <p className="text-xs text-presson-textMuted">
                  Fine-tune exit and equity parameters
                </p>
                {onReset && (
                  <button
                    type="button"
                    onClick={() => onReset(stage.id)}
                    className="text-xs text-charcoal-500 hover:text-pov-charcoal flex items-center gap-1.5 motion-safe:transition-colors focus:outline-none focus:ring-2 focus:ring-pov-charcoal focus:ring-offset-2 rounded px-2 py-1 -ml-2"
                  >
                    <RotateCcw aria-hidden="true" className="w-3.5 h-3.5" />
                    Reset to defaults
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 items-end gap-3 [@container(min-width:25rem)]:grid-cols-3">
                {/* ESOP Pool */}
                <div>
                  <label className="text-xs font-medium text-charcoal-600 mb-2 flex items-center gap-1.5">
                    ESOP pool
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger
                          type="button"
                          aria-label={`About ${stage.name} ESOP pool`}
                          className="rounded-sm focus-visible:ring-2 focus-visible:ring-presson-accent"
                        >
                          <HelpCircle
                            aria-hidden="true"
                            className="w-3.5 h-3.5 text-presson-textMuted hover:text-charcoal-600 cursor-help"
                          />
                        </TooltipTrigger>
                        <TooltipContent className="max-w-[min(16rem,calc(100vw-2rem))]">
                          <p>Employee Stock Option Pool created at this round</p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  </label>
                  <div className="relative">
                    <Input
                      type="number"
                      step="0.1"
                      value={stage.esop}
                      onChange={(e) => handleNumberChange('esop', e.target.value)}
                      onBlur={() => handleBlur('esop')}
                      aria-label={`${stage.name} ESOP pool`}
                      className={cn(
                        'h-11 pr-8 font-poppins',
                        hasFieldError('esop') && 'border-error/50 focus:border-error'
                      )}
                    />
                    <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-presson-textMuted text-xs font-medium">
                      %
                    </span>
                  </div>
                </div>

                {/* Exit Rate */}
                <div>
                  <label className="text-xs font-medium text-charcoal-600 mb-2 flex items-center gap-1.5">
                    Exit rate
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger
                          type="button"
                          aria-label={`About ${stage.name} exit rate`}
                          className="rounded-sm focus-visible:ring-2 focus-visible:ring-presson-accent"
                        >
                          <HelpCircle
                            aria-hidden="true"
                            className="w-3.5 h-3.5 text-presson-textMuted hover:text-charcoal-600 cursor-help"
                          />
                        </TooltipTrigger>
                        <TooltipContent className="max-w-[min(16rem,calc(100vw-2rem))]">
                          <p>Percentage of companies that exit at this stage</p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  </label>
                  <div className="relative">
                    <Input
                      type="number"
                      step="1"
                      value={stage.exitRate}
                      onChange={(e) => handleNumberChange('exitRate', e.target.value)}
                      onBlur={() => handleBlur('exitRate')}
                      aria-label={`${stage.name} exit rate`}
                      className={cn(
                        'h-11 pr-8 font-poppins',
                        hasFieldError('exitRate') && 'border-error/50 focus:border-error'
                      )}
                    />
                    <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-presson-textMuted text-xs font-medium">
                      %
                    </span>
                  </div>
                </div>

                {/* Failure Rate (Computed) */}
                <div className="col-span-full [@container(min-width:25rem)]:col-span-1">
                  <label className="text-xs font-medium text-charcoal-600 mb-2 flex items-center gap-1.5">
                    Failure rate
                    <TooltipProvider>
                      <Tooltip>
                        <TooltipTrigger
                          type="button"
                          aria-label={`About ${stage.name} failure rate`}
                          className="rounded-sm focus-visible:ring-2 focus-visible:ring-presson-accent"
                        >
                          <HelpCircle
                            aria-hidden="true"
                            className="w-3.5 h-3.5 text-presson-textMuted hover:text-charcoal-600 cursor-help"
                          />
                        </TooltipTrigger>
                        <TooltipContent className="max-w-[min(16rem,calc(100vw-2rem))]">
                          <p>Implied failure rate (100% - graduation - exit)</p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  </label>
                  <div className="h-11 flex items-center px-3 text-sm font-semibold text-charcoal-700 bg-pov-gray rounded-md border border-beige-200 font-poppins">
                    {failureRate.toFixed(1)}%
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default StageAccordionRow;
