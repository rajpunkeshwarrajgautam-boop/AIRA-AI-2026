import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  LoaderCircle,
  MessageSquareText,
  Paperclip,
  SlidersHorizontal,
  X,
  Lock,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import type { Attachment, ModelId, WorkspaceMode } from '../types';
import { AVAILABLE_MODELS } from '../utils/constants';
import type { PlanTier } from '../types/commercial-types';
import { ModelSelector } from './ModelSelector';

interface ChatInputProps {
  onSendMessage: (text: string, attachments: Attachment[]) => void;
  repairDraft?: { id: number; text: string } | null;
  isLoading: boolean;
  onStop?: () => void;
  currentModel: ModelId;
  onSelectModel: (model: ModelId) => void;
  onToggleThinking: (enabled: boolean) => void;
  extendedThinking: boolean;
  workspaceMode: WorkspaceMode;
  onWorkspaceModeChange: (mode: WorkspaceMode) => void;
  userTier?: PlanTier;
  onTriggerUpgrade?: (trigger: string) => void;
}

const MODE_OPTIONS: Array<{
  id: WorkspaceMode;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'chat', label: 'Chat', hint: 'Natural language reasoning and capability dispatch', icon: MessageSquareText },
  { id: 'agent', label: 'Agent', hint: 'Autonomous multi-step planning and tool execution', icon: Bot },
];

const STYLE_OPTIONS = [
  { id: 'Normal', hint: 'Balanced detail and structure' },
  { id: 'Concise', hint: 'Direct and compact' },
  { id: 'Explanatory', hint: 'Detailed step-by-step explanation' },
] as const;

export const ChatInput: React.FC<ChatInputProps> = ({
  onSendMessage,
  repairDraft,
  isLoading,
  currentModel,
  onSelectModel,
  onToggleThinking,
  extendedThinking,
  workspaceMode,
  onWorkspaceModeChange,
  userTier = 'guest',
  onTriggerUpgrade,
}) => {
  const [inputText, setInputText] = useState(repairDraft?.text || '');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [styleMode, setStyleMode] = useState<(typeof STYLE_OPTIONS)[number]['id']>('Normal');
  const [showStyleMenu, setShowStyleMenu] = useState(false);
  const [showModeMenu, setShowModeMenu] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const [compactViewport, setCompactViewport] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches
  );

  useEffect(() => {
    const media = window.matchMedia('(max-width: 639px)');
    const onChange = () => setCompactViewport(media.matches);
    onChange();
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const modeInfo = MODE_OPTIONS.find(mode => mode.id === workspaceMode) || MODE_OPTIONS[0];
  const modelInfo = AVAILABLE_MODELS.find(model => model.id === currentModel) || AVAILABLE_MODELS[0];

  useEffect(() => {
    if (textareaRef.current) {
      if (!inputText) {
        textareaRef.current.style.height = '';
      } else {
        textareaRef.current.style.height = 'auto';
        textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 220)}px`;
      }
    }
  }, [inputText]);

  useEffect(() => {
    if (!showModeMenu && !showStyleMenu) return;
    const handlePointer = (event: PointerEvent) => {
      if (controlsRef.current?.contains(event.target as Node)) return;
      setShowModeMenu(false);
      setShowStyleMenu(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowModeMenu(false);
        setShowStyleMenu(false);
      }
    };
    document.addEventListener('pointerdown', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [showModeMenu, showStyleMenu]);

  const placeholderMap: Record<WorkspaceMode, string> = {
    chat: 'Ask anything, conduct research, or request visual creations...',
    agent: 'Describe a multi-step objective, application to build, or automated routine...',
  };

  const placeholder = compactViewport
    ? workspaceMode === 'agent'
      ? 'Describe a task for AIRA…'
      : 'Ask AIRA anything…'
    : (placeholderMap[workspaceMode] || placeholderMap.chat);
  const canSubmit = Boolean(inputText.trim() || attachments.length > 0) && !isLoading;

  const contextualHint = useMemo(() => {
    if (attachments.length > 0) return `${attachments.length} attachment${attachments.length === 1 ? '' : 's'} ready for analysis`;
    if (extendedThinking) return 'Deep reasoning is active for complex work';
    return modeInfo.hint;
  }, [attachments.length, extendedThinking, modeInfo.hint]);

  const handleSubmit = () => {
    const trimmed = inputText.trim();
    if ((!trimmed && attachments.length === 0) || isLoading) return;
    let finalPrompt = trimmed;
    if (styleMode === 'Concise') finalPrompt = `[Style: Please respond concisely and directly] ${trimmed}`;
    if (styleMode === 'Explanatory') finalPrompt = `[Style: Please explain in detail with a structured breakdown] ${trimmed}`;
    onSendMessage(finalPrompt, attachments);
    setInputText('');
    setAttachments([]);
    if (textareaRef.current) textareaRef.current.style.height = '';
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSubmit();
    }
  };

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files?.length) return;
    Array.from(files).forEach(file => {
      const reader = new FileReader();
      reader.onload = loadEvent => {
        const content = loadEvent.target?.result as string;
        setAttachments(previous => [...previous, {
          id: `att-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          size: `${(file.size / 1024).toFixed(1)} KB`,
          type: file.type || 'text/plain',
          content,
        }]);
      };
      if (file.type.startsWith('image/')) reader.readAsDataURL(file);
      else reader.readAsText(file);
    });
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div id="aira-chat-input" className="aira-composer mx-auto w-full min-w-0 max-w-full sm:max-w-3xl px-[clamp(0.75rem,3vw,1.5rem)] pb-4 sm:pb-6" ref={controlsRef}>
      <motion.div
        layout={!reducedMotion}
        className="aira-composer-card overflow-visible rounded-xl border border-claude-border-light bg-claude-surface-light aira-card-elev-1 transition-all duration-150 focus-within:border-claude-terracotta focus-within:ring-2 focus-within:ring-claude-terracotta/40 dark:border-claude-border-dark dark:bg-claude-surface-dark dark:focus-within:border-claude-terracotta/80 dark:focus-within:ring-claude-terracotta/30"
      >
        <div className="sr-only" role="status" aria-live="polite">
          {modeInfo.label} mode. {contextualHint}. Selected model: {modelInfo.name}.
          {extendedThinking && modelInfo.supportsThinking ? ' Deep thinking enabled.' : ''}
        </div>

        <AnimatePresence initial={false}>
          {attachments.length > 0 && (
            <motion.div
              initial={reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={reducedMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              <div className="flex flex-wrap gap-3 px-4 pt-3.5 pb-2">
                {attachments.map(attachment => (
                  <motion.div
                    layout
                    key={attachment.id}
                    className="group flex max-w-full items-center gap-2.5 rounded-lg border border-claude-border-light bg-claude-surface2-light px-3 py-2 text-sm text-claude-text-light dark:border-claude-border-dark dark:bg-claude-surface2-dark dark:text-claude-text-dark"
                  >
                    <Paperclip className="h-4 w-4 shrink-0 text-claude-accentInk" />
                    <span className="max-w-[200px] truncate font-medium">{attachment.name}</span>
                    <span className="hidden font-mono text-[9px] text-claude-muted-light sm:inline dark:text-claude-muted-dark">{attachment.size}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${attachment.name}`}
                      onClick={() => setAttachments(previous => previous.filter(item => item.id !== attachment.id))}
                      className="flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-lg text-claude-muted-light transition-colors hover:bg-red-50 hover:text-red-500 dark:text-claude-muted-dark dark:hover:bg-red-500/10"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </motion.div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <textarea
          autoFocus={Boolean(repairDraft)}
          ref={textareaRef}
          value={inputText}
          onChange={event => setInputText(event.target.value)}
          onKeyDown={handleKeyDown}
          aria-label="Message Aira"
          placeholder={placeholder}
          rows={1}
          spellCheck={false}
          autoCapitalize="sentences"
          autoCorrect="off"
          data-ms-editor="false"
          data-gramm="false"
          className="max-h-[42vh] w-full resize-none bg-transparent px-4 pb-2 pt-4 sm:px-5 sm:pb-2.5 sm:pt-5 text-base leading-[1.6] text-claude-text-light outline-none focus:outline-none focus-visible:outline-none focus:ring-0 selection:bg-claude-terracotta/20 placeholder:text-claude-muted-light/75 dark:text-claude-text-dark dark:placeholder:text-claude-muted-dark/75"
        />

        <div className="flex min-w-0 items-center justify-between gap-2 px-3 sm:px-4 pb-2 sm:pb-4 pt-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <input ref={fileInputRef} type="file" multiple onChange={handleFileUpload} className="hidden" aria-label="Upload document or image attachments" />
            <motion.button
              type="button"
              whileTap={reducedMotion ? undefined : { scale: 0.92 }}
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach documents or images"
              title="Add documents or images"
              className="flex min-h-10 min-w-10 shrink-0 items-center justify-center rounded-sm p-2 text-claude-muted-light transition-colors hover:bg-claude-surface2-light hover:text-claude-text-light dark:text-claude-muted-dark dark:hover:bg-claude-surface2-dark dark:hover:text-white aira-focus-ring"
            >
              <Paperclip className="h-4.5 w-4.5" />
            </motion.button>

            {/* Two-segment Chat / Agent Toggle */}
            <div className="flex items-center p-1 rounded-lg bg-claude-surface2-light dark:bg-claude-surface2-dark/80 border border-claude-border-light dark:border-claude-border-dark select-none" role="group" aria-label="Execution Mode">
              <button
                type="button"
                onClick={() => onWorkspaceModeChange('chat')}
                aria-pressed={workspaceMode === 'chat'}
                aria-label={compactViewport ? 'Chat mode' : undefined}
                className={`min-w-10 min-h-10 flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-[11px] font-semibold transition-colors duration-150 aira-focus-ring ${
                  workspaceMode === 'chat'
                    ? 'bg-aira-blue text-white aira-card-elev-1'
                    : 'text-claude-muted-light dark:text-claude-muted-dark hover:text-claude-text-light dark:hover:text-white'
                }`}
                title="Chat mode: Conversational reasoning, research, vision, and natural queries"
              >
                <MessageSquareText className="h-3.5 w-3.5" />
                <span className={compactViewport ? 'hidden' : 'inline-block'}>Chat</span>
              </button>
              <button
                type="button"
                data-testid="chat-mode-agent-btn"
                onClick={() => {
                  if (userTier === 'guest') {
                    onTriggerUpgrade?.('agent_requires_account');
                    return;
                  }
                  if (userTier === 'free') {
                    onTriggerUpgrade?.('agent_mode');
                    return;
                  }
                  onWorkspaceModeChange('agent');
                }}
                aria-pressed={workspaceMode === 'agent'}
                aria-label={compactViewport ? 'Agent mode' : undefined}
                className={`min-w-10 min-h-10 flex items-center gap-1.5 px-3 py-1.5 rounded-sm text-[11px] font-semibold transition-colors duration-150 aira-focus-ring ${
                  workspaceMode === 'agent'
                    ? 'bg-aira-blue text-white aira-card-elev-1'
                    : 'text-claude-muted-light dark:text-claude-muted-dark hover:text-claude-text-light dark:hover:text-white'
                }`}
                title={
                  userTier === 'guest' || userTier === 'free'
                    ? 'Agent mode: Upgrade to Plus/Pro to activate autonomous multi-step execution'
                    : 'Agent mode: Autonomous multi-step missions, builder workspace, and tool execution'
                }
              >
                <Bot className="h-3.5 w-3.5" />
                <span className={compactViewport ? 'hidden' : 'inline-block'}>Agent</span>
                {(userTier === 'guest' || userTier === 'free') && (
                  <span
                    data-testid="chat-mode-agent-locked"
                    className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-semibold bg-amber-500/15 text-amber-900 dark:text-amber-100"
                  >
                    <Lock className="w-2.5 h-2.5" />
                    <span className="max-[359px]:sr-only">PLUS</span>
                  </span>
                )}
              </button>
            </div>

            <div className="relative hidden sm:block">
              <button
                type="button"
                onClick={() => {
                  setShowStyleMenu(open => !open);
                  setShowModeMenu(false);
                }}
                aria-expanded={showStyleMenu}
                aria-label={compactViewport ? 'Response style' : undefined}
                className="flex min-h-10 items-center gap-1.5 rounded-sm px-2.5 py-1.5 text-[11px] font-medium text-claude-muted-light transition-colors hover:bg-claude-surface2-light dark:text-claude-muted-dark dark:hover:bg-claude-surface2-dark aira-focus-ring"
              >
                <SlidersHorizontal className="h-4 w-4" />
                <span className={compactViewport ? 'hidden' : 'inline-block'}>{styleMode}</span>
                <ChevronDown className="h-3.5 w-3.5" />
              </button>

              <AnimatePresence>
                {showStyleMenu && (
                  <motion.div
                    initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.98 }}
                    className="absolute bottom-10 left-0 z-50 w-[240px] rounded-xl border border-claude-border-light bg-white/95 p-2 aira-card-elev-2 backdrop-blur-xl dark:border-claude-border-dark dark:bg-stone-900/95"
                  >
                    {STYLE_OPTIONS.map(style => {
                      const selected = style.id === styleMode;
                      return (
                        <button
                          key={style.id}
                          type="button"
                          onClick={() => {
                            setStyleMode(style.id);
                            setShowStyleMenu(false);
                          }}
                          className="flex w-full items-center justify-between gap-3.5 rounded-lg px-3.5 py-2.5 text-left hover:bg-claude-surface2-light dark:hover:bg-claude-surface2-dark aira-focus-ring"
                        >
                          <span>
                            <span className="block text-sm font-semibold text-claude-text-light dark:text-white">{style.id}</span>
                            <span className="block text-[10px] text-claude-muted-light dark:text-claude-muted-dark">{style.hint}</span>
                          </span>
                          {selected && <Check className="h-4 w-4 text-claude-accentInk" />}
                        </button>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>

          <div className="aira-v3-composer-trailing">
        <div className="aira-v3-composer-model">
          <ModelSelector
            currentModel={currentModel}
            onSelectModel={onSelectModel}
            extendedThinking={extendedThinking}
            onToggleThinking={onToggleThinking}
            userTier={userTier}
            onTriggerUpgrade={onTriggerUpgrade}
          />
        </div>
          <motion.button
            type="button"
            onClick={handleSubmit}
            disabled={!canSubmit}
            aria-label={isLoading ? 'Aira is responding' : 'Send message'}
            whileTap={canSubmit && !reducedMotion ? { scale: 0.9 } : undefined}
            title={isLoading ? 'Aira is responding' : 'Send message (Enter)'}
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-sm transition-colors aira-focus-ring ${
              canSubmit
                ? 'gradient-terracotta-btn text-claude-onAccent aira-card-elev-1'
                : 'bg-claude-surface2-light text-claude-muted-light/40 dark:bg-claude-surface2-dark dark:text-claude-muted-dark/40'
            }`}
          >
            {isLoading ? <LoaderCircle className="h-4.5 w-4.5 animate-spin" /> : <ArrowUp className="h-4.5 w-4.5 stroke-[2.2]" />}
          </motion.button>
          </div>
        </div>
      </motion.div>

      <div className="mt-2 sm:mt-4 text-center text-[11px] sm:text-sm text-claude-muted-light dark:text-claude-muted-dark">
        Aira can make mistakes. Verify important information.
      </div>
    </div>
  );
};
