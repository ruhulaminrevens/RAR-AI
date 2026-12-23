import { useRef, useState } from 'react';
import type { MeDto } from '../../../../shared/contracts/settings';
import { LIMITS } from '../../../../shared/limits';
import { useSession } from '../../app/session';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { TextInput } from '../../components/Field';
import { Icon } from '../../components/Icon';
import { InlineAlert } from '../../components/InlineAlert';
import { Section } from '../../components/Page';
import { ApiFailure, apiSend } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey } from '../../locales';
import { squarePhoto } from './photo';
import styles from './settings.module.css';
import { useSettingsText } from './text';

/** T149: the signed-in person's own photo and name, and Log out. */
export function ProfileSection({ onSaved }: { onSaved: (message: string) => void }) {
  const { t } = useI18n();
  const text = useSettingsText();
  const { state, setProfile, reportFailure, logout } = useSession();
  const ready = state.kind === 'ready' ? state : null;
  const [name, setName] = useState(ready?.displayName ?? '');
  const [busy, setBusy] = useState<'name' | 'photo' | 'remove' | null>(null);
  const [problem, setProblem] = useState<{ heading: string; requestId?: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  if (!ready) return null;

  const role = t(ready.role === 'owner' ? 'account.role.owner' : 'account.role.member');
  const shownName = ready.displayName || (ready.role === 'owner' ? role : t('members.unnamed'));
  const nextName = name.trim();
  const nameChanged = nextName !== '' && nextName !== ready.displayName;

  const send = async (what: 'name' | 'photo' | 'remove', request: () => Promise<MeDto>) => {
    setBusy(what);
    setProblem(null);
    try {
      const me = await request();
      setProfile(me);
      if (what === 'name') setName(me.display_name);
      onSaved(text.saved);
    } catch (err) {
      reportFailure(err);
      const failure = err instanceof ApiFailure ? err : null;
      setProblem({
        heading: t(errorKey(failure?.code)),
        ...(failure?.requestId ? { requestId: failure.requestId } : {}),
      });
    } finally {
      setBusy(null);
    }
  };

  const choosePhoto = async (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return; // picker cancelled: nothing changes
    setBusy('photo');
    const photo = await squarePhoto(file);
    if (!photo.ok) {
      setBusy(null);
      setProblem({ heading: photo.error === 'tooLarge' ? text.photoTooLarge : text.photoUnsupported });
      return;
    }
    await send('photo', () => apiSend<MeDto>('/api/v1/me/photo', 'PUT', { data_url: photo.dataUrl }));
  };

  return (
    <Section
      id="account-heading"
      icon="people"
      title={text.profile}
      actions={
        <Button variant="danger" onClick={logout}>
          <Icon name="logout" size={18} />
          {t('nav.logout')}
        </Button>
      }
    >
      <div className={styles.person}>
        <Avatar name={shownName} photoVersion={ready.photoVersion} large />
        <div className={styles.grow}>
          <p className={styles.strong}>
            {shownName}
            {shownName === role ? null : <span className={styles.role}> · {role}</span>}
          </p>
          <p className={styles.muted}>{text.photoHint}</p>
        </div>
        <div className={styles.buttons}>
          <Button
            disabled={busy !== null}
            loading={busy === 'photo'}
            onClick={() => fileRef.current?.click()}
          >
            {busy === 'photo' ? text.uploading : text.upload}
          </Button>
          {ready.photoVersion !== null ? (
            <Button
              aria-label={text.removeLabel}
              disabled={busy !== null}
              onClick={() => void send('remove', () => apiSend<MeDto>('/api/v1/me/photo', 'DELETE', {}))}
            >
              {text.remove}
            </Button>
          ) : null}
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => void choosePhoto(e.target.files?.[0])}
          />
        </div>
      </div>
      <form
        className={styles.nameForm}
        onSubmit={(e) => {
          e.preventDefault();
          if (nameChanged && busy === null)
            void send('name', () => apiSend<MeDto>('/api/v1/me', 'PATCH', { display_name: nextName }));
        }}
      >
        <TextInput
          label={text.name}
          value={name}
          maxLength={LIMITS.memberNameMaxChars}
          autoComplete="name"
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          type="submit"
          variant="primary"
          disabled={!nameChanged || busy !== null}
          loading={busy === 'name'}
        >
          {t('action.save')}
        </Button>
      </form>
      {problem ? (
        <InlineAlert
          tone="danger"
          heading={problem.heading}
          {...(problem.requestId ? { requestId: problem.requestId } : {})}
          onDismiss={() => setProblem(null)}
        />
      ) : null}
      <p className={styles.muted}>{t('settings.logoutNote')}</p>
    </Section>
  );
}
