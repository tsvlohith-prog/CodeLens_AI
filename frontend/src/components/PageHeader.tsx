import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  subtitle: string;
  badge?: string;
  actions?: ReactNode;
}

export function PageHeader({
  title,
  subtitle,
  badge,
  actions,
}: PageHeaderProps) {
  return (
    <div className="page-header">
      <div className="page-header-text">
        <div className="page-title-row">
          <h1 className="page-title">{title}</h1>
          {badge ? <span className="pill pill--blue">{badge}</span> : null}
        </div>
        <p className="page-subtitle">{subtitle}</p>
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </div>
  );
}
