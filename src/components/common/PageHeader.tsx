import React from 'react';
import { LucideIcon } from 'lucide-react';
import { cn } from '../../lib/utils';

interface PageHeaderProps {
  title: string;
  description?: string;
  icon: LucideIcon;
  className?: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({ 
  title, 
  description, 
  icon: Icon, 
  className,
  children,
  action
}) => {
  return (
    <div className={cn("flex flex-col gap-2 mb-3", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 min-h-[34px]">
        <h2
          className="text-lg sm:text-2xl font-black text-slate-50 tracking-tighter uppercase italic pr-3 flex items-center gap-2 min-w-0"
          title={description}
        >
          <Icon className="text-indigo-500 w-5 h-5 sm:w-6 sm:h-6 shrink-0" />
          <span className="truncate pr-2.5 leading-none">{title}</span>
        </h2>
        {action && (
          <div className="shrink-0 flex items-center justify-end gap-1">
            {action}
          </div>
        )}
      </div>
      {children}
    </div>
  );
};

