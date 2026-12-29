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
  /** Pin the banner directly beneath the global header while scrolling. Defaults to true. */
  sticky?: boolean;
}

export const PageHeader: React.FC<PageHeaderProps> = ({ 
  title, 
  description, 
  icon: Icon, 
  className,
  children,
  action,
  sticky = true
}) => {
  return (
    <div
      className={cn(
        "flex flex-col gap-2",
        sticky &&
          "sticky top-[var(--sd-topbar-h,0px)] z-30 -mx-[var(--sd-page-px)] px-[var(--sd-page-px)] -mt-[var(--sd-page-pt)] pt-[var(--sd-page-pt)] pb-2.5 bg-slate-950 border-b border-slate-800/80",
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 min-h-[32px]">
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

