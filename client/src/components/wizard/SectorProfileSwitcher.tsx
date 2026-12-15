import { cn } from '@/lib/utils';

export interface SectorProfile {
  id: string;
  name: string;
  stagesCount: number;
  isDefault?: boolean;
  isTemplate?: boolean;
}

interface SectorProfileSwitcherProps {
  profiles: SectorProfile[];
  activeProfileId: string;
  onSelectProfile: (id: string) => void;
}

export function SectorProfileSwitcher({
  profiles,
  activeProfileId,
  onSelectProfile,
}: SectorProfileSwitcherProps) {
  return (
    <fieldset className="mb-6 min-w-0">
      <legend className="text-sm font-medium text-presson-text">Sector profiles</legend>
      <p className="mt-1 text-xs text-presson-textMuted">
        Profiles share one stage list. Round size, valuation, duration and ESOP edits reset when you
        leave this step.
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
        {profiles.map((profile) => {
          const isActive = activeProfileId === profile.id;
          return (
            <button
              key={profile.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => onSelectProfile(profile.id)}
              className={cn(
                'min-h-11 min-w-0 rounded-presson-md border px-2 py-2 text-sm font-medium [overflow-wrap:anywhere]',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-presson-accent focus-visible:ring-offset-2',
                isActive
                  ? 'border-presson-accent bg-presson-accent text-presson-accentOn'
                  : 'border-presson-borderSubtle text-presson-text hover:bg-presson-surfaceSubtle'
              )}
            >
              {profile.name}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

export default SectorProfileSwitcher;
