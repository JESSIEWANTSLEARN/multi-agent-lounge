import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Crown,
  FolderGit2,
  GitCompare,
  Inbox,
  Play,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react';

function formatShortTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function CodingTeamPanel({
  bots,
  coderData,
  selectedBotId,
  onSelectBot,
  onUpdateConfig,
  onRunAgent,
  onStopAgent,
  onResetSession,
  onResetBreaker,
  onOrchestrate,
  onDispatchAll,
  onSendMessage,
  onAnswerAsk,
  onSaveBoard,
  onSaveMemory,
  onDeleteTask,
  onExportObsidian,
  obsidianAvailable,
}) {
  const [tab, setTab] = useState('terminal'); // 'terminal' | 'tasks' | 'inbox' | 'memory'
  const [memView, setMemView] = useState('board'); // 'board' | 'agent' | 'diff'
  const [workspaceDraft, setWorkspaceDraft] = useState(coderData?.config?.projectRoot || '');
  const [singlePrompt, setSinglePrompt] = useState('');
  const [teamObjective, setTeamObjective] = useState('');
  const [inboxToId, setInboxToId] = useState(bots[0]?.id || '');
  const [inboxBody, setInboxBody] = useState('');
  const [askAnswers, setAskAnswers] = useState({});
  const [boardDraft, setBoardDraft] = useState(coderData?.board || '');
  const [boardDirty, setBoardDirty] = useState(false);
  const [agentMemoryDraft, setAgentMemoryDraft] = useState('');
  const [diffText, setDiffText] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  const termEndRef = useRef(null);

  useEffect(() => {
    if (coderData?.config?.projectRoot) {
      setWorkspaceDraft(coderData.config.projectRoot);
    }
  }, [coderData?.config?.projectRoot]);

  useEffect(() => {
    if (!boardDirty && typeof coderData?.board === 'string') {
      setBoardDraft(coderData.board);
    }
  }, [coderData?.board, boardDirty]);

  const activeBot = useMemo(() => {
    return bots.find((b) => b.id === selectedBotId) || bots[0] || null;
  }, [bots, selectedBotId]);

  const leadBot = bots[0] || null;

  const runtimeById = useMemo(() => {
    const map = new Map();
    for (const a of coderData?.agents || []) {
      map.set(a.id, a);
    }
    return map;
  }, [coderData]);

  const activeRuntime = activeBot ? runtimeById.get(activeBot.id) : null;

  useEffect(() => {
    if (tab === 'terminal') {
      termEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeRuntime?.logs?.length, tab, activeBot?.id]);

  // Load agent memory or live git diff when switching sub-views in Memory tab
  useEffect(() => {
    if (tab !== 'memory') return;
    if (memView === 'agent' && activeBot?.id) {
      fetch(`/api/coder/memory/${encodeURIComponent(activeBot.id)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data && typeof data.memory === 'string') setAgentMemoryDraft(data.memory);
        })
        .catch(() => {});
    } else if (memView === 'diff') {
      fetch('/api/coder/diff')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          setDiffText(data?.diff || '(Working tree clean — no unstaged diff yet.)');
        })
        .catch(() => setDiffText('Unable to load git diff.'));
    }
  }, [tab, memView, activeBot?.id, coderData?.updatedAt]);

  const effectiveInboxTo = bots.some((b) => b.id === inboxToId) ? inboxToId : bots[0]?.id || '';
  const openAsks = (coderData?.asks || []).filter((a) => !a.a);
  const git = coderData?.git;
  const execMode = coderData?.config?.executionMode || 'plan';

  const handleApplyWorkspace = async (e) => {
    e.preventDefault();
    if (!workspaceDraft.trim()) return;
    setBusyAction(true);
    try {
      await onUpdateConfig({ projectRoot: workspaceDraft.trim() });
    } finally {
      setBusyAction(false);
    }
  };

  const handleRunSingle = async (e) => {
    e.preventDefault();
    if (!activeBot || !singlePrompt.trim()) return;
    const text = singlePrompt.trim();
    setSinglePrompt('');
    setBusyAction(true);
    try {
      await onRunAgent(activeBot, text);
    } finally {
      setBusyAction(false);
    }
  };

  const handleOrchestrate = async () => {
    if (!teamObjective.trim()) return;
    const obj = teamObjective.trim();
    setTeamObjective('');
    setBusyAction(true);
    try {
      await onOrchestrate(obj);
    } finally {
      setBusyAction(false);
    }
  };

  const handleParallelLaunch = async (e) => {
    e.preventDefault();
    if (!teamObjective.trim()) return;
    const obj = teamObjective.trim();
    setTeamObjective('');
    setBusyAction(true);
    try {
      await onDispatchAll(obj);
    } finally {
      setBusyAction(false);
    }
  };

  const handleInboxSend = async (e) => {
    e.preventDefault();
    const target = bots.find((b) => b.id === effectiveInboxTo);
    if (!target || !inboxBody.trim()) return;
    const body = inboxBody.trim();
    setInboxBody('');
    setBusyAction(true);
    try {
      await onSendMessage(target, body);
    } finally {
      setBusyAction(false);
    }
  };

  const handleAnswer = async (askId) => {
    const answer = (askAnswers[askId] || '').trim();
    if (!answer) return;
    setBusyAction(true);
    try {
      await onAnswerAsk(askId, answer);
      setAskAnswers((prev) => ({ ...prev, [askId]: '' }));
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <>
      <div className="sidebar-header">
        <div className="sidebar-title">
          <h2>HIVE CODING HARNESS</h2>
          <span className={`badge ${coderData?.activeCount > 0 ? 'badge-live' : ''}`}>
            {coderData?.activeCount > 0 ? `${coderData.activeCount} running` : 'Hive Ready'}
          </span>
        </div>

        {/* Target Repository Workspace Bar */}
        <form className="workspace-bar" onSubmit={handleApplyWorkspace}>
          <div className="workspace-row">
            <FolderGit2 size={14} className="muted" />
            <input
              type="text"
              value={workspaceDraft}
              onChange={(e) => setWorkspaceDraft(e.target.value)}
              placeholder="C:\path\to\your\coding-project"
              aria-label="Target project directory"
            />
            <button type="submit" className="btn btn-sm btn-ghost" disabled={busyAction}>
              Set
            </button>
          </div>

          <div className="coder-meta-row">
            <select
              className="select-input compact"
              value={execMode}
              onChange={(e) => void onUpdateConfig({ executionMode: e.target.value })}
              aria-label="Coding execution mode"
              title="Read-Only Plan = safe analysis; Accept Edits = file edits; Full Auto = headless edits + commands"
            >
              <option value="plan">Mode: Read-Only Plan</option>
              <option value="accept-edits">Mode: Accept Edits</option>
              <option value="auto">Mode: Full Auto (Code + Tools)</option>
            </select>

            {git?.isGitRepo && (
              <button
                type="button"
                className="git-pill"
                onClick={() => {
                  setTab('memory');
                  setMemView('diff');
                }}
                title="Click to inspect live git diff"
              >
                git: {git.branch} · {git.changedFiles.length} chg
              </button>
            )}
          </div>
        </form>

        {/* 4 Harness Tabs */}
        <div className="subtabs four">
          <button type="button" className={tab === 'terminal' ? 'active' : ''} onClick={() => setTab('terminal')}>
            <Terminal size={11} /> Term
          </button>
          <button type="button" className={tab === 'tasks' ? 'active' : ''} onClick={() => setTab('tasks')}>
            <CheckCircle2 size={11} /> Tasks{openAsks.length > 0 ? ` (${openAsks.length}!)` : ''}
          </button>
          <button type="button" className={tab === 'inbox' ? 'active' : ''} onClick={() => setTab('inbox')}>
            <Inbox size={11} /> Mail ({coderData?.messages?.length ?? 0})
          </button>
          <button type="button" className={tab === 'memory' ? 'active' : ''} onClick={() => setTab('memory')}>
            <Brain size={11} /> Hive
          </button>
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="feed-scroll coder-scroll">
        {tab === 'terminal' && (
          <div className="terminal-view">
            {/* Agent Selector Pills */}
            <div className="agent-pills">
              {bots.map((b, idx) => {
                const rt = runtimeById.get(b.id);
                const isRunning = Boolean(rt?.isRunning);
                const isActive = activeBot?.id === b.id;
                const breakerBad = rt?.breaker?.level && rt.breaker.level !== 'healthy';
                return (
                  <button
                    key={b.id}
                    type="button"
                    className={`agent-pill ${isActive ? 'active' : ''} ${isRunning ? 'working' : ''} ${
                      breakerBad ? 'tripped' : ''
                    }`}
                    onClick={() => onSelectBot(b.id)}
                  >
                    <span className="pill-dot" style={{ background: isRunning ? '#fbbf24' : b.color }} />
                    <span>{b.name}</span>
                    {idx === 0 && <Crown size={10} className="lead-crown" title="Lead Orchestrator (isGod)" />}
                  </button>
                );
              })}
            </div>

            {activeBot && (
              <>
                <div className="terminal-bar">
                  <div className="terminal-agent-info">
                    <strong style={{ color: activeBot.color }}>{activeBot.name}</strong>
                    <span className="muted">{activeBot.role}</span>
                    {activeRuntime?.conversationId && (
                      <span className="session-chip" title={`Persistent agy session: ${activeRuntime.conversationId}`}>
                        sess:{activeRuntime.conversationId.slice(0, 6)}
                      </span>
                    )}
                    {activeRuntime?.breaker && (
                      <span
                        className={`breaker-chip breaker-${activeRuntime.breaker.level}`}
                        title={activeRuntime.breaker.reason || 'Circuit breaker healthy'}
                      >
                        {activeRuntime.breaker.level === 'healthy' ? (
                          <ShieldCheck size={10} />
                        ) : (
                          <AlertTriangle size={10} />
                        )}
                        {activeRuntime.breaker.level}
                      </span>
                    )}
                  </div>
                  <div className="terminal-actions">
                    {activeRuntime?.breaker?.level === 'stopped' ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-warn"
                        onClick={() => void onResetBreaker(activeBot.id)}
                      >
                        Unblock
                      </button>
                    ) : activeRuntime?.isRunning ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => void onStopAgent(activeBot.id)}
                      >
                        <Square size={11} /> Stop
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => void onResetSession(activeBot.id)}
                        title="Start a fresh agy conversation session"
                      >
                        <RotateCcw size={11} /> Fresh
                      </button>
                    )}
                  </div>
                </div>

                {activeRuntime?.lastTool && (
                  <div className="tool-status-bar">
                    <span className={`dot ${activeRuntime.isRunning ? 'online' : ''}`} />
                    <span>{activeRuntime.lastTool}</span>
                    {activeRuntime.tokensUsed > 0 && (
                      <span className="muted" style={{ marginLeft: 'auto' }}>
                        {activeRuntime.tokensUsed.toLocaleString()} tok
                      </span>
                    )}
                  </div>
                )}

                <div className="terminal-log" role="log" aria-live="polite">
                  {(activeRuntime?.logs || []).length > 0 ? (
                    activeRuntime.logs.map((entry, idx) => (
                      <div key={`${entry.ts}-${idx}`} className={`term-line term-${entry.kind}`}>
                        <span className="term-time">{formatShortTime(entry.ts)}</span>
                        <span className="term-text">{entry.text}</span>
                      </div>
                    ))
                  ) : (
                    <p className="term-empty">
                      No terminal output yet for {activeBot.name}. Assign a direct task below, click{' '}
                      <strong>Ask {leadBot?.name || 'Lead'}</strong> to let the Orchestrator delegate via outbox/inbox,
                      or click <strong>All</strong> for parallel execution!
                    </p>
                  )}
                  <div ref={termEndRef} />
                </div>

                <form className="single-task-form" onSubmit={handleRunSingle}>
                  <input
                    type="text"
                    value={singlePrompt}
                    onChange={(e) => setSinglePrompt(e.target.value)}
                    placeholder={`Run task directly on ${activeBot.name}...`}
                    disabled={Boolean(activeRuntime?.isRunning)}
                  />
                  <button
                    type="submit"
                    className="btn btn-sm btn-primary"
                    disabled={busyAction || Boolean(activeRuntime?.isRunning) || !singlePrompt.trim()}
                  >
                    <Play size={12} /> Run
                  </button>
                </form>
              </>
            )}
          </div>
        )}

        {tab === 'tasks' && (
          <div className="task-list">
            {openAsks.length > 0 && (
              <div className="ask-me-section">
                <div className="ask-me-header">
                  <AlertTriangle size={13} /> Ask Me — Decisions Needed ({openAsks.length})
                </div>
                {openAsks.map((ask) => (
                  <div key={ask.id} className="ask-card">
                    <div className="ask-meta">
                      <strong>{ask.fromName}</strong>
                      {ask.taskId && <span className="task-id">{ask.taskId}</span>}
                    </div>
                    <p className="ask-question">{ask.q}</p>
                    <div className="topic-row">
                      <input
                        type="text"
                        value={askAnswers[ask.id] || ''}
                        onChange={(e) => setAskAnswers((p) => ({ ...p, [ask.id]: e.target.value }))}
                        placeholder="Type your decision to unblock & wake agent..."
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={busyAction || !(askAnswers[ask.id] || '').trim()}
                        onClick={() => void handleAnswer(ask.id)}
                      >
                        Answer
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {(coderData?.tasks || []).map((t) => (
              <div key={t.id} className="task-card">
                <div className="task-top">
                  <span className="task-id">{t.id}</span>
                  <div className="task-top-right">
                    <span className={`task-status ${t.status}`}>{t.status}</span>
                    {t.status !== 'working' && (
                      <button
                        type="button"
                        className="tiny-icon-btn"
                        onClick={() => void onDeleteTask(t.id)}
                        title="Remove card"
                        aria-label={`Remove ${t.id}`}
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                </div>
                <p className="task-title">{t.title}</p>
                <span className="task-assignee">
                  {t.assigneeName} ({t.mode}){t.durationSec ? ` · ${t.durationSec}s` : ''}
                </span>
                {t.resultSummary && (
                  <p className="task-summary">
                    {t.resultSummary.length > 220 ? `${t.resultSummary.slice(0, 220)}…` : t.resultSummary}
                  </p>
                )}
              </div>
            ))}
            {(!coderData?.tasks || coderData.tasks.length === 0) && openAsks.length === 0 && (
              <p className="empty-feed">
                No tasks yet. Use <strong>Ask {leadBot?.name || 'Lead'}</strong> (Orchestrator) or <strong>All</strong>{' '}
                below to launch your coding team!
              </p>
            )}
          </div>
        )}

        {tab === 'inbox' && (
          <div className="inbox-view">
            <form className="inbox-compose" onSubmit={handleInboxSend}>
              <select
                className="select-input compact"
                value={effectiveInboxTo}
                onChange={(e) => setInboxToId(e.target.value)}
                aria-label="Message recipient agent"
              >
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>
                    To: {b.name} ({b.role})
                  </option>
                ))}
              </select>
              <div className="topic-row">
                <input
                  type="text"
                  value={inboxBody}
                  onChange={(e) => setInboxBody(e.target.value)}
                  placeholder="Write a FIPA-lite inbox message (auto-wakes agent)..."
                />
                <button type="submit" className="btn btn-sm btn-primary" disabled={busyAction || !inboxBody.trim()}>
                  <Send size={12} />
                </button>
              </div>
            </form>

            {(coderData?.messages || []).length > 0 ? (
              [...coderData.messages].reverse().map((m) => (
                <article key={m.id} className="chat-item">
                  <div className="chat-avatar" style={{ background: m.fromId === 'human' ? '#334155' : '#38bdf8' }}>
                    {m.fromName.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="chat-body">
                    <div className="chat-meta">
                      <span className="chat-name">{m.fromName}</span>
                      <span className="chat-role">→ {m.toName}</span>
                      <span className="chat-time">{formatShortTime(m.createdAt)}</span>
                    </div>
                    {m.subject && <p className="chat-subject">{m.subject}</p>}
                    <p className="chat-text">
                      {m.body.length > 260 ? `${m.body.slice(0, 260)}…` : m.body}
                    </p>
                    <span className="provider-chip">
                      {m.act}
                      {m.hops > 0 ? ` · hop ${m.hops}` : ''}
                      {m.taskId ? ` · ${m.taskId}` : ''}
                      {m.isDone ? ' · done' : ''}
                    </span>
                  </div>
                </article>
              ))
            ) : (
              <p className="empty-feed">
                No routed mail yet. Agents writing to <code>outbox/</code> or emitting <code>DELEGATE @Name:</code> /{' '}
                <code>MESSAGE @Name:</code> are routed here automatically!
              </p>
            )}
          </div>
        )}

        {tab === 'memory' && (
          <div className="memory-view">
            <div className="reply-mode-row">
              <button
                type="button"
                className={`chip-btn ${memView === 'board' ? 'active' : ''}`}
                onClick={() => setMemView('board')}
              >
                board.md
              </button>
              <button
                type="button"
                className={`chip-btn ${memView === 'agent' ? 'active' : ''}`}
                onClick={() => setMemView('agent')}
              >
                {activeBot?.name || 'Agent'} memory.md
              </button>
              <button
                type="button"
                className={`chip-btn ${memView === 'diff' ? 'active' : ''}`}
                onClick={() => setMemView('diff')}
              >
                <GitCompare size={10} /> git diff
              </button>
            </div>

            {memView === 'board' && (
              <div className="md-editor-box">
                <textarea
                  value={boardDraft}
                  onChange={(e) => {
                    setBoardDraft(e.target.value);
                    setBoardDirty(true);
                  }}
                  rows={12}
                  aria-label="Shared blackboard markdown"
                />
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={busyAction}
                  onClick={async () => {
                    setBusyAction(true);
                    try {
                      await onSaveBoard(boardDraft);
                      setBoardDirty(false);
                    } finally {
                      setBusyAction(false);
                    }
                  }}
                >
                  <Save size={12} /> Save Shared board.md
                </button>
              </div>
            )}

            {memView === 'agent' && activeBot && (
              <div className="md-editor-box">
                <div className="agent-pills">
                  {bots.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      className={`agent-pill ${activeBot.id === b.id ? 'active' : ''}`}
                      onClick={() => onSelectBot(b.id)}
                    >
                      <span className="pill-dot" style={{ background: b.color }} />
                      <span>{b.name}</span>
                    </button>
                  ))}
                </div>
                <textarea
                  value={agentMemoryDraft}
                  onChange={(e) => setAgentMemoryDraft(e.target.value)}
                  rows={11}
                  aria-label={`${activeBot.name} memory markdown`}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={busyAction}
                  onClick={async () => {
                    setBusyAction(true);
                    try {
                      await onSaveMemory(activeBot.id, agentMemoryDraft);
                    } finally {
                      setBusyAction(false);
                    }
                  }}
                >
                  <Save size={12} /> Save {activeBot.name} memory.md
                </button>
              </div>
            )}

            {memView === 'diff' && (
              <pre className="diff-viewer">{diffText || '(Working tree clean.)'}</pre>
            )}
          </div>
        )}
      </div>

      {/* Footer: Ask Lead Orchestrator (isGod) OR Launch ALL Parallel */}
      <div className="sidebar-footer">
        <div className="export-row">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onExportObsidian}
            title={obsidianAvailable ? 'Export coding team reports to Obsidian 00-Inbox' : 'Download Markdown'}
          >
            Export to Obsidian
          </button>
          <span className="muted" style={{ fontSize: 10.5, marginLeft: 'auto', alignSelf: 'center' }}>
            Lead: {leadBot?.name || 'Nova'} (isGod)
          </span>
        </div>
        <form className="composer" onSubmit={handleParallelLaunch}>
          <input
            type="text"
            value={teamObjective}
            onChange={(e) => setTeamObjective(e.target.value)}
            placeholder="Describe coding work for Lead or All..."
          />
          <button
            type="button"
            className="btn btn-sm btn-accent"
            disabled={busyAction || !teamObjective.trim()}
            onClick={() => void handleOrchestrate()}
            title={`Send to ${leadBot?.name || 'Lead'} (Orchestrator) to plan & delegate via outbox/inbox`}
          >
            <Crown size={13} /> Lead
          </button>
          <button
            type="submit"
            className="btn btn-sm btn-primary"
            disabled={busyAction || !teamObjective.trim()}
            title="Launch all agents concurrently in parallel right now"
          >
            <Zap size={13} /> All
          </button>
        </form>
      </div>
    </>
  );
}
