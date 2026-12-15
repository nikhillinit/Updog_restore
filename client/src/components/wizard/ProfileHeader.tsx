/**
 * ProfileHeader - Header for sector profile with actions
 *
 * Features:
 * - Profile name
 * - Stage count and last edited timestamp
 * - Action buttons (Rename, Duplicate, Delete, Add Stage)
 * - Responsive layout
 */

import React from 'react';
import { Copy, Trash2, Edit2, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface ProfileHeaderProps {
  profileName: string;
  isDefault?: boolean;
  stageCount: number;
  lastEdited?: string;
  onRename?: () => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
  onAddStage?: () => void;
  className?: string;
}

export function ProfileHeader({
  profileName,
  isDefault,
  stageCount,
  lastEdited,
  onRename,
  onDuplicate,
  onDelete,
  onAddStage,
  className,
}: ProfileHeaderProps) {
  return (
    <div className={cn('mb-4 flex flex-wrap items-center justify-between gap-3', className)}>
      <div>
        <h2 className="mb-1 text-xl font-bold text-presson-text font-inter">{profileName}</h2>
        <p className="text-sm text-presson-textMuted font-poppins">
          {stageCount} investment stage{stageCount !== 1 ? 's' : ''} defined
          {lastEdited ? ` - Last edited ${lastEdited}` : ''}
        </p>
      </div>

      <div className="flex items-center gap-2">
        {!isDefault && onRename && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onRename}
            className="text-charcoal-600 hover:text-pov-charcoal"
          >
            <Edit2 className="w-4 h-4 mr-2" />
            Rename
          </Button>
        )}
        {onDuplicate && (
          <Button variant="outline" size="sm" onClick={onDuplicate} className="border-beige-200">
            <Copy className="w-4 h-4 mr-2" />
            Duplicate
          </Button>
        )}
        {!isDefault && onDelete && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onDelete}
            className="text-pov-charcoal hover:text-pov-charcoal hover:bg-pov-gray"
          >
            <Trash2 className="w-4 h-4 mr-2" />
            Delete
          </Button>
        )}
        {onAddStage && (
          <Button type="button" onClick={onAddStage} className="min-h-11">
            <Plus className="w-4 h-4" />
            Add Stage
          </Button>
        )}
      </div>
    </div>
  );
}

export default ProfileHeader;
