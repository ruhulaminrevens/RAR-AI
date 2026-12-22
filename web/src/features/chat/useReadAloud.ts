import { useCallback, useEffect, useRef, useState } from 'react';

// Queue one short utterance at a time. Stop must also invalidate a delayed onend.
function parts(text: string, lang: string) {
  const chunks: string[] = [];
  let buffer = '';
  for (const { segment } of new Intl.Segmenter(lang, { granularity: 'word' }).segment(text)) {
    if (buffer.length + segment.length > 180 && buffer.trim()) {
      chunks.push(buffer.trim());
      buffer = '';
    }
    buffer += segment;
  }
  if (buffer.trim()) chunks.push(buffer.trim());
  return chunks;
}

export function useReadAloud(conversation: string | null) {
  const [speaking, setSpeaking] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const active = useRef<SpeechSynthesisUtterance | null>(null);
  const stop = useCallback(() => {
    if (active.current) {
      active.current = null;
      window.speechSynthesis.cancel();
    }
    setSpeaking(null);
    setUnavailable(null);
  }, []);
  useEffect(() => {
    // Chrome loads voices lazily: the first getVoices() is empty, so ask before the first tap.
    window.speechSynthesis?.getVoices();
  }, []);
  useEffect(() => {
    const hide = () => {
      if (document.hidden) stop();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', stop);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, [conversation, stop]);

  function toggle(id: string, text: string) {
    stop();
    if (speaking === id) return;
    const fail = () => {
      active.current = null;
      setSpeaking(null);
      setUnavailable(id);
    };
    try {
      const synth = window.speechSynthesis;
      if (!synth || !window.SpeechSynthesisUtterance || !text.trim()) return fail();
      const lang = /[\u0980-\u09ff]/u.test(text) ? 'bn-BD' : 'en-US';
      const voices = synth
        .getVoices()
        .filter((v) => v.localService && v.lang.toLowerCase().split(/[-_]/)[0] === lang.slice(0, 2));
      const voice = voices.find((v) => v.lang.toLowerCase() === lang.toLowerCase()) ?? voices[0];
      // Never let the browser silently choose a remote default for private answers.
      if (!voice) return fail();
      const queue = parts(text, lang);
      let next = 0;
      const speak = () => {
        const part = queue[next++];
        if (!part) {
          active.current = null;
          setSpeaking(null);
          return;
        }
        try {
          const item = new SpeechSynthesisUtterance(part);
          item.lang = voice.lang;
          item.voice = voice;
          item.onend = () => {
            if (active.current === item) speak();
          };
          item.onerror = () => {
            if (active.current === item) fail();
          };
          active.current = item;
          synth.speak(item);
        } catch {
          fail();
        }
      };
      setSpeaking(id);
      speak();
    } catch {
      fail();
    }
  }
  return { speaking, unavailable, stop, toggle };
}
