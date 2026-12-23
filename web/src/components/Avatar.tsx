import { useEffect, useState } from 'react';
import styles from './Avatar.module.css';

interface AvatarProps {
  name: string;
  /** From /me: changes with every new photo, null without one. */
  photoVersion: number | null;
  large?: boolean;
}

/** The signed-in person's photo, or their initial. Decorative: the name is always written beside it. */
export function Avatar({ name, photoVersion, large = false }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [photoVersion]);
  return (
    <span className={`${styles.avatar} ${large ? styles.large : ''}`} aria-hidden="true">
      {photoVersion !== null && !failed ? (
        <img src={`/api/v1/me/photo?v=${photoVersion}`} alt="" onError={() => setFailed(true)} />
      ) : (
        (Array.from(name.trim())[0]?.toLocaleUpperCase() ?? '?')
      )}
    </span>
  );
}
