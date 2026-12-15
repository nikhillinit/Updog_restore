import React from 'react';
import { cn } from '@/lib/utils';

interface ModernStepContainerProps {
  title: string;
  description: string;
  children: React.ReactNode;
  className?: string;
}

export function ModernStepContainer({
  title,
  description,
  children,
  className,
}: ModernStepContainerProps) {
  return (
    <div className={cn('min-h-screen bg-pov-gray', className)}>
      <div className="max-w-4xl mx-auto px-4 py-6 sm:px-6 sm:py-8">
        {/* Step Header */}
        <div className="mb-5">
          <h2 className="text-2xl sm:text-3xl font-inter font-bold tracking-tight text-presson-text mb-1">
            {title}
          </h2>
          <p className="font-poppins text-presson-textMuted text-sm sm:text-base leading-relaxed">
            {description}
          </p>
        </div>

        {/* Step Content */}
        <div className="bg-presson-surface rounded-presson-lg shadow-presson-sm border border-presson-borderSubtle p-4 sm:p-8">
          {children}
        </div>
      </div>
    </div>
  );
}
