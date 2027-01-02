import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  Plus,
  FolderGit2,
  Bot,
  ChevronRight,
  ChevronLeft,
  Settings,
  Search,
  ChevronDown,
  PanelLeftClose,
  Sun,
  Moon,
  Laptop,
  MessageSquareText,
  ShieldCheck,
} from 'lucide-react';
import { motion, AnimatePresence, Variants } from 'framer-motion';
import type { Conversation, Project, AppSettings, WorkspaceMode } from '../types';
import { AiraMark } from './AiraMark';
import { ConversationActionsDropdown } from './ConversationActionsDropdown';
import { AccountMenuDropdown } from './AccountMenuDropdown';
import { neonAuth, NeonUser } from '../lib/neonAuth';
import type { PlanTier } from '../types/commercial-types';
import type { EntitlementResolutionState } from '../lib/accountBillingTruth';

interface SidebarProps {
  conversations: Conversation[];
  activeChatId: string;
  onSelectChat: (id: string) => void;
  onNewChat: () => void;
  onDeleteChat: (id: string) => void;
  onRenameChat: (id: string, newTitle: string) => void;
  onToggleBookmark?: (id: string) => void;
  onToggleStar?: (id: string) => void;
  onDuplicateChat: (id: string) => void;
  onShareChat: (id: string) => void | Promise<void>;
  projects: Project[];
  activeProjectId?: string;
  onOpenProjects: () => void;
  onOpenSettings: (tab?: string) => void;
  onOpenAuth?: () => void;
  onOpenSearch: (query?: string) => void;
  isOpen: boolean;
  onToggleOpen: () => void;
  onClose?: () => void;
  settings: AppSettings;
  onUpdateSettings: (settings: Partial<AppSettings>) => void;
  workspaceMode: WorkspaceMode;
  onSelectWorkspace: (mode: WorkspaceMode) => void;
  onOpenVisionStudio?: () => void;
  onOpenPricing?: () => void;
  onOpenBilling?: () => void;
  onOpenHelpCenter?: () => void;
  onOpenPrivacyCenter?: () => void;
  onOpenReleaseNotes?: () => void;
  onOpenDownloadApps?: () => void;
  onOpenShortcuts?: () => void;
  onOpenLegalViewer?: (doc: 'terms' | 'privacy') => void;
  onOpenReportBug?: () => void;
  userTier?: PlanTier;
  entitlementState?: EntitlementResolutionState;
  onOpenWhatsNew?: () => void;
  onRestartOnboarding?: () => void;
  onOpenMotionStudio?: () => void;
  unreadAnnouncementsCount?: number;
}

const ThemeToggle = ({ theme, onChange, vertical = false }: { theme: 'light' | 'dark' | 'system', onChange: (theme: 'light' | 'dark' | 'system') => void, vertical?: boolean }) => {
  const options = [
    { id: 'light', icon: Sun },
    { id: 'system', icon: Laptop },
    { id: 'dark', icon: Moon },
  ] as const;

  return (
    <div className={`flex items-center gap-0.5 bg-claude-surface-light dark:bg-claude-surface-dark rounded-md border border-claude-border-light dark:border-claude-border-dark relative ${vertical ? 'flex-col p-0' : 'p-1 overflow-hidden'}`}>
      {options.map(({ id, icon: Icon }) => (
        <button
          key={id}
          type="button"
          aria-label={`Use ${id} theme`}
          aria-pressed={theme === id}
          data-rail-item={vertical ? 'true' : undefined}
          onClick={() => onChange(id)}
          className={`relative min-h-10 min-w-10 p-2 rounded-sm flex items-center justify-center transition-colors duration-200 aira-focus-ring ${
            theme === id
              ? 'text-claude-onAccent'
              : 'text-claude-muted-light dark:text-claude-muted-dark hover:text-claude-text-light dark:hover:text-white'
          }`}
          title={id.charAt(0).toUpperCase() + id.slice(1)}
        >
          {theme === id && (
            <motion.div
              layoutId="theme-active-pill"
              className="absolute inset-0 bg-claude-terracotta-hover rounded-sm"
              transition={{ type: "spring", stiffness: 400, damping: 25 }}
            />
          )}
          <Icon className="w-4 h-4 relative z-10" />
        </button>
      ))}
    </div>
  );
};

export const Sidebar: React.FC<SidebarProps> = ({
  conversations,
  activeChatId,
  onSelectChat,
  onNewChat,
  onDeleteChat,
  onRenameChat,
  onToggleBookmark,
  onToggleStar,
  onDuplicateChat,
  onShareChat,
  projects,
  activeProjectId,
  onOpenProjects,
  onOpenSettings,
  onOpenAuth,
  onOpenSearch,
  isOpen,
  onToggleOpen,
  onClose,
  settings,
  onUpdateSettings,
  workspaceMode: _workspaceMode,
  onSelectWorkspace,
  onOpenVisionStudio: _onOpenVisionStudio,
  onOpenPricing,
  onOpenBilling,
  onOpenHelpCenter,
  onOpenPrivacyCenter,
  onOpenReleaseNotes,
  onOpenDownloadApps,
  onOpenShortcuts,
  onOpenLegalViewer,
  onOpenReportBug,
  userTier = 'free',
  entitlementState = 'verified',
  onOpenWhatsNew,
  onRestartOnboarding,
  onOpenMotionStudio,
  unreadAnnouncementsCount,
}) => {
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [neonUser, setNeonUser] = useState<NeonUser | null>(() => neonAuth.getCurrentUser());
  const drawerRef = useRef<HTMLElement>(null);

  const prefersReducedMotion = useMemo(() => {
    return typeof window !== 'undefined' && Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }, []);

  const handleClose = useCallback(() => {
    if (onClose) {
      onClose();
    } else {
      onToggleOpen();
    }
  }, [onClose, onToggleOpen]);

  useEffect(() => {
    return neonAuth.onAuthStateChange((user) => setNeonUser(user));
  }, []);

  const [isMobileDrawer, setIsMobileDrawer] = useState(() =>
    typeof window !== 'undefined' && window.innerWidth < 1280
  );

  useEffect(() => {
    const query = window.matchMedia('(max-width: 1279px)');
    const onChange = () => setIsMobileDrawer(query.matches);
    onChange();
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const [isCollapsed, setIsCollapsed] = useState(false);

  // Collapsed rail only applies on desktop; on mobile the drawer is always full-width.
  const effectiveCollapsed = isMobileDrawer ? false : isCollapsed;

  const isDesktop = !isMobileDrawer;
  // Keep a predictable icon rail; no hover-driven layout shifts.
  const compactRail = isDesktop && effectiveCollapsed;

  // Modal only on smaller screens. Keep keyboard focus inside the temporary
  // navigation and restore focus to the opener when the drawer closes.
  useEffect(() => {
    if (!isOpen || !isMobileDrawer) return;
    const opener = document.activeElement as HTMLElement | null;
    const drawer = drawerRef.current;
    const focusableSelector = [
      'button:not([disabled]):not([tabindex="-1"])',
      'a[href]:not([tabindex="-1"])',
      'input:not([disabled]):not([tabindex="-1"])',
      'select:not([disabled]):not([tabindex="-1"])',
      'textarea:not([disabled]):not([tabindex="-1"])',
      '[tabindex]:not([tabindex="-1"])',
    ].join(', ');

    drawer?.querySelector<HTMLButtonElement>('[aria-label="Close sidebar navigation"]')
      ?.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        handleClose();
        return;
      }
      if (event.key !== 'Tab' || !drawer) return;
      const focusable = Array.from(drawer.querySelectorAll<HTMLElement>(focusableSelector))
        .filter(element => element.getClientRects().length > 0 && element.getAttribute('aria-hidden') !== 'true');
      if (!focusable.length) {
        event.preventDefault();
        drawer.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const current = document.activeElement;
      if (!drawer.contains(current)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && current === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && current === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      // When the opener was unmounted (e.g. trigger button remounted during close),
      // fall back to finding it by aria-label so focus is still restored.
      const target = opener?.isConnected ? opener : document.querySelector<HTMLElement>('button[aria-label="Open sidebar navigation"]');
      if (target && !drawer?.contains(target)) {
        target.focus({ preventScroll: true });
      }
    };
  }, [isOpen, isMobileDrawer, handleClose]);
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [starredExpanded, setStarredExpanded] = useState(true);

  const [now] = useState(() => Date.now());

  const { starred, grouped } = useMemo(() => {
    const filtered = conversations.filter(c => c.title.toLowerCase().includes(searchQuery.toLowerCase()));
    const oneDay = 24 * 60 * 60 * 1000;
    const sevenDays = 7 * oneDay;
    const starredList = filtered.filter(c => c.isPinned);
    const unstarred = filtered.filter(c => !c.isPinned);
    const today: Conversation[] = [];
    const yesterday: Conversation[] = [];
    const previous7Days: Conversation[] = [];
    const older: Conversation[] = [];

    unstarred.forEach(c => {
      const diff = now - c.updatedAt;
      if (diff < oneDay) today.push(c);
      else if (diff < 2 * oneDay) yesterday.push(c);
      else if (diff < sevenDays) previous7Days.push(c);
      else older.push(c);
    });

    return {
      starred: starredList,
      grouped: [
        { title: 'Today', list: today },
        { title: 'Yesterday', list: yesterday },
        { title: 'Previous 7 days', list: previous7Days },
        { title: 'Older', list: older },
      ].filter(g => g.list.length > 0),
    };
  }, [conversations, searchQuery, now]);

  const handleStartRename = (c: Conversation) => {
    setEditingChatId(c.id);
    setEditTitle(c.title);
  };

  const handleSaveRename = (id: string) => {
    if (editTitle.trim()) onRenameChat(id, editTitle.trim());
    setEditingChatId(null);
  };

  const handleSelectChatMobile = (id: string) => {
    onSelectChat(id);
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      handleClose();
    }
  };

  const handleNewChatMobile = () => {
    onSelectWorkspace('chat');
    onNewChat();
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      handleClose();
    }
  };

  // Conversation selection is a native button. Action menus and rename inputs are
  // siblings, so keyboard focus never enters nested interactive controls.
  const collapsedItemVariants: Variants = { hidden: { opacity: 0 }, show: { opacity: 1 } };
  const expandedItemVariants: Variants = {
    hidden: { opacity: 0, x: -10 },
    show: { opacity: 1, x: 0, transition: { type: "spring", stiffness: 300, damping: 24 } },
  };
  const collapsedListVariants: Variants = { hidden: { opacity: 0 }, show: { opacity: 1 } };
  const expandedListVariants: Variants = {
    hidden: { opacity: 0 },
    show: { opacity: 1, transition: { staggerChildren: 0.05 } },
  };
  // In collapsed rail mode (or under reduced motion) items land at final geometry
  // immediately: no x-translation and no stagger, so each [data-rail-item] is
  // centered and fully inside the 72px rail as soon as the drawer reports 72px.
  const useCollapsed = prefersReducedMotion || effectiveCollapsed;
  const renderChatItem = (c: Conversation) => (
    <motion.div
      variants={useCollapsed ? collapsedItemVariants : expandedItemVariants}
      key={c.id}
      className={`group relative flex items-center rounded-xl ${compactRail ? 'px-0' : 'px-2'} py-1 transition-colors duration-150 ${activeChatId === c.id ? 'text-claude-text-light dark:text-white' : 'text-claude-muted-light dark:text-claude-muted-dark hover:bg-claude-surface2-light dark:hover:bg-claude-surface2-dark hover:text-claude-text-light dark:hover:text-white'}`}
    >
      {activeChatId === c.id && (
        <motion.div
          layoutId="active-chat-indicator"
          className="absolute inset-0 z-0 rounded-xl border border-claude-border-light bg-claude-surface2-light dark:border-claude-border-dark dark:bg-claude-surface2-dark"
          transition={{ type: 'spring', stiffness: 400, damping: 30 }}
          aria-hidden="true"
        />
      )}
      <div className="relative z-10 flex w-full min-w-0 items-center">
        {editingChatId === c.id && !compactRail ? (
          <div className="flex min-w-0 flex-1 items-center gap-3 px-2">
            <MessageSquareText className="h-4.5 w-4.5 shrink-0 opacity-70" aria-hidden="true" />
            <input
              autoFocus
              aria-label={`Rename conversation: ${c.title}`}
              value={editTitle}
              onChange={event => setEditTitle(event.target.value)}
              onBlur={() => handleSaveRename(c.id)}
              onKeyDown={event => {
                if (event.key === 'Enter') handleSaveRename(c.id);
                if (event.key === 'Escape') setEditingChatId(null);
              }}
              className="min-w-0 flex-1 border-b border-claude-terracotta bg-transparent text-[13px] font-medium focus-visible:outline-offset-2"
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => handleSelectChatMobile(c.id)}
            aria-current={activeChatId === c.id ? 'page' : undefined}
            aria-label={`Open conversation: ${c.title}`}
            title={compactRail ? c.title : undefined}
            data-rail-item={compactRail ? 'true' : undefined}
            className={`flex min-h-11 min-w-0 flex-1 items-center rounded-md px-2 text-left transition-colors aira-focus-ring ${isDesktop && effectiveCollapsed ? 'justify-center' : 'text-sm font-medium tracking-tight'}`}
          >
            <MessageSquareText className={`${compactRail ? '' : 'mr-2.5'} h-4.5 w-4.5 shrink-0 opacity-70`} aria-hidden="true" />
            {(!isDesktop || !effectiveCollapsed) && <span className="min-w-0 flex-1 truncate">{c.title}</span>}
          </button>
        )}
        {!compactRail && <ConversationActionsDropdown
          conversationId={c.id}
          isPinned={c.isPinned}
          visible={activeChatId === c.id}
          onToggleBookmark={() => (onToggleBookmark || onToggleStar || (() => {}))(c.id)}
          onToggleStar={() => (onToggleBookmark || onToggleStar || (() => {}))(c.id)}
          onRename={() => handleStartRename(c)}
          onDuplicate={() => onDuplicateChat(c.id)}
          onShare={() => onShareChat(c.id)}
          onDelete={() => onDeleteChat(c.id)}
        />}
      </div>
    </motion.div>
  );

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="sidebar-backdrop"
          className="fixed inset-0 bg-stone-900/40 dark:bg-black/60 backdrop-blur-sm z-[55] xl:hidden"
          data-testid="sidebar-backdrop"
          aria-hidden="true"
          onClick={handleClose}
        />
      )}
      {isOpen && (
        <motion.aside
          key="sidebar-drawer"
          ref={drawerRef}
          data-testid="sidebar-drawer"
          role={isMobileDrawer ? 'dialog' : 'navigation'}
          aria-modal={isMobileDrawer ? true : undefined}
          tabIndex={isMobileDrawer ? -1 : undefined}
          aria-label="Workspace navigation"
          initial={{ x: -320, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: -320, opacity: 0, pointerEvents: 'none' }}
          transition={prefersReducedMotion ? { duration: 0 } : { type: "spring", stiffness: 320, damping: 32 }}
          style={{ pointerEvents: isOpen ? 'auto' : 'none' }}
          data-collapsed={compactRail ? 'true' : 'false'}
          className={`fixed inset-y-0 left-0 z-[10001] xl:relative xl:z-30 w-auto max-w-[min(240px,92vw)] md:max-w-[280px] xl:max-w-none ${compactRail ? 'xl:w-[72px]' : 'xl:w-[288px]'} h-[100dvh] min-h-0 overflow-hidden flex flex-col bg-claude-surface-light dark:bg-claude-surface-dark border-r border-claude-border-light dark:border-claude-border-dark select-none flex-shrink-0 aira-card-elev-3 xl:shadow-none aira-sidebar-shell transition-all duration-300 ease-in-out`}
        >
            <div className={`shrink-0 flex items-center ${compactRail ? 'flex-col gap-2 p-2' : 'p-6 pb-4 justify-between'}`}>
              <div className="flex items-center space-x-3 min-w-0">
                <AiraMark size="md" isAnimated={true} motionConcept="a" />
                {(!isDesktop || !effectiveCollapsed) && (
                  <div>
                    <div className="font-serif font-normal text-[28px] tracking-tight text-claude-text-light dark:text-claude-text-dark leading-none">Aira</div>
                  </div>
                )}
              </div>
              {isDesktop ? (
                <button
                  type="button"
                  aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                  aria-expanded={!isCollapsed}
                  data-rail-item={compactRail ? 'true' : undefined}
                  onClick={() => setIsCollapsed(!isCollapsed)}
                  className="min-h-12 min-w-12 flex items-center justify-center p-2.5 rounded-xl text-claude-muted-light dark:text-claude-muted-dark hover:bg-claude-surface-light dark:hover:bg-claude-surface-dark hover:text-claude-text-light dark:hover:text-claude-text-dark transition-colors aira-focus-ring"
                  title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                >
                  {effectiveCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
                </button>
              ) : (
                <button type="button" aria-label="Close sidebar navigation" onClick={handleClose} className="min-h-10 min-w-10 flex items-center justify-center p-2.5 rounded-xl text-claude-muted-light dark:text-claude-muted-dark hover:bg-claude-surface-light dark:hover:bg-claude-surface-dark hover:text-claude-text-light dark:hover:text-claude-text-dark transition-colors aira-focus-ring" title="Close sidebar">
                  <PanelLeftClose className="w-4.5 h-4.5" />
                </button>
              )}
            </div>

            <div className={`shrink-0 py-1.5 ${compactRail ? 'px-2' : 'px-3.5'}`}>
              <button onClick={handleNewChatMobile} aria-label={compactRail ? 'Start new chat' : undefined} title={compactRail ? 'Start new chat' : undefined} data-rail-item={compactRail ? 'true' : undefined} className={`w-full min-h-12 flex items-center px-4 py-3 rounded-xl bg-claude-terracotta-hover hover:bg-claude-terracotta text-claude-onAccent transition-colors active:scale-[0.99] group aira-focus-ring ${isDesktop && effectiveCollapsed ? 'justify-center' : 'justify-between'}`}>
                <div className="flex items-center space-x-3">
                  <Plus className="w-4.5 h-4.5" />
                  {(!isDesktop || !effectiveCollapsed) && <span>Start new chat</span>}
                </div>
                {(!isDesktop || !effectiveCollapsed) && <kbd className="text-[11px] font-mono px-1.5 py-0.5 rounded border border-current/20 bg-black/5">Ctrl N</kbd>}
              </button>
            </div>

          {/* Navigation, search and all conversation groups share one genuine touch-scroll surface. */}
          <div data-testid="sidebar-scroll-region" className="aira-sidebar-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain touch-pan-y">
          <div className={`pt-2 pb-1 space-y-1 ${compactRail ? 'px-2' : 'px-3.5'}`}>
            <button
              onClick={() => { onOpenProjects(); handleClose(); }}
              aria-label={compactRail ? 'Projects' : undefined}
              title={compactRail ? 'Projects' : undefined}
              data-rail-item={compactRail ? 'true' : undefined}
              className={`w-full min-h-12 flex items-center ${isDesktop && effectiveCollapsed ? 'justify-center' : 'justify-between'} px-4 py-3 rounded-xl text-sm font-semibold transition-colors duration-150 aira-focus-ring ${activeProjectId ? 'bg-claude-surface-light dark:bg-claude-surface-dark text-claude-text-light dark:text-white aira-card-elev-1 border border-claude-border-light dark:border-claude-border-dark' : 'text-claude-muted-light dark:text-claude-muted-dark hover:text-claude-text-light dark:hover:text-white hover:bg-claude-surface-light dark:hover:bg-claude-surface-dark border border-transparent'}`}
            >
              <span className="flex items-center gap-3">
                <FolderGit2 className="w-4.5 h-4.5 text-claude-accentInk" />
                {(!isDesktop || !effectiveCollapsed) && <span>Projects</span>}
              </span>
              {(!isDesktop || !effectiveCollapsed) && (
                <span className="text-[11px] font-bold px-2.5 py-1 rounded-md bg-claude-surface2-light dark:bg-claude-surface2-dark text-claude-muted-light dark:text-claude-muted-dark">
                  {projects.length}
                </span>
              )}
            </button>
          </div>

          <div className={`pb-1 ${compactRail ? 'px-2' : 'px-4'}`}>
            <button
              type="button"
              className={`aira-v3-agent-link w-full flex items-center ${isDesktop && effectiveCollapsed ? 'justify-center' : 'justify-between'} px-4 py-3 rounded-xl`}
              onClick={() => { onSelectWorkspace('agent'); handleClose(); }}
              aria-label="Open agent workspace"
              title={compactRail ? 'Agent workspace' : undefined}
              data-rail-item={compactRail ? 'true' : undefined}
            >
              <span className="aira-v3-agent-link-leading">
                <Bot size={18} aria-hidden="true" />
                {(!isDesktop || !effectiveCollapsed) && <span>Agent workspace</span>}
              </span>
              {(!isDesktop || !effectiveCollapsed) && <ChevronRight size={17} aria-hidden="true" />}
            </button>
          </div>
          <div className={`pt-5 pb-3 ${compactRail ? 'px-2 justify-center' : 'px-4'}`}>
            <div className={`relative flex min-h-11 items-center group w-full ${isDesktop && effectiveCollapsed ? 'justify-center' : ''}`}>
              <button
                type="button"
                onClick={() => onOpenSearch(searchQuery)}
                className={`${isDesktop && effectiveCollapsed ? 'relative' : 'absolute left-1'} z-10 inline-flex items-center justify-center min-h-11 min-w-11 sm:min-h-[44px] sm:min-w-[44px] rounded-md p-1.5 text-claude-muted-light transition-colors hover:text-claude-accentInk dark:text-claude-muted-dark aira-focus-ring`}
                title="Search all conversation content"
                aria-label="Search all conversation content"
                data-rail-item={compactRail ? 'true' : undefined}
              >
                <Search className="w-4.5 h-4.5" />
              </button>
              {(!isDesktop || !effectiveCollapsed) && (
                <input
                  type="text"
                  aria-label="Search workspace conversations"
                  placeholder="Search workspace..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      onOpenSearch(searchQuery);
                    }
                  }}
                  style={{ paddingInlineStart: '3.25rem' }}
                  className="w-full min-w-0 text-sm font-medium pr-4 py-3 rounded-xl bg-claude-surface-light dark:bg-claude-surface-dark border border-claude-border-light dark:border-claude-border-dark placeholder-claude-muted-light dark:placeholder-claude-muted-dark focus:outline-none focus:border-claude-terracotta/50 text-claude-text-light dark:text-white transition-colors duration-150 aira-input-base"
                />
              )}
            </div>
            {(!isDesktop || !effectiveCollapsed) && <p className="aira-v3-search-hint">Search chats and messages · Enter</p>}
          </div>

          <div className={`pt-4 pb-5 ${compactRail ? 'px-2' : 'px-4'}`}>
            <motion.div variants={useCollapsed ? collapsedListVariants : expandedListVariants} initial="hidden" animate="show" className={compactRail ? 'space-y-2' : 'space-y-8'}>
              {starred.length > 0 && (
                <div>
                  <button type="button" aria-expanded={starredExpanded} aria-label={compactRail ? 'Bookmarked conversations' : undefined} title={compactRail ? 'Bookmarked conversations' : undefined} data-rail-item={compactRail ? 'true' : undefined} onClick={() => setStarredExpanded(!starredExpanded)} className={`flex items-center space-x-2 px-4 py-2 text-sm font-semibold text-claude-muted-light dark:text-claude-muted-dark hover:text-claude-text-light dark:hover:text-white ${isDesktop && effectiveCollapsed ? 'justify-center' : 'w-full'} transition-colors aira-focus-ring`}>
                    <motion.div animate={{ rotate: starredExpanded ? 0 : -90 }} transition={{ type: "spring", stiffness: 200, damping: 20 }}>
                      <ChevronDown className="w-4 h-4" />
                    </motion.div>
                    {(!isDesktop || !effectiveCollapsed) && <span>Bookmarked</span>}
                    {(!isDesktop || !effectiveCollapsed) && <span className="text-[11px] tabular-nums font-mono bg-claude-surface2-light dark:bg-claude-surface2-dark px-2 py-1 rounded-md ml-auto">{starred.length}</span>}
                  </button>
                  <AnimatePresence initial={false}>
                    {starredExpanded && (
                      <motion.div 
                        variants={{
                          hidden: { height: 0, opacity: 0 },
                          show: { height: 'auto', opacity: 1 }
                        }}
                        initial="hidden" 
                        animate="show" 
                        exit="hidden" 
                        className="mt-2 space-y-1 overflow-hidden"
                      >
                        {starred.map(renderChatItem)}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
              {grouped.map(group => (
                <div key={group.title}>
                  {(!isDesktop || !effectiveCollapsed) && <div className="px-4 py-2 text-sm font-semibold text-claude-muted-light dark:text-claude-muted-dark">{group.title}</div>}
                  <div className="mt-1 space-y-1">{group.list.map(renderChatItem)}</div>
                </div>
              ))}
            </motion.div>
          </div>

          </div>

          <div data-testid="sidebar-footer" className="aira-sidebar-footer relative z-20 shrink-0 p-3 bg-claude-surface-light dark:bg-claude-surface-dark border-t border-claude-border-light dark:border-claude-border-dark">
            <div className="flex flex-col gap-2">
              <button
                type="button"
                data-testid="sidebar-plan-badge"
                aria-label={compactRail ? 'View plan and usage' : undefined}
                title={compactRail ? 'View plan and usage' : undefined}
                data-rail-item={compactRail ? 'true' : undefined}
                onClick={() => onOpenSettings('plan')}
                className={`w-full min-h-10 flex items-center ${isDesktop && effectiveCollapsed ? 'justify-center' : 'justify-between'} px-4 py-2.5 rounded-xl bg-claude-surface2-light/60 dark:bg-white/[0.04] border border-claude-border-light/60 dark:border-white/10 hover:border-claude-terracotta/40 transition-colors duration-150 text-left group`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${
                    entitlementState === 'pending'
                      ? 'bg-amber-400 animate-pulse'
                      : entitlementState === 'unavailable'
                        ? 'bg-rose-500'
                        : userTier === 'pro'
                          ? 'bg-purple-500'
                          : userTier === 'plus'
                            ? 'bg-amber-500'
                            : userTier === 'free'
                              ? 'bg-emerald-500'
                              : 'bg-stone-400'
                  }`} />
                  {(!isDesktop || !effectiveCollapsed) && (
                    <span className="text-[11px] font-bold text-claude-text-light dark:text-white truncate">
                      {entitlementState === 'pending'
                        ? 'Resolving plan...'
                        : entitlementState === 'unavailable'
                          ? 'Plan Unavailable'
                          : userTier === 'pro'
                            ? 'AIRA Pro'
                            : userTier === 'plus'
                              ? 'AIRA Plus'
                              : userTier === 'free'
                                ? 'AIRA Free'
                                : 'Guest Workspace'}
                    </span>
                  )}
                </div>
                {(!isDesktop || !effectiveCollapsed) && (
                  <span className="text-[10px] font-bold text-claude-accentInk group-hover:underline flex items-center gap-0.5 shrink-0">
                    <span>Usage</span>
                    <ChevronDown className="w-3 h-3 -rotate-90" />
                  </span>
                )}
              </button>

              <div className={`flex items-center gap-1.5 ${compactRail ? 'flex-col' : ''}`}>
                <div className={`relative min-w-0 ${compactRail ? 'w-full' : 'flex-1'}`}>
                <button
                  ref={accountButtonRef}
                  type="button"
                  data-testid="account-button"
                  aria-haspopup="menu"
                  aria-expanded={isAccountMenuOpen}
                  aria-label={neonUser ? "Open user account and help menu" : compactRail ? "Sign in to account and workspace menu" : undefined}
                  title={compactRail ? 'Account and workspace menu' : undefined}
                  data-rail-item={compactRail ? 'true' : undefined}
                  onClick={() => setIsAccountMenuOpen(prev => !prev)}
                  className={`flex w-full min-w-0 items-center ${isDesktop && effectiveCollapsed ? 'justify-center' : 'space-x-2.5'} p-2.5 rounded-xl hover:bg-claude-surface-light dark:hover:bg-claude-surface-dark border border-claude-border-light/60 dark:border-claude-border-dark/60 transition-transform duration-150 motion-reduce:transition-none text-left active:scale-[0.98] aira-focus-ring`}
                >
                  <div className="w-8 h-8 rounded-sm bg-claude-terracotta-hover text-claude-onAccent font-semibold text-sm flex items-center justify-center flex-shrink-0 overflow-hidden">
                    {neonUser?.image ? (
                      <img src={neonUser.image} alt={neonUser.name || 'User'} className="w-full h-full object-cover" />
                    ) : neonUser ? (
                      neonUser.name ? neonUser.name.slice(0, 2).toUpperCase() : 'AI'
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    )}
                  </div>
                  {(!isDesktop || !effectiveCollapsed) && (
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-claude-text-light dark:text-white tracking-tight truncate">
                        {neonUser ? neonUser.name || neonUser.email || 'Authenticated User' : 'Guest Workspace'}
                      </div>
                      <div className="text-xs font-medium text-claude-muted-light dark:text-claude-muted-dark flex items-center space-x-1">
                        {neonUser ? (
                          <>
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                            <span>Account & Billing</span>
                          </>
                        ) : (
                          <span>Sign in · Persistent sync</span>
                        )}
                      </div>
                    </div>
                  )}
                </button>

                <AccountMenuDropdown
                  isOpen={isAccountMenuOpen}
                  onClose={() => setIsAccountMenuOpen(false)}
                  neonUser={neonUser}
                  settings={settings}
                  anchorRef={accountButtonRef}
                  onOpenSettings={(tab) => {
                    onOpenSettings(tab);
                    setIsAccountMenuOpen(false);
                  }}
                  onOpenBilling={() => {
                    onOpenBilling?.();
                    setIsAccountMenuOpen(false);
                  }}
                  onOpenPricing={() => {
                    onOpenPricing?.();
                    setIsAccountMenuOpen(false);
                  }}
                  onOpenAuth={() => {
                    onOpenAuth?.();
                    setIsAccountMenuOpen(false);
                  }}
                  onOpenHelpCenter={() => {
                    onOpenHelpCenter?.();
                    setIsAccountMenuOpen(false);
                  }}
                  onOpenPrivacyCenter={() => {
                    onOpenPrivacyCenter?.();
                    setIsAccountMenuOpen(false);
                  }}
                  onOpenReleaseNotes={() => {
                    onOpenReleaseNotes?.();
                    setIsAccountMenuOpen(false);
                  }}
                  onOpenDownloadApps={() => {
                    onOpenDownloadApps?.();
                    setIsAccountMenuOpen(false);
                  }}
                  onOpenShortcuts={() => {
                    onOpenShortcuts?.();
                    setIsAccountMenuOpen(false);
                  }}
                  onOpenLegalViewer={(doc) => {
                    onOpenLegalViewer?.(doc);
                    setIsAccountMenuOpen(false);
                  }}
                  onOpenReportBug={() => {
                    onOpenReportBug?.();
                    setIsAccountMenuOpen(false);
                  }}
                  onSignOutSuccess={() => {
                    if (!neonAuth.getCurrentUser()) {
                      setNeonUser(null);
                    }
                  }}
                  onOpenWhatsNew={() => {
                    onOpenWhatsNew?.();
                    setIsAccountMenuOpen(false);
                  }}
                  onRestartOnboarding={() => {
                    onRestartOnboarding?.();
                    setIsAccountMenuOpen(false);
                  }}
                  onOpenMotionStudio={() => {
                    onOpenMotionStudio?.();
                    setIsAccountMenuOpen(false);
                  }}
                  unreadAnnouncementsCount={unreadAnnouncementsCount}
                />
                </div>

                <button
                  type="button"
                  aria-label="Open settings"
                  data-rail-item={compactRail ? 'true' : undefined}
                  onClick={() => onOpenSettings('general')}
                  className="min-h-10 min-w-10 sm:min-h-[44px] sm:min-w-[44px] inline-flex items-center justify-center p-2.5 rounded-xl hover:bg-claude-surface-light dark:hover:bg-claude-surface-dark border border-claude-border-light/60 dark:border-claude-border-dark/60 text-claude-muted-light dark:text-claude-muted-dark hover:text-claude-text-light transition-colors duration-150 aira-focus-ring"
                  title="Settings"
                >
                  <Settings className="w-4.5 h-4.5" />
                </button>
              </div>

              <div className={`flex items-center gap-2 ${compactRail ? 'justify-center' : 'justify-between px-1'}`}>
                {(!isDesktop || !effectiveCollapsed) && <span className="text-xs font-semibold text-claude-muted-light dark:text-claude-muted-dark">Theme</span>}
                <ThemeToggle theme={settings.theme} onChange={(t) => onUpdateSettings({ theme: t })} vertical={compactRail} />
              </div>
            </div>
          </div>
          </motion.aside>
      )}
    </AnimatePresence>
  );
};
