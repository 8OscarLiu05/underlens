/**
 * 语音输入与朗读。
 *
 * - 录音：浏览器 MediaRecorder 录下原始音频，再用 Web Audio 解码、重采样成 16kHz 单声道 WAV，
 *   各家语音识别服务都能直接识别，不依赖 WebView2 是否支持自带的语音识别接口。
 * - 朗读：浏览器自带的 speechSynthesis（Windows 使用系统中文语音），不联网、不收费。
 * - 隐私：录音只在内存里转成文字，不保存到本机或数据库。
 */

export const VOICE_MAX_SECONDS = 60;

export function isVoiceCaptureSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined' &&
    typeof AudioContext !== 'undefined'
  );
}

export interface VoiceRecording {
  /** 结束录音并返回 16kHz 单声道 WAV 的 data URL */
  stop: () => Promise<string>;
  /** 放弃本次录音 */
  cancel: () => void;
}

export async function startVoiceRecording(onAutoStop?: () => void): Promise<VoiceRecording> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  const release = () => stream.getTracks().forEach((t) => t.stop());
  // 超过上限自动结束，避免忘记关麦一直录
  const timer = window.setTimeout(() => onAutoStop?.(), VOICE_MAX_SECONDS * 1000);
  recorder.start();

  return {
    stop: () =>
      new Promise<string>((resolve, reject) => {
        window.clearTimeout(timer);
        recorder.onstop = async () => {
          release();
          try {
            const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
            resolve(await blobToWavDataUrl(blob));
          } catch (err) {
            reject(err);
          }
        };
        if (recorder.state !== 'inactive') recorder.stop();
        else recorder.onstop?.(new Event('stop'));
      }),
    cancel: () => {
      window.clearTimeout(timer);
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
      release();
    },
  };
}

/** 任意浏览器可解码的音频 → 16kHz 单声道 16 位 WAV data URL */
export async function blobToWavDataUrl(blob: Blob, sampleRate = 16000): Promise<string> {
  const ctx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  } finally {
    await ctx.close();
  }
  const frames = Math.max(1, Math.ceil(decoded.duration * sampleRate));
  const offline = new OfflineAudioContext(1, frames, sampleRate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  return `data:audio/wav;base64,${bytesToBase64(encodeWav(rendered.getChannelData(0), sampleRate))}`;
}

export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // 单声道
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

// ---------------- 朗读 ----------------

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/** 朗读前去掉 Markdown 加粗符号与“AI 生成”等界面文字 */
export function toSpeakableText(text: string): string {
  return text
    .replace(/\*\*/g, '')
    .replace(/AI 生成·仅供参考/g, '')
    .replace(/[·•]/g, '，')
    .replace(/\s+/g, ' ')
    .trim();
}

export function speak(text: string, onEnd?: () => void): void {
  if (!isSpeechSynthesisSupported()) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(toSpeakableText(text));
  utter.lang = 'zh-CN';
  utter.rate = 0.92; // 稍慢一点，长辈更容易听清
  const zh = window.speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith('zh'));
  if (zh) utter.voice = zh;
  utter.onend = () => onEnd?.();
  utter.onerror = () => onEnd?.();
  window.speechSynthesis.speak(utter);
}

export function stopSpeaking(): void {
  if (isSpeechSynthesisSupported()) window.speechSynthesis.cancel();
}
