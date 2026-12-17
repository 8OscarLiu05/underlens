import { useEffect, useRef, useState, type RefObject } from 'react';
import { ArrowUp, Mic, Paperclip, Square, Volume2 } from 'lucide-react';
import type { MessageRecord, ProductRecord } from '@/core/types';
import { isSpeechSynthesisSupported, speak, stopSpeaking } from '@/services/voice';
import { MessageBody } from './MessageBody';

export type VoiceInputState = 'idle' | 'recording' | 'transcribing';

interface VoiceInputControl {
  state: VoiceInputState;
  /** 是否已接入可用的语音识别模型 */
  configured: boolean;
  onToggle: () => void;
}

interface ConsultThreadProps {
  product: ProductRecord;
  accent: string;
  messages: MessageRecord[];
  turnCount: number;
  maxTurns: number;
  busyText: string | null;
  providerNotice: string | null;
  inputText: string;
  sampleAvailable: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onInputChange: (text: string) => void;
  onSend: (text: string, isTreeOptionClick?: boolean) => void;
  onPickFile: (file: File | undefined) => void;
  onLoadSample: () => void;
  onChangeProduct: () => void;
  onRestart: () => void;
  onGoConfirm: () => void;
  onOpenVerdict?: () => void;
  voice?: VoiceInputControl;
}

export function ConsultThread({
  product,
  accent,
  messages,
  turnCount,
  maxTurns,
  busyText,
  providerNotice,
  inputText,
  sampleAvailable,
  fileInputRef,
  onInputChange,
  onSend,
  onPickFile,
  onLoadSample,
  onChangeProduct,
  onRestart,
  onGoConfirm,
  onOpenVerdict,
  voice,
}: ConsultThreadProps) {
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const canSpeak = isSpeechSynthesisSupported();
  useEffect(() => () => stopSpeaking(), []);
  const toggleSpeak = (msg: MessageRecord) => {
    if (speakingId === msg.id) {
      stopSpeaking();
      setSpeakingId(null);
      return;
    }
    setSpeakingId(msg.id);
    speak(msg.content, () => setSpeakingId((id) => (id === msg.id ? null : id)));
  };
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const stickBottomRef = useRef(true);
  const busy = Boolean(busyText);
  const lastId = messages[messages.length - 1]?.id;
  const noticeIsError = providerNotice?.startsWith('文件解析失败') ?? false;

  useEffect(() => {
    stickBottomRef.current = true;
    const box = scrollRef.current;
    box?.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
  }, [messages, busyText]);

  useEffect(() => {
    const box = scrollRef.current;
    const content = contentRef.current;
    if (!box || !content) return;
    const handleScroll = () => {
      stickBottomRef.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
    };
    const observer = new ResizeObserver(() => {
      if (stickBottomRef.current) {
        box.scrollTop = box.scrollHeight;
      }
    });
    box.addEventListener('scroll', handleScroll, { passive: true });
    observer.observe(box);
    observer.observe(content);
    return () => {
      box.removeEventListener('scroll', handleScroll);
      observer.disconnect();
    };
  }, []);

  return (
    <section className="thread rise">
      <div className="flex items-baseline gap-4 pb-4 pt-1 text-note">
        <h1 className="min-w-0 text-lede font-semibold">{product.name}</h1>
        <span className="t-quiet shrink-0">
          {turnCount === 0 ? `最多 ${maxTurns} 轮问完` : `第 ${turnCount} 轮，最多 ${maxTurns} 轮`}
        </span>
        <span className="ml-auto flex shrink-0 gap-5">
          {onOpenVerdict && (
            <button type="button" onClick={onOpenVerdict} className="link">
              回到结论
            </button>
          )}
          <button type="button" onClick={onChangeProduct} className="link">
            换产品
          </button>
          <button type="button" onClick={onRestart} className="link">
            重新开始
          </button>
        </span>
      </div>

      <div ref={scrollRef} role="log" aria-live="polite" className="thread-scroll">
        <div ref={contentRef} className="flex min-h-full flex-col justify-end gap-8 pb-9 pr-5 pt-8">
          {messages.map((msg) => {
            const current = msg.id === lastId;
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="msg rise">
                  <span className="dot dot-on !mt-2.5" style={{ color: accent }} />
                  <p className="whitespace-pre-wrap text-lede font-semibold leading-[1.75]">
                    {msg.content}
                  </p>
                </div>
              );
            }

            const options = current && !busy ? (msg.meta.quickOptions ?? []) : [];
            return (
              <div key={msg.id} className={`msg ${current ? 'rise' : 't-quiet'}`}>
                <span className="dot" />
                <div className="min-w-0 leading-[1.8]">
                  <MessageBody content={msg.content} current={current} />
                  {(msg.meta.aiTag || (current && canSpeak)) && (
                    <p className="mt-2.5 flex items-center gap-4 text-fine text-[var(--ink-3)]">
                      {msg.meta.aiTag && <span>AI 生成·仅供参考</span>}
                      {current && canSpeak && (
                        <button
                          type="button"
                          onClick={() => toggleSpeak(msg)}
                          aria-pressed={speakingId === msg.id}
                          className="link inline-flex items-center gap-1 text-[var(--ink-2)]"
                        >
                          <Volume2 className="size-4" strokeWidth={1.8} />
                          {speakingId === msg.id ? '停止朗读' : '朗读'}
                        </button>
                      )}
                    </p>
                  )}
                  {options.length > 0 && (
                    <div className="mt-5 flex flex-wrap gap-2.5">
                      {options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => onSend(opt, Boolean(msg.meta.activeDiseaseTree))}
                          className="choice"
                        >
                          <span className="dot" />
                          {opt}
                        </button>
                      ))}
                    </div>
                  )}
                  {current && !busy && msg.meta.showConfirmCard && (
                    <button type="button" onClick={onGoConfirm} className="choice mt-5">
                      <span className="dot" />
                      去右边核对确认卡
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {busyText && (
            <div className="msg">
              <span className="settle col-span-2 flex items-center gap-1.5 text-[var(--ink-2)]">
                <i />
                <i />
                <i />
                <span className="ml-2">{busyText}</span>
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="border-t-2 border-ink pb-6 pt-3">
        <div className="flex items-end gap-4">
          <textarea
            rows={1}
            value={inputText}
            aria-label="告诉我被保人的情况"
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onSend(inputText);
              }
            }}
            placeholder={
              voice?.configured
                ? '打字或点右边的麦克风直接说：35 岁男，公司职员，轻度脂肪肝，不抽烟不喝酒'
                : '一句话说完也行：35 岁男，2 类职业，轻度脂肪肝，不抽烟不喝酒'
            }
            className="thread-input"
          />
          {voice && (
            <button
              type="button"
              aria-label={voice.state === 'recording' ? '结束录音' : '语音输入'}
              title={
                voice.configured
                  ? voice.state === 'recording'
                    ? '说完点一下结束'
                    : '点一下开始说话'
                  : '需先在“接入模型”里接入语音识别服务'
              }
              disabled={voice.state === 'transcribing' || (busy && voice.state !== 'recording')}
              onClick={voice.onToggle}
              data-recording={voice.state === 'recording' || undefined}
              className="disc disc-voice size-13.5"
            >
              {voice.state === 'recording' ? (
                <Square className="size-5" strokeWidth={2.2} />
              ) : (
                <Mic className="size-5.5" strokeWidth={2} />
              )}
            </button>
          )}
          <button
            type="button"
            aria-label="发送"
            disabled={!inputText.trim() || busy}
            onClick={() => onSend(inputText)}
            className="disc size-13.5"
          >
            <ArrowUp className="size-5.5" strokeWidth={2.2} />
          </button>
        </div>
        <div className="mt-3 flex items-center gap-5 text-note">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => onPickFile(e.target.files?.[0])}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="btn btn-sm"
          >
            <Paperclip className="size-4" strokeWidth={1.8} />
            上传体检报告
          </button>
          {sampleAvailable && (
            <button type="button" disabled={busy} onClick={onLoadSample} className="link">
              载入官方体检样本
            </button>
          )}
          {providerNotice &&
            (noticeIsError ? (
              <p role="alert" className="note ml-auto min-w-0">
                {providerNotice}
              </p>
            ) : (
              <span
                title={providerNotice}
                className="ml-auto min-w-0 truncate text-fine text-[var(--ink-3)]"
              >
                {providerNotice}
              </span>
            ))}
        </div>
      </div>
    </section>
  );
}
