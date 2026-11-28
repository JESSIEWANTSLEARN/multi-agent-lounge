import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  FolderGit2,
  Inbox,
  Play,
  RotateCcw,
  Send,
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
  onDispatchAll,
  onSendMessage,
  onDeleteTask,
  onExportObsidian,
  obsidianAvailable,
}) {
  const [tab, setTab] = useState('terminal'); // 'terminal' | 'tasks' | 'inbox'
  const [workspaceDraft, setWorkspaceDraft] = useState(coderData?.config?.projectRoot || '');
  const [singlePrompt, setSinglePrompt] = useState('');
  const [parallelObjective, setParallelObjective] = useState('');
  const [inboxToId, setInboxToId] = useState(bots[0]?.id || '');
  const [inboxBody, setInboxBody] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  const termEndRef = useRef(null);

  useEffect(() => {
    if (coderData?.config?.projectRoot) {
      setWorkspaceDraft(coderData.config.projectRoot);
    }
  }, [coderData?.config?.projectRoot]);

  const activeBot = useMemo(() => {
    return bots.find((b) => b.id === selectedBotId) || bots[0] || null;
  }, [bots, selectedBotId]);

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

  const effectiveInboxTo = bots.some((b) => b.id === inboxToId) ? inboxToId : bots[0]?.id || '';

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

  const handleParallelLaunch = async (e) => {
    e.preventDefault();
    if (!parallelObjective.trim()) return;
    const obj = parallelObjective.trim();
    setParallelObjective('');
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

  const git = coderData?.git;
  const execMode = coderData?.config?.executionMode || 'plan';

  return (
    <>
      <div className="sidebar-header">
        <div className="sidebar-title">
          <h2>CONCURRENT CODING TEAM</h2>
          <span className={`badge ${coderData?.activeCount > 0 ? 'badge-live' : ''}`}>
            {coderData?.activeCount > 0 ? `${coderData.activeCount} running` : 'agy Parallel'}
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
              title="Read-Only Plan = safe planning without tool prompts; Accept Edits = file-tool edits; Full Auto = headless file edits + commands (--dangerously-skip-permissions)"
            >
              <option value="plan">Mode: Read-Only Plan</option>
              <option value="accept-edits">Mode: Accept Edits</option>
              <option value="auto">Mode: Full Auto (Code + Tools)</option>
            </select>

            {git?.isGitRepo && (
              <span className="git-pill" title={git.changedFiles.join('\n') || 'Working tree clean'}>
                git: {git.branch} · {git.changedFiles.length} changed
              </span>
            )}
          </div>
        </form>

        {/* Subtabs */}
        <div className="subtabs three">
          <button type="button" className={tab === 'terminal' ? 'active' : ''} onClick={() => setTab('terminal')}>
            <Terminal size={12} /> Terminals
          </button>
          <button type="button" className={tab === 'tasks' ? 'active' : ''} onClick={() => setTab('tasks')}>
            <CheckCircle2 size={12} /> Tasks ({coderData?.tasks?.length ?? 0})
          </button>
          <button type="button" className={tab === 'inbox' ? 'active' : ''} onClick={() => setTab('inbox')}>
            <Inbox size={12} /> Inbox ({coderData?.messages?.length ?? 0})
          </button>
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="feed-scroll coder-scroll">
        {tab === 'terminal' && (
          <div className="terminal-view">
            {/* Agent Selector Pills */}
            <div className="agent-pills">
              {bots.map((b) => {
                const rt = runtimeById.get(b.id);
                const isRunning = Boolean(rt?.isRunning);
                const isActive = activeBot?.id === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    className={`agent-pill ${isActive ? 'active' : ''} ${isRunning ? 'working' : ''}`}
                    onClick={() => onSelectBot(b.id)}
                  >
                    <span className="pill-dot" style={{ background: isRunning ? '#fbbf24' : b.color }} />
                    <span>{b.name}</span>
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
                  </div>
                  <div className="terminal-actions">
                    {activeRuntime?.isRunning ? (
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
                        title="Start a fresh agy conversation session for this agent"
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
                      No terminal output yet for {activeBot.name}. Assign a task below or launch all agents in parallel!
                    </p>
                  )}
                  <div ref={termEndRef} />
                </div>

                <form className="single-task-form" onSubmit={handleRunSingle}>
                  <input
                    type="text"
                    value={singlePrompt}
                    onChange={(e) => setSinglePrompt(e.target.value)}
                    placeholder={`Assign task directly to ${activeBot.name}...`}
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
            {(!coderData?.tasks || coderData.tasks.length === 0) && (
              <p className="empty-feed">
                No tasks yet. Use the form below to launch all 4 coding agents in parallel on your repo!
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
                  placeholder="Write an inbox message (wakes agent)..."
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
                      {m.taskId ? ` · ${m.taskId}` : ''}
                      {m.isDone ? ' · done' : ''}
                    </span>
                  </div>
                </article>
              ))
            ) : (
              <p className="empty-feed">
                No inbox/outbox envelopes yet. Agent completions and <code>MESSAGE @Name:</code> handoffs appear here!
              </p>
            )}
          </div>
        )}
      </div>

      {/* Footer: Launch ALL Agents Concurrently in Parallel */}
      <div className="sidebar-footer">
        <div className="export-row">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onExportObsidian}
            title={obsidianAvailable ? 'Export coding team reports to Obsidian 00-Inbox' : 'Download Markdown'}
          >
            Export Reports to Obsidian
          </button>
        </div>
        <form className="composer" onSubmit={handleParallelLaunch}>
          <input
            type="text"
            value={parallelObjective}
            onChange={(e) => setParallelObjective(e.target.value)}
            placeholder="Launch ALL agents in parallel on a coding objective..."
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busyAction || !parallelObjective.trim()}
            title="Splits this objective across all agents and runs them concurrently"
          >
            <Zap size={15} /> All
          </button>
        </form>
      </div>
    </>
  );
}
