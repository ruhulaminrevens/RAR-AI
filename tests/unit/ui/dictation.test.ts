import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  classifyError,
  DICTATION_MAX_MS,
  DICTATION_SILENCE_MS,
  dictationLang,
  getRecognitionCtor,
  joinFinals,
  savedDictationLocale,
  spliceDictation,
  startDictation,
  type RecognitionLike,
  type RecognitionResultEvent,
} from '../../../web/src/features/chat/dictation';

/** Mocked recognition object: records calls and lets the test fire events. */
class FakeRecognition implements RecognitionLike {
  static last: FakeRecognition | null = null;
  static available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>;
  lang = '';
  continuous = false;
  interimResults = false;
  maxAlternatives = 0;
  processLocally = false;
  onresult: ((event: RecognitionResultEvent) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  calls: string[] = [];
  constructor() {
    FakeRecognition.last = this;
  }
  start() {
    this.calls.push('start');
  }
  stop() {
    this.calls.push('stop');
    this.onend?.();
  }
  abort() {
    this.calls.push('abort');
  }
  emit(results: [string, boolean][], resultIndex = 0) {
    this.onresult?.({
      resultIndex,
      results: results.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } })),
    });
  }
}

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

const rec = () => {
  const r = FakeRecognition.last;
  if (!r) throw new Error('no recognition');
  return r;
};

function handlers() {
  const log = { text: [] as [string, string][], errors: [] as string[], ends: 0 };
  return {
    log,
    h: {
      onText: (f: string, i: string) => log.text.push([f, i]),
      onError: (e: string) => log.errors.push(e),
      onEnd: () => (log.ends += 1),
    },
  };
}

describe('voice dictation helpers (T79)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeRecognition.last = null;
    delete FakeRecognition.available;
  });
  afterEach(() => vi.useRealTimers());

  it('feature-detects the standard and prefixed constructors and nothing else', () => {
    expect(getRecognitionCtor({})).toBeNull();
    expect(getRecognitionCtor({ SpeechRecognition: 'x' })).toBeNull();
    expect(getRecognitionCtor({ webkitSpeechRecognition: FakeRecognition })).toBe(FakeRecognition);
    const Std = function Std() {
      /* stand-in constructor */
    };
    expect(getRecognitionCtor({ SpeechRecognition: Std, webkitSpeechRecognition: FakeRecognition })).toBe(
      Std,
    );
  });

  it('maps the spoken language and starts with Bangla whatever the app language is', () => {
    expect(savedDictationLocale()).toBe('bn');
    expect(dictationLang('bn')).toBe('bn-BD');
    expect(dictationLang('en')).toBe('en-US');
  });

  it('maps every standard error code to a specific message; aborted is silent', () => {
    expect(classifyError('not-allowed')).toBe('denied');
    expect(classifyError('service-not-allowed')).toBe('denied');
    expect(classifyError('no-speech')).toBe('noSpeech');
    expect(classifyError('network')).toBe('network');
    expect(classifyError('audio-capture')).toBe('noMic');
    expect(classifyError('language-not-supported')).toBe('language');
    expect(classifyError('bad-grammar')).toBe('failed');
    expect(classifyError('aborted')).toBeNull();
  });

  it('inserts at the caret with single spaces and returns the caret after the text', () => {
    expect(spliceDictation('', ' আজকের   বিক্রি ', '')).toEqual({ text: 'আজকের বিক্রি', caret: 12 });
    expect(spliceDictation('মোট', 'বিক্রি', 'টাকা')).toEqual({ text: 'মোট বিক্রি টাকা', caret: 10 });
    expect(spliceDictation('মোট ', 'বিক্রি', ' টাকা')).toEqual({ text: 'মোট বিক্রি টাকা', caret: 10 });
    expect(spliceDictation('আগে', '   ', 'পরে')).toEqual({ text: 'আগেপরে', caret: 3 });
  });

  it('configures continuous interim recognition and accumulates final results', () => {
    const { log, h } = handlers();
    startDictation(FakeRecognition, 'bn-BD', h);
    expect(rec()).toMatchObject({
      lang: 'bn-BD',
      continuous: true,
      interimResults: true,
      maxAlternatives: 1,
    });
    expect(rec().calls).toEqual(['start']);
    rec().emit([['আজকের', false]]);
    rec().emit([['আজকের বিক্রি', true]]);
    rec().emit(
      [
        ['আজকের বিক্রি', true],
        ['কত', false],
      ],
      1,
    );
    expect(log.text).toEqual([
      ['', 'আজকের'],
      ['আজকের বিক্রি', ''],
      ['আজকের বিক্রি', 'কত'],
    ]);
  });

  it('counts a repeated event once and collapses Android cumulative finals only there', () => {
    const { log, h } = handlers();
    startDictation(FakeRecognition, 'bn-BD', h);
    rec().emit([['আমি ভাত', true]]);
    rec().emit([['আমি ভাত', true]]);
    expect(log.text.at(-1)).toEqual(['আমি ভাত', '']);

    const cumulative = ['আমি', 'আমি ভাত', 'আমি ভাত খাই', 'আমিও'];
    expect(joinFinals(cumulative, true)).toBe('আমি ভাত খাই আমিও');
    expect(joinFinals(['না', 'না না'], false)).toBe('না না না');
  });

  it('stop before the browser has started never opens the microphone', async () => {
    FakeRecognition.available = vi.fn(() => Promise.resolve('available'));
    const { log, h } = handlers();
    startDictation(FakeRecognition, 'bn-BD', h).stop();
    await flush();
    expect(rec().calls).toEqual([]);
    expect(log.ends).toBe(1);
  });

  it('cancel ends only when the browser has released the microphone', () => {
    const { log, h } = handlers();
    startDictation(FakeRecognition, 'en-US', h).cancel();
    expect(rec().calls).toEqual(['start', 'abort']);
    expect(log.ends).toBe(0);
    rec().onend?.();
    expect(log.ends).toBe(1);
  });

  it('stops after the silence window, which each result restarts', () => {
    const { log, h } = handlers();
    startDictation(FakeRecognition, 'en-US', h);
    vi.advanceTimersByTime(DICTATION_SILENCE_MS - 1);
    rec().emit([['hello', true]]);
    vi.advanceTimersByTime(DICTATION_SILENCE_MS - 1);
    expect(rec().calls).toEqual(['start']);
    vi.advanceTimersByTime(1);
    expect(rec().calls).toEqual(['start', 'stop']);
    expect(log.ends).toBe(1);
  });

  it('stops at 60 seconds even while speech keeps arriving', () => {
    const { log, h } = handlers();
    startDictation(FakeRecognition, 'bn-BD', h);
    for (let t = 5_000; t < DICTATION_MAX_MS; t += 5_000) {
      vi.advanceTimersByTime(5_000);
      rec().emit([['আরও', false]]);
    }
    expect(log.ends).toBe(0);
    vi.advanceTimersByTime(5_000);
    expect(rec().calls.at(-1)).toBe('stop');
    expect(log.ends).toBe(1);
  });

  it('reports errors, ends once, and abort ends without waiting for the browser', () => {
    const { log, h } = handlers();
    const session = startDictation(FakeRecognition, 'bn-BD', h);
    rec().onerror?.({ error: 'not-allowed' });
    rec().onerror?.({ error: 'aborted' });
    rec().onend?.();
    rec().onend?.();
    expect(log.errors).toEqual(['denied']);
    expect(log.ends).toBe(1);
    session.stop(); // after the end: no further call
    expect(rec().calls).toEqual(['start']);

    const second = handlers();
    const s2 = startDictation(FakeRecognition, 'bn-BD', second.h);
    s2.abort();
    expect(rec().calls).toEqual(['start', 'abort']);
    expect(second.log.ends).toBe(1);
    vi.advanceTimersByTime(DICTATION_MAX_MS);
    expect(rec().calls).toEqual(['start', 'abort']);
  });

  it('a start() exception becomes a failed error and an end', () => {
    class Throwing extends FakeRecognition {
      override start() {
        throw new Error('InvalidStateError');
      }
    }
    const { log, h } = handlers();
    startDictation(Throwing, 'bn-BD', h);
    expect(log.errors).toEqual(['failed']);
    expect(log.ends).toBe(1);
  });

  it('uses on-device recognition only when the browser reports the language available', async () => {
    FakeRecognition.available = vi.fn(() => Promise.resolve('available'));
    startDictation(FakeRecognition, 'bn-BD', handlers().h);
    expect(rec().calls).toEqual([]);
    await flush();
    expect(FakeRecognition.available).toHaveBeenCalledWith({ langs: ['bn-BD'], processLocally: true });
    expect(rec().processLocally).toBe(true);
    expect(rec().calls[0]).toBe('start');

    FakeRecognition.available = vi.fn(() => Promise.resolve('downloadable'));
    startDictation(FakeRecognition, 'bn-BD', handlers().h);
    await flush();
    expect(rec().processLocally).toBe(false);
    expect(rec().calls).toEqual(['start']);
  });
});
