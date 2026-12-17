import { useEffect, useState } from 'react';
import { isSpeechSynthesisSupported, speak, stopSpeaking } from '@/services/voice';

/** 朗读开关：换了内容或离开页面就停；读不出来时 failed 为真 */
export function useReadAloud(text: string) {
  const [speaking, setSpeaking] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(
    () => () => {
      stopSpeaking();
      setSpeaking(false);
      setFailed(false);
    },
    [text]
  );

  const toggle = () => {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    setFailed(false);
    setSpeaking(true);
    speak(text, { onEnd: () => setSpeaking(false), onFail: () => setFailed(true) });
  };

  return { supported: isSpeechSynthesisSupported(), speaking, failed, toggle };
}
