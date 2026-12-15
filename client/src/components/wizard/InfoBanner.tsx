/**
 * InfoBanner - Dismissible info banner with expandable details
 *
 * Features:
 * - Collapsible content for additional context
 * - Dismissible with X button
 * - Smooth expand/collapse animations
 * - Uses Updog brand colors
 */

import React, { useState } from 'react';
import { Info, ChevronDown, ChevronUp, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

interface InfoBannerProps {
  title: string;
  description?: string;
  defaultExpanded?: boolean;
  dismissible?: boolean;
  className?: string;
}

export function InfoBanner({
  title,
  description,
  defaultExpanded = false,
  dismissible = true,
  className,
}: InfoBannerProps) {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const reducedMotion = useReducedMotion();
  const [isVisible, setIsVisible] = useState(true);

  if (!isVisible) return null;

  return (
    <div
      className={cn(
        'bg-presson-info/10 border border-presson-info/30 rounded-lg p-3 mb-6',
        className
      )}
    >
      <div className="flex items-start justify-between">
        <div className="flex items-start gap-3 flex-1">
          <Info className="w-5 h-5 text-presson-info mt-0.5 flex-shrink-0" />
          <div className="flex-1">
            <h3 className="text-sm font-medium text-presson-info font-poppins">
              {description ? (
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  className="flex w-full items-center justify-between gap-2 text-left rounded focus-visible:ring-2 focus-visible:ring-presson-accent"
                  onClick={() => setIsExpanded(!isExpanded)}
                >
                  {title}
                  {isExpanded ? (
                    <ChevronUp aria-hidden="true" className="size-4 shrink-0 text-presson-info" />
                  ) : (
                    <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-presson-info" />
                  )}
                </button>
              ) : (
                title
              )}
            </h3>

            <AnimatePresence>
              {isExpanded && description && (
                <motion.div
                  initial={reducedMotion ? false : { height: 0, opacity: 0 }}
                  transition={{ duration: reducedMotion ? 0 : 0.2 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden"
                >
                  <p className="text-sm text-presson-info mt-2 leading-relaxed">{description}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
        {dismissible && (
          <button
            onClick={() => setIsVisible(false)}
            type="button"
            className="ml-2 grid size-6 shrink-0 place-items-center text-presson-textMuted hover:text-presson-text"
            aria-label="Dismiss"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
}

export default InfoBanner;
