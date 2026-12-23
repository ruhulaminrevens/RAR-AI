/**
 * Voice dictation (docs/04_TRD.md ADR09 Voice, R28). Browser speech
 * recognition only: RAR-AI never records, uploads or stores audio and no AI
 * quota is used. The browser vendor's speech service may process the audio,
 * which the first-use notice explains.
 */

/** The parts of the (not yet Baseline) SpeechRecognition interface RAR-AI uses. */
export interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export interface RecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}

export interface RecognitionCtor {
  new (): RecognitionLike;
  /** Chrome on-device recognition (optional; feature-detected). */
  available?: (options: { langs: string[]; processLocally: boolean }) => Promise<string>;
}

export function getRecognitionCtor(win: unknown = globalThis): RecognitionCtor | null {
  const w = win as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  const ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return typeof ctor === 'function' ? (ctor as RecognitionCtor) : null;
}

export type DictationLocale = 'bn' | 'en';

export const dictationLang = (locale: DictationLocale) => (locale === 'bn' ? 'bn-BD' : 'en-US');

const LANGUAGE_KEY = 'rar-ai:dictation-language-v1';

/**
 * The spoken language, separate from the app language (an English UI does not mean English
 * speech; recognition cannot detect it). Remembered per device; Bangla until changed.
 */
export function savedDictationLocale(): DictationLocale {
  try {
    return globalThis.localStorage?.getItem(LANGUAGE_KEY) === 'en' ? 'en' : 'bn';
  } catch {
    return 'bn';
  }
}

export function saveDictationLocale(locale: DictationLocale): void {
  try {
    globalThis.localStorage?.setItem(LANGUAGE_KEY, locale);
  } catch {
    /* storage unavailable: the choice lasts until the page is closed */
  }
}

/**
 * Joins the final results. Chrome on Android can repeat the words so far in each new final
 * result ("আমি", "আমি ভাত"); there such a result replaces the text instead of being added.
 */
export function joinFinals(finals: string[], cumulative: boolean): string {
  let text = '';
  for (const raw of finals) {
    const next = raw.trim();
    if (next === '') continue;
    const repeats = cumulative && text !== '' && (next === text || next.startsWith(`${text} `));
    text = text === '' || repeats ? next : `${text} ${next}`;
  }
  return text;
}

export const DICTATION_MAX_MS = 60_000;
export const DICTATION_SILENCE_MS = 8_000;

export type DictationError = 'denied' | 'noSpeech' | 'network' | 'noMic' | 'language' | 'failed';

/** Maps the standard error codes to the owner-facing categories (R28). `aborted` is not an error. */
export function classifyError(code: string): DictationError | null {
  switch (code) {
    case 'aborted':
      return null;
    case 'not-allowed':
    case 'service-not-allowed':
      return 'denied';
    case 'no-speech':
      return 'noSpeech';
    case 'network':
      return 'network';
    case 'audio-capture':
      return 'noMic';
    case 'language-not-supported':
      return 'language';
    default:
      return 'failed';
  }
}

/**
 * Inserts dictated text into the draft at the saved caret. Spaces are added
 * only where the neighbours are not already whitespace.
 */
export function spliceDictation(
  before: string,
  spoken: string,
  after: string,
): { text: string; caret: number } {
  const words = spoken.trim().replace(/\s+/g, ' ');
  if (words === '') return { text: before + after, caret: before.length };
  const lead = before !== '' && !/\s$/.test(before) ? ' ' : '';
  const trail = after !== '' && !/^\s/.test(after) ? ' ' : '';
  const inserted = lead + words + trail;
  return { text: before + inserted + after, caret: before.length + lead.length + words.length };
}

export interface DictationHandlers {
  /** Committed (final) text so far plus the current interim guess. */
  onText: (finalText: string, interim: string) => void;
  onError: (error: DictationError) => void;
  /** Always called exactly once when the session is over. */
  onEnd: () => void;
}

export interface DictationSession {
  stop: () => void;
  /** Discards the audio; onEnd follows once the browser has released the microphone. */
  cancel: () => void;
  abort: () => void;
}

/**
 * Starts one recognition session. It stops itself after DICTATION_MAX_MS or
 * DICTATION_SILENCE_MS without a new result; the owner can stop it any time.
 */
export function startDictation(
  Ctor: RecognitionCtor,
  lang: string,
  handlers: DictationHandlers,
  // Wrapped so the browser timers are never called with a foreign `this` (Illegal invocation).
  timers: { set: (fn: () => void, ms: number) => unknown; clear: (id: unknown) => void } = {
    set: (fn, ms) => globalThis.setTimeout(fn, ms),
    clear: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
  },
): DictationSession {
  const rec = new Ctor();
  rec.lang = lang;
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;

  const cumulative = /android/i.test(globalThis.navigator?.userAgent ?? '');
  let started = false;
  let ended = false;
  let silence: unknown;

  const finish = () => {
    if (ended) return;
    ended = true;
    timers.clear(maxTimer);
    if (silence !== undefined) timers.clear(silence);
    handlers.onEnd();
  };
  const armSilence = () => {
    if (silence !== undefined) timers.clear(silence);
    silence = timers.set(() => rec.stop(), DICTATION_SILENCE_MS);
  };
  const maxTimer = timers.set(() => rec.stop(), DICTATION_MAX_MS);

  rec.onresult = (event) => {
    // The list holds every result of this session, so rebuilding it never counts one twice.
    const finals: string[] = [];
    let interim = '';
    for (let i = 0; i < event.results.length; i += 1) {
      const result = event.results[i];
      if (!result) continue;
      const transcript = result[0].transcript;
      if (result.isFinal) finals.push(transcript);
      else interim += transcript;
    }
    handlers.onText(joinFinals(finals, cumulative), interim.trim());
    armSilence();
  };
  rec.onerror = (event) => {
    const kind = classifyError(event.error);
    if (kind) handlers.onError(kind);
  };
  rec.onend = finish;

  // Prefer on-device recognition only where the browser reports the language as installed.
  const begin = () => {
    if (ended) return;
    try {
      rec.start();
      started = true;
      armSilence();
    } catch {
      handlers.onError('failed');
      finish();
    }
  };
  if (typeof Ctor.available === 'function' && 'processLocally' in rec) {
    Ctor.available({ langs: [lang], processLocally: true })
      .then((state) => {
        if (state === 'available') rec.processLocally = true;
      })
      .catch(() => undefined)
      .finally(begin);
  } else {
    begin();
  }

  return {
    stop: () => {
      if (ended) return;
      // Released before the browser started: end here, or it would start with nobody holding.
      if (started) rec.stop();
      else finish();
    },
    cancel: () => {
      if (ended) return;
      if (started) rec.abort();
      else finish();
    },
    abort: () => {
      if (ended) return;
      rec.abort();
      finish();
    },
  };
}

const NOTICE_KEY = 'rar-ai:dictation-notice-v1';

/** Per-device convenience only; a blocked or empty storage simply shows the notice again. */
export function noticeAcknowledged(): boolean {
  try {
    return globalThis.localStorage?.getItem(NOTICE_KEY) === '1';
  } catch {
    return false;
  }
}

export function acknowledgeNotice(): void {
  try {
    globalThis.localStorage?.setItem(NOTICE_KEY, '1');
  } catch {
    /* storage unavailable: the notice shows again next time */
  }
}
