import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { useI18n } from '../../lib/i18n';
import type { MessageKey } from '../../locales';
import { extensionOf, FILE_ACCEPT } from './extract';
import type { PlannedAttachment } from './useAttachments';
import styles from './attachments.module.css';

const TYPE_KEY: Record<string, MessageKey> = {
  'application/pdf': 'attach.type.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'attach.type.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'attach.type.xlsx',
  'text/csv': 'attach.type.csv',
  'text/markdown': 'attach.type.md',
  'text/plain': 'attach.type.txt',
};

export function typeLabel(t: (k: MessageKey) => string, mime: string | undefined, name: string): string {
  if (mime && TYPE_KEY[mime]) return t(TYPE_KEY[mime]);
  return extensionOf(name).toUpperCase() || '—';
}

export function useFormatBytes() {
  const { formatNumber } = useI18n();
  return (bytes: number) =>
    bytes < 1024
      ? `${formatNumber(bytes)} B`
      : bytes < 1024 * 1024
        ? `${formatNumber(Math.round(bytes / 1024))} KB`
        : `${formatNumber(Math.round((bytes / (1024 * 1024)) * 10) / 10)} MB`;
}

/** Camera capture is offered on touch devices, where the capture attribute opens the camera. */
function hasCamera(): boolean {
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/**
 * "+" button and its menu (docs/03_UI_Spec.md AttachButton/AttachMenu): Camera
 * (touch devices), Photo (gallery or folders) and File. Each item opens a real
 * file input. When no free model can read images, the photo items stay visible
 * but disabled with the reason. Escape or an outside tap closes the menu and
 * returns focus to the button.
 */
export function AttachButton({
  onFiles,
  disabled,
  imageDisabledReason,
}: {
  onFiles: (files: FileList, as: 'text' | 'image') => void;
  disabled?: boolean;
  /** Why photos cannot be sent now; null when an image-capable free model exists. */
  imageDisabledReason?: string | null;
}) {
  const [camera] = useState(hasCamera);
  const reasonId = useId();
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const firstItemRef = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    firstItemRef.current?.focus();
    const onPointer = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [open]);

  const close = (focusButton: boolean) => {
    setOpen(false);
    if (focusButton) buttonRef.current?.focus();
  };

  return (
    <div
      className={styles.attachWrap}
      ref={wrapRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          close(true);
        }
      }}
    >
      <Button
        ref={buttonRef}
        iconOnly
        className={styles.attachButton}
        aria-label={t('attach.button')}
        aria-expanded={open}
        aria-controls={menuId}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="plus" />
      </Button>
      {open ? (
        <div id={menuId} className={styles.menu} role="group" aria-label={t('attach.button')}>
          {camera ? (
            <button
              type="button"
              className={styles.menuItem}
              disabled={Boolean(imageDisabledReason)}
              aria-describedby={imageDisabledReason ? reasonId : undefined}
              onClick={() => {
                close(false);
                cameraRef.current?.click();
              }}
            >
              <Icon name="camera" /> {t('attach.menuCamera')}
            </button>
          ) : null}
          <button
            type="button"
            className={styles.menuItem}
            disabled={Boolean(imageDisabledReason)}
            aria-describedby={imageDisabledReason ? reasonId : undefined}
            onClick={() => {
              close(false);
              galleryRef.current?.click();
            }}
          >
            <Icon name="image" /> {t('attach.menuGallery')}
          </button>
          {imageDisabledReason ? (
            <p id={reasonId} className={styles.menuReason}>
              {imageDisabledReason}
            </p>
          ) : null}
          <button
            ref={firstItemRef}
            type="button"
            className={styles.menuItem}
            onClick={() => {
              close(false);
              fileRef.current?.click();
            }}
          >
            <Icon name="file" /> {t('attach.menuFile')}
          </button>
        </div>
      ) : null}
      <input
        ref={fileRef}
        type="file"
        multiple
        accept={FILE_ACCEPT}
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) onFiles(e.target.files, 'text');
          e.target.value = '';
          buttonRef.current?.focus();
        }}
      />
      {[
        { ref: galleryRef, capture: false },
        { ref: cameraRef, capture: true },
      ].map(({ ref, capture }) => (
        <input
          key={capture ? 'camera' : 'gallery'}
          ref={ref}
          type="file"
          accept="image/*"
          {...(capture ? { capture: 'environment' as const } : {})}
          className="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          data-testid={capture ? 'camera-input' : 'gallery-input'}
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) onFiles(e.target.files, 'image');
            e.target.value = '';
            buttonRef.current?.focus();
          }}
        />
      ))}
    </div>
  );
}

/** Labelled list of AttachmentChips with extracting / ready / warning / error states. */
export function AttachmentList({
  planned,
  onRemove,
  describedById,
}: {
  planned: PlannedAttachment[];
  onRemove: (id: string) => void;
  describedById?: string;
}) {
  const { t, formatNumber } = useI18n();
  const formatBytes = useFormatBytes();
  if (planned.length === 0) return null;
  return (
    <div className={styles.listWrap}>
      <ul className={styles.list} aria-label={t('attach.listLabel')}>
        {planned.map(({ draft, sendChars, cut, noRoom }) => {
          const kind = draft.kind === 'image' ? t('attach.type.image') : typeLabel(t, draft.mime, draft.name);
          const state =
            draft.status === 'error' || noRoom
              ? 'error'
              : draft.status === 'ready' && cut
                ? 'warning'
                : draft.status;
          let detail: string;
          const isImage = draft.kind === 'image';
          if (draft.status === 'extracting')
            detail = isImage ? t('attach.imageProcessing') : t('attach.extracting');
          else if (draft.status === 'error')
            detail =
              isImage && draft.error !== 'imageLimit'
                ? t(
                    `attach.imageError.${(draft.error as 'unsupported' | 'tooLarge' | 'corrupt') ?? 'corrupt'}`,
                  )
                : t(`attach.error.${draft.error ?? 'corrupt'}`);
          else if (isImage) detail = t('attach.imageReady');
          else if (noRoom) detail = t('attach.noRoom');
          else if (cut) detail = t('attach.cut', { chars: formatNumber(sendChars) });
          else detail = t('attach.chars', { chars: formatNumber(sendChars) });
          return (
            <li key={draft.id} className={`${styles.chip} ${styles[state] ?? ''}`} title={draft.name}>
              {draft.kind === 'image' && draft.thumbUrl ? (
                <img className={styles.thumb} src={draft.thumbUrl} alt="" width={48} height={48} />
              ) : (
                <Icon
                  name={
                    state === 'error' || state === 'warning'
                      ? 'warning'
                      : draft.kind === 'image'
                        ? 'image'
                        : 'file'
                  }
                  size={18}
                />
              )}
              <span className={styles.chipText}>
                <span className={styles.chipName}>{draft.name}</span>
                <span className={styles.chipMeta}>
                  {kind} · {formatBytes(draft.bytes)} · <span aria-live="polite">{detail}</span>
                </span>
              </span>
              <Button
                iconOnly
                className={styles.removeButton}
                aria-label={t('attach.remove', { name: draft.name })}
                onClick={() => onRemove(draft.id)}
              >
                <Icon name="close" size={18} />
              </Button>
            </li>
          );
        })}
      </ul>
      <p className={styles.notice} id={describedById}>
        {planned.some((p) => p.draft.kind === 'image') ? `${t('attach.imageNotice')} ` : ''}
        {planned.some((p) => p.draft.kind === 'text') ? t('attach.notice') : ''}
      </p>
    </div>
  );
}
