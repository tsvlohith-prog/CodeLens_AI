import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  badge?: string;
  action?: ReactNode;
  compact?: boolean;
}

export function EmptyState({
  icon,
  title,
  description,
  badge,
  action,
  compact = false,
}: EmptyStateProps) {
  return (
    <div
      className={compact ? 'empty-state empty-state--compact' : 'empty-state'}
    >
      {icon ? <div className="icon-box icon-box--muted">{icon}</div> : null}
      {badge ? <span className="pill pill--cyan">{badge}</span> : null}
      <h3 className="empty-state-title">{title}</h3>
      <p className="empty-state-desc">{description}</p>
      {action ? <div>{action}</div> : null}
    </div>
  );
}
