import type { ExportLabels, ExportSnapshot } from './exportChat';
import styles from './chat.module.css';

/**
 * Print-only view of one whole chat (T19b). Rendered with the app's own
 * stylesheet (no inline styles, so the production CSP is unchanged); while
 * the body carries `rar-print-chat`, printing shows only this view.
 */
export function PrintableChat({
  snapshot,
  labels,
  now,
}: {
  snapshot: ExportSnapshot;
  labels: ExportLabels;
  now: Date;
}) {
  const note =
    snapshot.partial === 'size'
      ? labels.partialSize
      : snapshot.partial === 'pages'
        ? labels.partialPages
        : null;
  return (
    <div className={styles.printRoot} aria-hidden="true">
      <h1>{snapshot.title}</h1>
      <p className={styles.printMeta}>
        {labels.exportedAt}: {labels.formatTime(now.getTime())}
      </p>
      {note ? <p className={styles.printMeta}>{note}</p> : null}
      {snapshot.turns.map((turn) => {
        const model = turn.actual_model ?? turn.requested_model;
        const meta =
          turn.status === 'completed'
            ? `${model} · ${turn.billing ? labels.paid : labels.free}`
            : turn.status === 'accepted' || turn.status === 'dispatching'
              ? `${model} · ${labels.inProgress}`
              : `${model} · ${labels.notCompleted}: ${labels.errorText(turn.error_code)}`;
        return (
          <section key={turn.id} className={styles.printTurn}>
            <h2>
              {labels.you} · {labels.formatTime(turn.created_at)}
            </h2>
            <div className={styles.printText}>{turn.input_text}</div>
            {turn.attachments?.length ? (
              <p className={styles.printMeta}>
                {labels.attachments}: {turn.attachments.map((a) => a.name).join(', ')}
              </p>
            ) : null}
            <h2>
              {labels.assistant} · {meta}
            </h2>
            <div className={styles.printText}>{turn.output_text}</div>
          </section>
        );
      })}
    </div>
  );
}
