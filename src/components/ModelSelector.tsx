import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Brain, Check, ChevronDown, Gauge, Zap, Lock, X, Maximize2 } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import type { ModelId } from '../types';
import { AVAILABLE_MODELS } from '../utils/constants';
import type { PlanTier } from '../types/commercial-types';
import { isModelAllowedForTier } from '../types/commercial-types';

const MOBILE_BREAKPOINT = 639;

interface ModelSelectorProps {
  currentModel: ModelId;
  onSelectModel: (model: ModelId) => void;
  extendedThinking: boolean;
  onToggleThinking: (enabled: boolean) => void;
  userTier?: PlanTier;
  onTriggerUpgrade?: (trigger: string) => void;
}

const getRequiredTierForModel = (modelId: string): 'free' | 'plus' | 'pro' => {
  if (isModelAllowedForTier(modelId, 'guest') || isModelAllowedForTier(modelId, 'free')) {
    return 'free';
  }
  if (isModelAllowedForTier(modelId, 'plus')) {
    return 'plus';
  }
  return 'pro';
};

export const resolveModelUpgradeTrigger = (modelId: string, currentTier: PlanTier = 'guest'): string | null => {
  if (isModelAllowedForTier(modelId, currentTier)) {
    return null;
  }
  const reqTier = getRequiredTierForModel(modelId);
  if (currentTier === 'guest') {
    if (reqTier === 'free') return 'model_requires_account';
    if (reqTier === 'plus') return 'free_to_plus_model';
    return 'pro_model';
  }
  if (currentTier === 'free') {
    if (reqTier === 'plus') return 'free_to_plus_model';
    return 'pro_model';
  }
  if (currentTier === 'plus') {
    return 'plus_to_pro_model';
  }
  return null;
};

const modelGlyph = (name: string) => {
  if (name.includes('Fast')) return Zap;
  if (name.includes('Deep') || name.includes('Nemotron')) return Brain;
  return Gauge;
};

export const ModelSelector: React.FC<ModelSelectorProps> = ({
  currentModel,
  onSelectModel,
  extendedThinking,
  onToggleThinking,
  userTier = 'guest',
  onTriggerUpgrade,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [activeRow, setActiveRow] = useState(currentModel);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuBounds, setMenuBounds] = useState<{
    left: number; top: number; width: number; maxHeight: number;
  } | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const reducedMotion = useReducedMotion();
  const activeModelInfo = AVAILABLE_MODELS.find(model => model.id === currentModel) || AVAILABLE_MODELS[0];
  const ActiveIcon = modelGlyph(activeModelInfo.name);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT}px)`);
    const onChange = () => setIsMobileViewport(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) {
      setMenuBounds(null);
      return;
    }
    const placeMenu = () => {
      const anchor = containerRef.current?.getBoundingClientRect();
      if (!anchor) return;
      const viewport = window.visualViewport;
      const leftEdge = (viewport?.offsetLeft || 0) + 12;
      const topEdge = (viewport?.offsetTop || 0) + 12;
      const rightEdge = leftEdge + (viewport?.width || window.innerWidth) - 24;
      const bottomEdge = topEdge + (viewport?.height || window.innerHeight) - 24;
      // Responsive width cap: shrink below 380px when viewport is narrow.
        const availableWidth = rightEdge - leftEdge;
        // Subtract border (2px) + padding (16px) to prevent content overflow.
        const cssBoxOverhead = 18;
        const width = Math.max(0, Math.min(380, Math.max(260, availableWidth - cssBoxOverhead)));
      const spaceBelow = Math.max(0, bottomEdge - anchor.bottom - 8);
      const spaceAbove = Math.max(0, anchor.top - topEdge - 8);
      // The selector lives in the bottom composer. Prefer opening upward
      // when the lower viewport would clip model and thinking controls.
      const openAbove = spaceBelow < 240 && spaceAbove > spaceBelow;
      // A resize can temporarily leave the composer trigger outside the visual
      // viewport. Never size the portaled menu beyond the viewport itself.
      const viewportHeight = Math.max(0, bottomEdge - topEdge);
      // Ensure a minimum height so the deep-reasoning switch stays visible even in tight space.
      const minHeight = 280;
      // Ensure the popover never shrinks below minHeight so controls stay visible.
      const maxHeight = Math.max(minHeight, Math.min(420, viewportHeight), openAbove ? spaceAbove : spaceBelow);
      const desiredTop = openAbove ? anchor.top - 8 - maxHeight : anchor.bottom + 8;
      const top = Math.max(topEdge, Math.min(desiredTop, bottomEdge - maxHeight));
      setMenuBounds({
        left: Math.max(leftEdge, Math.min(anchor.left, rightEdge - width)),
        top, width, maxHeight,
      });
    };
    placeMenu();
    window.addEventListener('resize', placeMenu);
    window.visualViewport?.addEventListener('resize', placeMenu);
    window.visualViewport?.addEventListener('scroll', placeMenu);
    return () => {
      window.removeEventListener('resize', placeMenu);
      window.visualViewport?.removeEventListener('resize', placeMenu);
      window.visualViewport?.removeEventListener('scroll', placeMenu);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointer = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node) &&
          !menuRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
        (containerRef.current?.querySelector('button') as HTMLButtonElement | null)?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [isOpen]);

  const selectModel = (model: (typeof AVAILABLE_MODELS)[number]) => {
    onSelectModel(model.id);
    if (!model.supportsThinking && extendedThinking) onToggleThinking(false);
    setIsOpen(false);
    (containerRef.current?.querySelector('button') as HTMLButtonElement | null)?.focus();
  };

  const revealOption = (option: HTMLButtonElement) => {
    const listbox = option.closest<HTMLDivElement>('[role="listbox"]');
    const listboxStyle = listbox ? getComputedStyle(listbox) : null;
    const scrollable =
      listbox && listboxStyle && (listboxStyle.overflowY === 'auto' || listboxStyle.overflowY === 'scroll')
        ? listbox
        : menuRef.current;
    if (!scrollable) return;
    const bounds = scrollable.getBoundingClientRect();
    const row = option.getBoundingClientRect();
    const top = bounds.top + scrollable.clientTop + 8;
    const bottom = bounds.top + scrollable.clientTop + scrollable.clientHeight - 8;
    if (row.top < top) scrollable.scrollTop += row.top - top;
    else if (row.bottom > bottom) scrollable.scrollTop += row.bottom - bottom;
  };

  return (
    <div className="relative z-50 inline-block min-w-0 max-w-full max-w-[176px] sm:col-span-2 sm:row-start-2 sm:w-full" ref={containerRef}>
      <motion.button
        type="button"
        data-testid="model-selector-button"
        onClick={() => setIsOpen(open => !open)}
        whileTap={reducedMotion ? undefined : { scale: 0.98 }}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setIsOpen(true);
            requestAnimationFrame(() => {
              const options = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]');
              const option = event.key === 'ArrowUp' ? options?.[options.length - 1] : options?.[0];
              option?.focus({ preventScroll: true });
            });
          }
        }}
        className="group flex min-h-10 min-w-0 max-w-full items-center gap-1 sm:gap-2 rounded-xl px-1.5 sm:px-2.5 py-1.5 text-left transition-colors hover:bg-claude-surface2-light dark:hover:bg-claude-surface2-dark aira-focus-ring"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm bg-claude-terracotta/10 text-claude-accentInk">
          <ActiveIcon className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0">
          <span className="flex items-center gap-1.5">
            <span className="block max-w-[120px] min-[375px]:max-w-[160px] sm:max-w-[220px] truncate text-[12px] sm:text-[13px] font-semibold text-claude-text-light dark:text-white">{activeModelInfo.name}</span>
            {extendedThinking && activeModelInfo.supportsThinking && <Brain className="h-3.5 w-3.5 text-claude-accentInk" />}
          </span>
          <span className="hidden text-[10px] font-medium text-claude-muted-light sm:block dark:text-claude-muted-dark">
            {activeModelInfo.badge || 'Aira'} · {activeModelInfo.contextWindow}
          </span>
        </span>
        <motion.span
          animate={reducedMotion ? undefined : { rotate: isOpen ? 180 : 0 }}
          transition={{ type: 'spring', stiffness: 360, damping: 28 }}
          className="ml-0.5 text-claude-muted-light dark:text-claude-muted-dark"
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </motion.span>
      </motion.button>

      {isMobileViewport ? (
        <AnimatePresence>
          {isOpen && (
            <motion.div
              ref={menuRef}
              data-testid="model-menu"
              initial={reducedMotion ? { opacity: 0 } : { y: '100%' }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ y: '100%' }}
              transition={reducedMotion ? { duration: 0.12 } : { type: 'spring', stiffness: 400, damping: 30 }}
              className="fixed left-0 bottom-0 right-0 z-[200] bg-claude-surface-light dark:bg-claude-surface-dark border-t border-claude-border-light dark:border-claude-border-dark shadow-2xl overflow-y-auto max-h-[85vh] overscroll-contain aira-card-elev-3 pb-2"
              style={{ backgroundColor: 'var(--bg-main)' }}
            >
              <div className="flex justify-center py-2">
                <div className="w-8 h-1.5 rounded-full bg-claude-border-light dark:bg-claude-border-dark" />
              </div>
              <div className="px-4 py-3 border-b border-claude-border-light dark:border-claude-border-dark">
                <div className="text-xs font-semibold text-claude-muted-light dark:text-claude-muted-dark">Aira intelligence</div>
                <div className="mt-0.5 text-[13px] font-medium text-claude-text-light dark:text-white">Choose the engine for this task</div>
              </div>
              <div role="listbox" aria-label="Available Aira models" className="space-y-1 max-h-[70vh] overflow-y-auto overscroll-contain">
                {AVAILABLE_MODELS.map(model => {
                  const selected = model.id === currentModel;
                  const focused = model.id === activeRow;
                  const Icon = modelGlyph(model.name);
                  const requiredTier = getRequiredTierForModel(model.id);
                  const isAllowed = userTier === 'pro' || isModelAllowedForTier(model.id, userTier || 'guest');

                  return (
                    <button
                      key={model.id}
                      type="button"
                      role="option"
                      data-testid={`model-option-${model.id}`}
                      aria-selected={selected}
                      onKeyDown={event => {
                        const options = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') || []);
                        const index = options.indexOf(event.currentTarget);
                        const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
                          : event.key === 'ArrowDown' ? (index + 1) % options.length
                          : event.key === 'ArrowUp' ? (index + options.length - 1) % options.length : -1;
                        if (next >= 0) {
                          event.preventDefault();
                          options[next]?.focus();
                        }
                      }}
                      onMouseEnter={() => setActiveRow(model.id)}
                      onFocus={event => {
                        setActiveRow(model.id);
                        revealOption(event.currentTarget);
                      }}
                      onClick={() => {
                        if (!isAllowed) {
                          setIsOpen(false);
                          const trigger = resolveModelUpgradeTrigger(model.id, userTier);
                          if (trigger) onTriggerUpgrade?.(trigger);
                          return;
                        }
                        selectModel(model);
                      }}
                      className={`relative isolate flex w-full items-start gap-3 rounded-md px-4 py-3 text-left outline-none aira-focus-ring ${
                        !isAllowed ? 'opacity-85 hover:opacity-100' : ''
                      }`}
                    >
                      {(focused || selected) && (
                        <motion.span
                          layoutId="aira-model-row"
                          className={`absolute inset-0 -z-10 rounded-md border ${
                            selected
                              ? 'border-claude-terracotta/20 bg-claude-terracotta/[0.07]'
                              : 'border-transparent bg-claude-surface2-light dark:bg-claude-surface2-dark'
                          }`}
                          transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 430, damping: 35 }}
                        />
                      )}
                      <span className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                        selected
                          ? 'bg-claude-terracotta text-claude-onAccent'
                          : !isAllowed
                          ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                          : 'bg-claude-surface2-light text-claude-muted-light dark:bg-claude-surface2-dark dark:text-claude-muted-dark'
                      }`}>
                        {!isAllowed ? <Lock className="h-5 w-5 text-amber-500" /> : <Icon className="h-5 w-5" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-[14px] font-semibold text-claude-text-light dark:text-white">{model.name}</span>
                          {model.badge && (
                            <span className="shrink-0 rounded-md bg-claude-surface2-light px-2 py-0.5 text-xs font-medium text-claude-muted-light dark:bg-claude-surface2-dark dark:text-claude-muted-dark">
                              {model.badge}
                            </span>
                          )}
                          {!isAllowed && (
                            <span
                              data-testid={`model-locked-${model.id}`}
                              className="shrink-0 flex items-center gap-1 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 px-2 py-0.5 text-xs font-medium"
                            >
                              <Lock className="w-3 h-3 shrink-0" />
                              <span>{requiredTier.toUpperCase()}</span>
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-relaxed text-claude-muted-light dark:text-claude-muted-dark max-w-full break-words whitespace-normal">{model.description}</span>
                        <span className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-claude-muted-light/80 dark:text-claude-muted-dark/80">
                          <span>{model.contextWindow}</span>
                          {model.supportsThinking && <><span>•</span><span>Deep reasoning</span></>}
                        </span>
                      </span>
                      {selected ? (
                        <Check className="mt-1 h-5 w-5 shrink-0 text-claude-accentInk" />
                      ) : !isAllowed ? (
                        <span className="mt-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                          {userTier === 'guest' && getRequiredTierForModel(model.id) === 'free' ? 'Sign In' : getRequiredTierForModel(model.id) === 'pro' ? 'Pro' : 'Plus'}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 border-t border-claude-border-light pt-4 dark:border-claude-border-dark">
                <button
                  type="button"
                  role="switch"
                  aria-checked={extendedThinking && activeModelInfo.supportsThinking}
                  disabled={!activeModelInfo.supportsThinking}
                  onClick={() => activeModelInfo.supportsThinking && onToggleThinking(!extendedThinking)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3.5 text-left transition-colors hover:bg-claude-surface2-light disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-claude-surface2-dark aira-focus-ring"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-claude-terracotta/10 text-claude-accentInk">
                      <Brain className="h-5 w-5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[13px] font-semibold text-claude-text-light dark:text-white">Deep reasoning</span>
                      <span className="block truncate text-[10px] text-claude-muted-light dark:text-claude-muted-dark">
                        {activeModelInfo.supportsThinking ? 'Use more compute for complex work' : 'Not available for this model'}
                      </span>
                    </span>
                  </span>
                  <span className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${
                    extendedThinking && activeModelInfo.supportsThinking ? 'bg-claude-terracotta' : 'bg-claude-border-light dark:bg-stone-700'
                  }`}>
                    <motion.span
                      className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white aira-card-elev-1"
                      animate={{ x: extendedThinking && activeModelInfo.supportsThinking ? 16 : 0 }}
                      transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 500, damping: 30 }}
                    />
                  </span>
                </button>
              </div>
              <div className="h-8" />
            </motion.div>
          )}
        </AnimatePresence>
      ) : (
        createPortal(<AnimatePresence>
          {isOpen && menuBounds && (
            <motion.div
              ref={menuRef}
              data-testid="model-menu"
              style={{ ...menuBounds, backgroundColor: 'var(--bg-main)', transformOrigin: 'top left' }}
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 5, scale: 0.985 }}
              transition={reducedMotion ? { duration: 0.08 } : { type: 'spring', stiffness: 390, damping: 31 }}
              className="fixed z-[100] overflow-y-auto overscroll-contain rounded-xl border border-claude-border-light p-2 dark:border-claude-border-dark aira-card-elev-2"
            >
              <div className="flex items-center justify-between px-2.5 pb-2 pt-1.5">
                <div>
                  <div className="text-xs font-semibold text-claude-muted-light dark:text-claude-muted-dark">Aira intelligence</div>
                  <div className="mt-0.5 text-[12px] font-medium text-claude-text-light dark:text-white">Choose the engine for this task</div>
                </div>
                <span className="rounded-lg bg-claude-terracotta/10 p-1.5 text-claude-accentInk">
                  <Gauge className="h-4 w-4" />
                </span>
              </div>

              <div role="listbox" aria-label="Available Aira models" className="space-y-1">
                {AVAILABLE_MODELS.map(model => {
                  const selected = model.id === currentModel;
                  const focused = model.id === activeRow;
                  const Icon = modelGlyph(model.name);
                  const requiredTier = getRequiredTierForModel(model.id);
                  const isAllowed = userTier === 'pro' || isModelAllowedForTier(model.id, userTier || 'guest');

                  return (
                    <button
                      key={model.id}
                      type="button"
                      role="option"
                      data-testid={`model-option-${model.id}`}
                      aria-selected={selected}
                      onKeyDown={event => {
                        const options = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') || []);
                        const index = options.indexOf(event.currentTarget);
                        const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
                          : event.key === 'ArrowDown' ? (index + 1) % options.length
                          : event.key === 'ArrowUp' ? (index + options.length - 1) % options.length : -1;
                        if (next >= 0) {
                          event.preventDefault();
                          options[next]?.focus();
                        }
                      }}
                      onMouseEnter={() => setActiveRow(model.id)}
                      onFocus={event => {
                        setActiveRow(model.id);
                        revealOption(event.currentTarget);
                      }}
                      onClick={() => {
                        if (!isAllowed) {
                          setIsOpen(false);
                          const trigger = resolveModelUpgradeTrigger(model.id, userTier);
                          if (trigger) onTriggerUpgrade?.(trigger);
                          return;
                        }
                        selectModel(model);
                      }}
                      className={`relative isolate flex w-full items-start gap-3 rounded-md px-3 py-2.5 text-left outline-none aira-focus-ring ${
                        !isAllowed ? 'opacity-85 hover:opacity-100' : ''
                      }`}
                    >
                      {(focused || selected) && (
                        <motion.span
                          layoutId="aira-model-row"
                          className={`absolute inset-0 -z-10 rounded-md border ${
                            selected
                              ? 'border-claude-terracotta/20 bg-claude-terracotta/[0.07]'
                              : 'border-transparent bg-claude-surface2-light dark:bg-claude-surface2-dark'
                          }`}
                          transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 430, damping: 35 }}
                        />
                      )}
                      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${
                        selected
                          ? 'bg-claude-terracotta text-claude-onAccent'
                          : !isAllowed
                          ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                          : 'bg-claude-surface2-light text-claude-muted-light dark:bg-claude-surface2-dark dark:text-claude-muted-dark'
                      }`}>
                        {!isAllowed ? <Lock className="h-4 w-4 text-amber-500" /> : <Icon className="h-4 w-4" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-[13px] font-semibold text-claude-text-light dark:text-white">{model.name}</span>
                          {model.badge && (
                            <span className="shrink-0 rounded-md bg-claude-surface2-light px-1.5 py-0.5 text-xs font-medium text-claude-muted-light dark:bg-claude-surface2-dark dark:text-claude-muted-dark">
                              {model.badge}
                            </span>
                          )}
                          {!isAllowed && (
                            <span
                              data-testid={`model-locked-${model.id}`}
                              className="shrink-0 flex items-center gap-1 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 px-1.5 py-0.5 text-xs font-medium"
                            >
                              <Lock className="w-2.5 h-2.5 shrink-0" />
                              <span>{requiredTier.toUpperCase()}</span>
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-relaxed text-claude-muted-light dark:text-claude-muted-dark max-w-full break-words whitespace-normal">{model.description}</span>
                        <span className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-claude-muted-light/80 dark:text-claude-muted-dark/80">
                          <span>{model.contextWindow}</span>
                          {model.supportsThinking && <><span>•</span><span>Deep reasoning</span></>}
                        </span>
                      </span>
                      {selected ? (
                        <Check className="mt-1 h-4 w-4 shrink-0 text-claude-accentInk" />
                      ) : !isAllowed ? (
                        <span className="mt-1 text-[10px] font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                          {userTier === 'guest' && getRequiredTierForModel(model.id) === 'free' ? 'Sign In' : getRequiredTierForModel(model.id) === 'pro' ? 'Pro' : 'Plus'}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="mt-2 border-t border-claude-border-light pt-2 dark:border-claude-border-dark">
                <button
                  type="button"
                  role="switch"
                  aria-checked={extendedThinking && activeModelInfo.supportsThinking}
                  disabled={!activeModelInfo.supportsThinking}
                  onClick={() => activeModelInfo.supportsThinking && onToggleThinking(!extendedThinking)}
                  className="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2.5 text-left transition-colors hover:bg-claude-surface2-light disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-claude-surface2-dark aira-focus-ring"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-claude-terracotta/10 text-claude-accentInk">
                      <Brain className="h-4 w-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[12px] font-semibold text-claude-text-light dark:text-white">Deep reasoning</span>
                      <span className="block truncate text-[10px] text-claude-muted-light dark:text-claude-muted-dark">
                        {activeModelInfo.supportsThinking ? 'Use more compute for complex work' : 'Not available for this model'}
                      </span>
                    </span>
                  </span>
                  <span className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${
                    extendedThinking && activeModelInfo.supportsThinking ? 'bg-claude-terracotta' : 'bg-claude-border-light dark:bg-stone-700'
                  }`}>
                    <motion.span
                      className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white aira-card-elev-1"
                      animate={{ x: extendedThinking && activeModelInfo.supportsThinking ? 16 : 0 }}
                      transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 500, damping: 30 }}
                    />
                  </span>
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>, document.body)
      )}
    </div>
  );
};
