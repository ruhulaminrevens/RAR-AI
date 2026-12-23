import styles from './Mascot.module.css';

/**
 * The RAR-AI robot: the same original drawing as the assistant in the owner's other apps.
 * Decorative only. An illustration keeps its own fixed colours in light and dark.
 */
export function Mascot({ className }: { className?: string | undefined }) {
  return (
    <svg viewBox="0 0 100 110" className={className} aria-hidden="true" data-mascot="">
      <defs>
        <linearGradient id="mascot-body" x1="0" y1="0" x2=".6" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#c3cbe6" />
        </linearGradient>
        <linearGradient id="mascot-visor" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#1a2fa8" />
          <stop offset="1" stopColor="#3f6bff" />
        </linearGradient>
      </defs>
      <path d="M17 27 21 7q4-2 5 1l1 21zM83 27 79 7q-4-2-5 1l-1 21z" fill="#15a3af" />
      <rect x="5" y="27" width="18" height="24" rx="9" fill="#b4bddb" />
      <rect x="77" y="27" width="18" height="24" rx="9" fill="#b4bddb" />
      <path d="M27 70Q10 72 10 88q0 8 7 6 9-4 14-14z" fill="url(#mascot-body)" />
      <path d="M27 64h46q3 24-9 36-14 10-28 0-12-12-9-36z" fill="url(#mascot-body)" />
      <path d="M38 78h24q2 13-12 17-14-4-12-17z" fill="#15a3af" />
      <rect x="41" y="4" width="18" height="12" rx="5" fill="#e6eaf7" />
      <rect x="13" y="9" width="74" height="60" rx="29" fill="url(#mascot-body)" />
      <rect
        x="21"
        y="19"
        width="58"
        height="40"
        rx="19"
        fill="url(#mascot-visor)"
        stroke="#5ce1f0"
        strokeWidth="2"
      />
      <path d="M52 22h9q13 1 15 13-14 1-24-13z" fill="#fff" opacity=".16" />
      <path
        d="M32 39q5-7 10 0M58 39q5-7 10 0"
        fill="none"
        stroke="#e9fdff"
        strokeWidth="4.5"
        strokeLinecap="round"
      />
      <path
        className={styles.arm}
        d="M71 84q18 0 25-15 2-9-6-9-11 2-20 13z"
        fill="url(#mascot-body)"
        stroke="#aeb8da"
        strokeWidth=".8"
      />
    </svg>
  );
}
