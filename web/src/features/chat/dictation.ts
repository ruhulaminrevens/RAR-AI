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

export const dictationLang = (locale: 'bn' | 'en') => (locale === 'bn' ? 'bn-BD' : 'en-US');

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

  let finalText = '';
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
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      if (!result) continue;
      const transcript = result[0].transcript;
      if (result.isFinal) finalText = finalText ? `${finalText} ${transcript.trim()}` : transcript.trim();
      else interim += transcript;
    }
    handlers.onText(finalText, interim.trim());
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
      if (!ended) rec.stop();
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
