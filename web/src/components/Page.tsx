import type { FormEvent, ReactNode } from 'react';
import { Link } from 'react-router';
import { Icon, type IconName } from './Icon';
import styles from './Page.module.css';

/**
 * Shared page layout (docs/03_UI_Spec.md "T146 — one layout for every page"): every page
 * outside Chat is a PageHeader followed by Sections, so spacing, headings and the place of
 * actions are the same everywhere.
 */
/** `wide` uses the 1120px task width instead of the reading width. */
export function Page({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className={styles.page} data-wide={wide || undefined}>
      {children}
    </div>
  );
}

interface PageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { to: string; label: string };
  /** id for the h1, when something else is labelled by it. */
  id?: string;
}

export function PageHeader({ title, description, actions, back, id }: PageHeaderProps) {
  return (
    <header className={styles.header}>
      {back ? <BackLink {...back} /> : null}
      <div className={styles.headerRow}>
        <h1 id={id}>{title}</h1>
        {actions ? <div className={styles.headerActions}>{actions}</div> : null}
      </div>
      {description ? <p className={styles.description}>{description}</p> : null}
    </header>
  );
}

export function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link className={styles.back} to={to}>
      <Icon name="back" size={18} />
      {label}
    </Link>
  );
}

interface SectionProps {
  /** id of the heading; the section is labelled by it. */
  id: string;
  title: ReactNode;
  icon?: IconName;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  /** With a submit handler the section is a form. */
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
}

export function Section({ id, title, icon, description, actions, children, onSubmit }: SectionProps) {
  const body = (
    <>
      <div className={styles.sectionHead}>
        <div className={styles.sectionText}>
          <h2 id={id}>
            {icon ? <Icon name={icon} size={18} /> : null}
            {title}
          </h2>
          {description ? <p className={styles.description}>{description}</p> : null}
        </div>
        {actions ? <div className={styles.actions}>{actions}</div> : null}
      </div>
      {children}
    </>
  );
  return onSubmit ? (
    <form className={styles.section} aria-labelledby={id} noValidate onSubmit={onSubmit}>
      {body}
    </form>
  ) : (
    <section className={styles.section} aria-labelledby={id}>
      {body}
    </section>
  );
}

/** Last line of a section: an optional muted text on the left, the buttons on the right. */
export function SectionFooter({ note, children }: { note?: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.footer}>
      {note ? <p className={styles.description}>{note}</p> : null}
      <div className={styles.actions}>{children}</div>
    </div>
  );
}

/** One quiet line of standing information. Anything that needs an action is an InlineAlert. */
export function Note({ icon = 'info', children }: { icon?: IconName; children: ReactNode }) {
  return (
    <p className={styles.note}>
      <Icon name={icon} size={16} />
      <span>{children}</span>
    </p>
  );
}

/** Usage bar. The text beside it always carries the same numbers, so the bar itself is decorative. */
export function UsageBar({ used, limit }: { used: number; limit: number }) {
  return (
    <progress
      className={`${styles.bar} ${limit > 0 && used >= limit ? styles.barFull : ''}`}
      aria-hidden="true"
      max={Math.max(limit, 1)}
      value={limit > 0 ? Math.min(used, limit) : 0}
    />
  );
}
