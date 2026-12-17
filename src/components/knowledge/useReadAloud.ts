import { useEffect, useState } from 'react';
import { isSpeechSynthesisSupported, speak, stopSpeaking } from '@/services/voice';

/** 朗读开关：换了内容或离开页面就停 */
export function useReadAloud(text: string) {
  const [speaking, setSpeaking] = useState(false);

  useEffect(
    () => () => {
      stopSpeaking();
      setSpeaking(false);
    },
    [text]
  );

  const toggle = () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    speak(text, () => setSpeaking(false));
  };

  return { supported: isSpeechSynthesisSupported(), speaking, toggle };
}
