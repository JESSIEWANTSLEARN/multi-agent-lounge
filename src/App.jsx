import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Bot,
  CheckCircle2,
  Download,
  Mic,
  MicOff,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Sparkles,
  StepForward,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { LoungeCanvas } from './components/LoungeCanvas.jsx';
import { BotModal } from './components/BotModal.jsx';
import { BOT_PALETTES, ROOM_PRESETS, selectNextSpeaker } from './data/presets.js';
import { playDialogueBlip, speakLine, stopSpeaking } from './engine/sound.js';

function formatTime(isoOrDate) {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function downloadMarkdown(filename, content) {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const initialPreset = ROOM_PRESETS[0];

  const [mode, setMode] = useState('huddle'); // 'huddle' | 'hive'
  const [presetId, setPresetId] = useState(initialPreset.id);
  const [bots, setBots] = useState(initialPreset.bots);
  const [topic, setTopic] = useState(initialPreset.defaultTopic);
  const [topicDraft, setTopicDraft] = useState(initialPreset.defaultTopic);
  const [messages, setMessages] = useState([
    {
      id: 'welcome-1',
      senderId: 'nova',
      senderName: 'Nova',
      senderRole: 'Product Manager',
      senderType: 'bot',
      color: '#c084fc',
      text: 'Welcome to the lounge! Hit Start Huddle to watch us brainstorm, switch presets for a CSP109 Defense Panel, or jump into chat below.',
      time: formatTime(),
      provider: 'system',
    },
  ]);

  const [isRunning, setIsRunning] = useState(false);
  const [paceMs, setPaceMs] = useState(4500);
  const [providerPref, setProviderPref] = useState('auto'); // 'auto' | 'antigravity' | 'gemini' | 'ollama' | 'demo'
  const [agyModel, setAgyModel] = useState('gemini-3.8-flash-low');
  const [sfxEnabled, setSfxEnabled] = useState(true);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [thinkingBotId, setThinkingBotId] = useState(null);
  const [activeBubble, setActiveBubble] = useState({
    botId: 'nova',
    text: 'Hit Play or type a topic to start our huddle!',
  });
  const [selectedBotId, setSelectedBotId] = useState(null);
  const [gatherSignal, setGatherSignal] = useState(0);
  const [userInput, setUserInput] = useState('');
  const [toast, setToast] = useState(null);
  const [config, setConfig] = useState(null);

  // Bot add/edit modal state
  const [botModalOpen, setBotModalOpen] = useState(false);
  const [editingBot, setEditingBot] = useState(null);

  // Live Hive mode state
  const [hiveData, setHiveData] = useState(null);
  const [hiveTab, setHiveTab] = useState('chat'); // 'chat' | 'tasks'

  const chatEndRef = useRef(null);
  const turnInFlightRef = useRef(false);
  const pendingUserReplyRef = useRef(false);
  const lastSpeakerRef = useRef('nova');
  const messagesRef = useRef(messages);
  const botsRef = useRef(bots);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    botsRef.current = bots;
  }, [bots]);

  const showToast = useCallback((message, kind = 'info') => {
    setToast({ message, kind, id: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  // Fetch server config once
  useEffect(() => {
    fetch('/api/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) {
          setConfig(data);
          if (data.agyModel) setAgyModel(data.agyModel);
        }
      })
      .catch(() => {});
  }, []);

  // Poll Live Hive snapshot while in Live Hive mode
  const loadHiveSnapshot = useCallback(async () => {
    try {
      const res = await fetch('/api/hive/snapshot');
      if (!res.ok) return;
      const data = await res.json();
      setHiveData(data);
    } catch {
      // Server offline
    }
  }, []);

  useEffect(() => {
    if (mode !== 'hive') return undefined;
    const initTimer = setTimeout(() => {
      void loadHiveSnapshot();
    }, 0);
    const iv = setInterval(() => {
      void loadHiveSnapshot();
    }, 3500);
    return () => {
      clearTimeout(initTimer);
      clearInterval(iv);
    };
  }, [mode, loadHiveSnapshot]);

  // Auto-scroll chat log
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, hiveData?.messages?.length, thinkingBotId, mode]);

  const activePreset = useMemo(
    () => ROOM_PRESETS.find((p) => p.id === presetId) || ROOM_PRESETS[0],
    [presetId]
  );

  // Map live Munder Difflin agents into 2D Lounge bot descriptors
  const hiveBots = useMemo(() => {
    if (!hiveData?.agents?.length) return [];
    return hiveData.agents.map((a, idx) => {
      const pal = BOT_PALETTES[idx % BOT_PALETTES.length];
      return {
        id: a.id,
        name: a.name,
        role: a.role,
        status: a.status,
        color: pal.color,
        shirt: pal.shirt,
        hair: pal.hair,
        skin: pal.skin,
        isGod: a.isGod,
        inboxBacklog: a.inboxBacklog,
        lastTool: a.lastTool,
      };
    });
  }, [hiveData]);

  const hiveBubble = useMemo(() => {
    if (mode !== 'hive' || !hiveData?.messages?.length) return null;
    const latest = hiveData.messages[hiveData.messages.length - 1];
    return {
      botId: latest.fromId,
      text: `${latest.toName ? `@${latest.toName}: ` : ''}${latest.snippet}`,
    };
  }, [mode, hiveData]);

  const runNextTurn = useCallback(async () => {
    if (turnInFlightRef.current || mode !== 'huddle') return;
    const currentBots = botsRef.current;
    const currentMsgs = messagesRef.current;
    const speaker = selectNextSpeaker({
      bots: currentBots,
      messages: currentMsgs,
      lastSpeakerId: lastSpeakerRef.current,
    });
    if (!speaker) return;

    turnInFlightRef.current = true;
    setThinkingBotId(speaker.id);

    try {
      const res = await fetch('/api/chat/turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          speaker,
          bots: currentBots,
          messages: currentMsgs.slice(-12),
          topic,
          presetId,
          presetName: activePreset.name,
          preferredProvider: providerPref,
          agyModel,
          huddleRunning: isRunning,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to generate turn');

      const nextMsg = {
        id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        senderId: speaker.id,
        senderName: speaker.name,
        senderRole: speaker.role,
        senderType: 'bot',
        color: speaker.color,
        text: data.text,
        time: formatTime(),
        provider: data.providerUsed || 'demo',
        fallbackReason: data.fallbackReason || null,
      };

      lastSpeakerRef.current = speaker.id;
      setMessages((prev) => [...prev.slice(-80), nextMsg]);
      setActiveBubble({ botId: speaker.id, text: data.text });

      if (sfxEnabled) playDialogueBlip(speaker.pitch || 440);
      if (ttsEnabled) speakLine(`${speaker.name} says: ${data.text}`, (speaker.pitch || 440) / 440);
      if (data.fallbackReason) showToast(data.fallbackReason, 'warn');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Turn error', 'error');
      setIsRunning(false);
    } finally {
      setThinkingBotId(null);
      turnInFlightRef.current = false;
      if (pendingUserReplyRef.current) {
        pendingUserReplyRef.current = false;
        setTimeout(() => {
          void runNextTurn();
        }, 120);
      }
    }
  }, [mode, topic, presetId, activePreset.name, providerPref, agyModel, isRunning, sfxEnabled, ttsEnabled, showToast]);

  // Autonomous conversation loop when Play is active
  useEffect(() => {
    if (!isRunning || mode !== 'huddle') return undefined;
    const timer = setInterval(() => {
      void runNextTurn();
    }, paceMs);
    return () => clearInterval(timer);
  }, [isRunning, mode, paceMs, runNextTurn]);

  const handlePresetChange = (nextId) => {
    const preset = ROOM_PRESETS.find((p) => p.id === nextId);
    if (!preset) return;
    setIsRunning(false);
    stopSpeaking();
    setPresetId(preset.id);
    setBots(preset.bots);
    setTopic(preset.defaultTopic);
    setTopicDraft(preset.defaultTopic);
    lastSpeakerRef.current = null;
    const starter = preset.bots[0];
    setMessages([
      {
        id: `preset-${Date.now()}`,
        senderId: starter.id,
        senderName: starter.name,
        senderRole: starter.role,
        senderType: 'bot',
        color: starter.color,
        text: `Switched room to "${preset.name}". Topic set to: "${preset.defaultTopic}". Hit Play or type a prompt below!`,
        time: formatTime(),
        provider: 'system',
      },
    ]);
    setActiveBubble({ botId: starter.id, text: `Ready for ${preset.name}!` });
    setGatherSignal((n) => n + 1);
  };

  const handleApplyTopic = (e) => {
    e.preventDefault();
    const cleaned = topicDraft.trim();
    if (!cleaned) return;
    setTopic(cleaned);
    setGatherSignal((n) => n + 1);
    setMessages((prev) => [
      ...prev,
      {
        id: `topic-${Date.now()}`,
        senderId: 'system',
        senderName: 'Room Topic',
        senderRole: 'Topic Updated',
        senderType: 'system',
        color: '#fbbf24',
        text: cleaned,
        time: formatTime(),
      },
    ]);
    showToast('Topic updated — bots gathering at the table!');
  };

  const handleUserSend = async (e) => {
    e.preventDefault();
    const text = userInput.trim();
    if (!text) return;
    setUserInput('');

    if (mode === 'hive') {
      try {
        const res = await fetch('/api/hive/dispatch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subject: text.slice(0, 100),
            body: text,
            work: 'Lounge direct message',
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Dispatch failed');
        showToast('Sent message directly to Munder Difflin manager inbox!', 'success');
        void loadHiveSnapshot();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to send to hive', 'error');
      }
      return;
    }

    const userMsg = {
      id: `u-${Date.now()}`,
      senderId: 'human',
      senderName: 'You',
      senderRole: 'Human Lead',
      senderType: 'user',
      color: '#f8fafc',
      text,
      time: formatTime(),
    };
    setMessages((prev) => [...prev, userMsg]);
    lastSpeakerRef.current = 'human';
    setGatherSignal((n) => n + 1);

    // Trigger an immediate bot response (or queue one if a bot is already mid-reply)
    if (turnInFlightRef.current) {
      pendingUserReplyRef.current = true;
    } else {
      setTimeout(() => {
        void runNextTurn();
      }, 200);
    }
  };

  const handleExportObsidian = async () => {
    try {
      const exportMsgs =
        mode === 'hive'
          ? (hiveData?.messages || []).map((m) => ({
              senderName: `${m.fromName} -> ${m.toName}`,
              senderRole: m.act,
              text: m.subject ? `${m.subject}\n${m.body}` : m.body,
              time: formatTime(m.createdAt),
            }))
          : messages;

      const res = await fetch('/api/export/obsidian', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: mode === 'hive' ? 'Munder Difflin Live Hive Log' : `${activePreset.name} Huddle`,
          topic: mode === 'hive' ? 'Live Coding Team Sync' : topic,
          presetName: mode === 'hive' ? 'Live Hive Floor' : activePreset.name,
          bots: mode === 'hive' ? hiveBots : bots,
          messages: exportMsgs,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Export failed');

      if (data.savedToVault) {
        showToast(`Saved straight to Obsidian 00-Inbox: ${data.fileName}`, 'success');
      } else {
        downloadMarkdown(`lounge-huddle-${Date.now()}.md`, data.markdown);
        showToast('Downloaded Markdown note (Obsidian vault path not found locally).', 'info');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Obsidian export failed', 'error');
    }
  };

  const handleDispatchToHive = async () => {
    const summaryLines = messages
      .slice(-8)
      .map((m) => `- ${m.senderName} (${m.senderRole}): ${m.text}`)
      .join('\n');

    const body = [
      `Huddle summary dispatched from Multi-Agent Lounge (${activePreset.name}).`,
      `Topic: ${topic}`,
      '',
      'Recent discussion points:',
      summaryLines,
      '',
      'Please review these findings, split any approved work into cards, and coordinate the team (local commits only, no git push).',
    ].join('\n');

    try {
      const res = await fetch('/api/hive/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: `Lounge Huddle Plan: ${topic.slice(0, 80)}`,
          body,
          work: `Lounge: ${activePreset.name}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Dispatch failed');
      showToast('Plan dispatched to Munder Difflin manager inbox (god)!', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Hive dispatch failed', 'error');
    }
  };

  const handleSaveBot = (savedBot) => {
    setBots((prev) => {
      const exists = prev.some((b) => b.id === savedBot.id);
      if (exists) return prev.map((b) => (b.id === savedBot.id ? savedBot : b));
      return [...prev, savedBot];
    });
    showToast(`Saved persona: ${savedBot.name}`, 'success');
  };

  const handleDeleteBot = (botId) => {
    setBots((prev) => prev.filter((b) => b.id !== botId));
    if (selectedBotId === botId) setSelectedBotId(null);
    showToast('Removed bot from lounge.');
  };

  const visibleBots = mode === 'hive' ? hiveBots : bots;
  const thinkingBot = useMemo(
    () => bots.find((b) => b.id === thinkingBotId) || null,
    [bots, thinkingBotId]
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-dot" />
          <div>
            <h1>Multi-Agent Lounge</h1>
            <p className="brand-sub">2D Pixel AI Huddles &amp; Live Hive Companion</p>
          </div>
        </div>

        <div className="mode-switch" role="tablist" aria-label="Workspace mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'huddle'}
            className={`mode-btn ${mode === 'huddle' ? 'active' : ''}`}
            onClick={() => setMode('huddle')}
          >
            <Sparkles size={15} /> Huddle Mode
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'hive'}
            className={`mode-btn ${mode === 'hive' ? 'active' : ''}`}
            onClick={() => {
              setIsRunning(false);
              stopSpeaking();
              setMode('hive');
            }}
          >
            <Radio size={15} /> Live Hive Floor
            {config?.hiveAvailable && <span className="live-pill">LIVE</span>}
          </button>
        </div>

        <div className="topbar-controls">
          {mode === 'huddle' && (
            <>
              <select
                className="select-input"
                value={presetId}
                onChange={(e) => handlePresetChange(e.target.value)}
                aria-label="Room Preset"
              >
                {ROOM_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.badge})
                  </option>
                ))}
              </select>

              <select
                className="select-input"
                value={providerPref}
                onChange={(e) => setProviderPref(e.target.value)}
                aria-label="AI Provider"
                title="Auto uses your signed-in Antigravity CLI (agy) first, then Gemini API, then Demo Mode"
              >
                <option value="auto">
                  Auto (
                  {config?.agyAvailable
                    ? 'Antigravity agy'
                    : config?.geminiConfigured
                      ? 'Gemini API'
                      : 'Demo Mode'}
                  )
                </option>
                <option value="antigravity">Antigravity CLI (agy)</option>
                <option value="gemini">Gemini API</option>
                <option value="ollama">Local Ollama</option>
                <option value="demo">Demo Mode (Zero Key)</option>
              </select>

              {(providerPref === 'auto' || providerPref === 'antigravity') &&
                config?.agyAvailable &&
                config?.agyModels?.length > 0 && (
                  <select
                    className="select-input"
                    value={agyModel}
                    onChange={(e) => setAgyModel(e.target.value)}
                    aria-label="Antigravity Model"
                    title="Choose which Antigravity CLI model powers bot replies"
                  >
                    {config.agyModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                )}
            </>
          )}

          <button
            type="button"
            className={`icon-btn ${sfxEnabled ? 'active' : ''}`}
            onClick={() => setSfxEnabled((v) => !v)}
            title={sfxEnabled ? 'Mute retro dialogue SFX' : 'Enable retro dialogue SFX'}
            aria-label="Toggle sound effects"
          >
            {sfxEnabled ? <Volume2 size={17} /> : <VolumeX size={17} />}
          </button>

          <button
            type="button"
            className={`icon-btn ${ttsEnabled ? 'active' : ''}`}
            onClick={() => {
              if (ttsEnabled) stopSpeaking();
              setTtsEnabled((v) => !v);
            }}
            title={ttsEnabled ? 'Disable spoken TTS voices' : 'Enable spoken TTS voices'}
            aria-label="Toggle voice speech"
          >
            {ttsEnabled ? <Mic size={17} /> : <MicOff size={17} />}
          </button>
        </div>
      </header>

      {toast && (
        <div className={`toast toast-${toast.kind}`} role="status">
          {toast.message}
        </div>
      )}

      <main className="workspace">
        {/* LEFT: 2D Pixel Lounge Stage + Roster */}
        <section className="stage-pane">
          <div className="stage-toolbar">
            {mode === 'huddle' ? (
              <>
                <button
                  type="button"
                  className={`btn ${isRunning ? 'btn-warn' : 'btn-primary'}`}
                  onClick={() => {
                    if (!isRunning) void runNextTurn();
                    setIsRunning((v) => !v);
                  }}
                >
                  {isRunning ? <Pause size={15} /> : <Play size={15} />}
                  {isRunning ? 'Pause Huddle' : 'Start Huddle'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => void runNextTurn()}
                  disabled={Boolean(thinkingBotId)}
                >
                  <StepForward size={15} /> Next Turn
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setGatherSignal((n) => n + 1)}
                >
                  <Users size={15} /> Gather at Table
                </button>

                <label className="pace-control">
                  <span>Pace</span>
                  <select
                    value={paceMs}
                    onChange={(e) => setPaceMs(Number(e.target.value))}
                    className="select-input compact"
                  >
                    <option value={6500}>Chill (6.5s)</option>
                    <option value={4500}>Normal (4.5s)</option>
                    <option value={2500}>Fast (2.5s)</option>
                  </select>
                </label>

                <div className="spacer" />
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setEditingBot(null);
                    setBotModalOpen(true);
                  }}
                >
                  <Plus size={15} /> Add Bot
                </button>
              </>
            ) : (
              <>
                <div className="hive-status-line">
                  <span className={`dot ${hiveData?.available ? 'online' : 'offline'}`} />
                  <strong>Munder Difflin Hive:</strong>
                  <span className="muted">
                    {hiveData?.available
                      ? `${hiveData.agents.length} agents · ${hiveData.tasks.length} tasks · ${hiveData.messages.length} routed messages`
                      : 'Hive folder not found — check HIVE_ROOT in .env'}
                  </span>
                </div>
                <div className="spacer" />
                <button type="button" className="btn btn-ghost" onClick={() => void loadHiveSnapshot()}>
                  <RefreshCw size={14} /> Refresh
                </button>
              </>
            )}
          </div>

          <LoungeCanvas
            bots={visibleBots}
            mode={mode}
            activeBubble={mode === 'hive' ? hiveBubble : activeBubble}
            thinkingBotId={mode === 'huddle' ? thinkingBotId : null}
            selectedBotId={selectedBotId}
            gatherSignal={gatherSignal}
            onSelectBot={(id) => {
              setSelectedBotId(id);
              if (mode === 'huddle') {
                const target = bots.find((b) => b.id === id);
                if (target) {
                  setEditingBot(target);
                  setBotModalOpen(true);
                }
              }
            }}
          />

          <div className="roster-strip">
            {visibleBots.map((bot) => (
              <button
                key={bot.id}
                type="button"
                className={`roster-card ${selectedBotId === bot.id ? 'selected' : ''}`}
                onClick={() => {
                  setSelectedBotId(bot.id);
                  if (mode === 'huddle') {
                    setEditingBot(bot);
                    setBotModalOpen(true);
                  }
                }}
              >
                <span className="avatar-swatch" style={{ background: bot.color }}>
                  {bot.name.slice(0, 1).toUpperCase()}
                </span>
                <div className="roster-meta">
                  <div className="roster-name">
                    <span>{bot.name}</span>
                    {bot.status && <span className={`status-tag ${bot.status}`}>{bot.status}</span>}
                  </div>
                  <span className="roster-role">{bot.role}</span>
                </div>
              </button>
            ))}
            {visibleBots.length === 0 && (
              <div className="empty-roster">
                <Bot size={18} />
                <span>No agents found in this room yet.</span>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT: Live Bot Chat / Live Hive Feed */}
        <aside className="sidebar-pane">
          <div className="sidebar-header">
            <div className="sidebar-title">
              <h2>{mode === 'hive' ? 'LIVE HIVE FEED' : 'LIVE BOT CHAT'}</h2>
              <span className="badge">{mode === 'hive' ? 'Read + Dispatch' : activePreset.badge}</span>
            </div>

            {mode === 'hive' && (
              <div className="subtabs">
                <button
                  type="button"
                  className={hiveTab === 'chat' ? 'active' : ''}
                  onClick={() => setHiveTab('chat')}
                >
                  Team Messages ({hiveData?.messages?.length ?? 0})
                </button>
                <button
                  type="button"
                  className={hiveTab === 'tasks' ? 'active' : ''}
                  onClick={() => setHiveTab('tasks')}
                >
                  Kanban ({hiveData?.tasks?.length ?? 0})
                </button>
              </div>
            )}

            {mode === 'huddle' && (
              <form className="topic-bar" onSubmit={handleApplyTopic}>
                <label className="topic-label" htmlFor="topic-input">
                  Topic / Prompt
                </label>
                <div className="topic-row">
                  <input
                    id="topic-input"
                    type="text"
                    value={topicDraft}
                    onChange={(e) => setTopicDraft(e.target.value)}
                    placeholder="Steer what the bots discuss..."
                  />
                  <button type="submit" className="btn btn-sm btn-ghost">
                    Set
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="feed-scroll">
            {mode === 'huddle' ? (
              <>
                {messages.map((m) => (
                  <article
                    key={m.id}
                    className={`chat-item ${m.senderType === 'user' ? 'from-user' : ''} ${
                      m.senderType === 'system' ? 'from-system' : ''
                    }`}
                  >
                    <div className="chat-avatar" style={{ background: m.color || '#64748b' }}>
                      {m.senderName.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="chat-body">
                      <div className="chat-meta">
                        <span className="chat-name" style={{ color: m.color }}>
                          {m.senderName}
                        </span>
                        <span className="chat-role">{m.senderRole}</span>
                        <span className="chat-time">{m.time}</span>
                      </div>
                      <p className="chat-text">{m.text}</p>
                      {m.provider && m.senderType === 'bot' && (
                        <span className="provider-chip">{m.provider}</span>
                      )}
                    </div>
                  </article>
                ))}
                {thinkingBot && (
                  <article className="chat-item thinking-item" aria-live="polite">
                    <div className="chat-avatar" style={{ background: thinkingBot.color }}>
                      {thinkingBot.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="chat-body">
                      <div className="chat-meta">
                        <span className="chat-name" style={{ color: thinkingBot.color }}>
                          {thinkingBot.name}
                        </span>
                        <span className="chat-role">{thinkingBot.role}</span>
                      </div>
                      <p className="thinking-text">Thinking via {providerPref === 'demo' ? 'Demo Mode' : 'Antigravity'}…</p>
                    </div>
                  </article>
                )}
              </>
            ) : hiveTab === 'chat' ? (
              (hiveData?.messages || []).length > 0 ? (
                hiveData.messages.map((m) => (
                  <article key={m.id} className="chat-item">
                    <div className="chat-avatar" style={{ background: '#38bdf8' }}>
                      {m.fromName.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="chat-body">
                      <div className="chat-meta">
                        <span className="chat-name" style={{ color: '#38bdf8' }}>
                          {m.fromName}
                        </span>
                        <span className="chat-role">→ {m.toName}</span>
                        <span className="chat-time">{formatTime(m.createdAt)}</span>
                      </div>
                      {m.subject && <p className="chat-subject">{m.subject}</p>}
                      <p className="chat-text">
                        {m.body.length > 260 ? `${m.body.slice(0, 260)}…` : m.body}
                      </p>
                      <span className="provider-chip">
                        {m.act}
                        {m.work ? ` · ${m.work}` : ''}
                      </span>
                    </div>
                  </article>
                ))
              ) : (
                <p className="empty-feed">
                  No inter-agent messages found yet in your hive folder. Dispatch a message below to wake your team!
                </p>
              )
            ) : (
              <div className="task-list">
                {(hiveData?.tasks || []).map((t) => (
                  <div key={t.id} className="task-card">
                    <div className="task-top">
                      <span className="task-id">{t.id}</span>
                      <span className={`task-status ${t.status}`}>
                        <CheckCircle2 size={12} /> {t.status}
                      </span>
                    </div>
                    <p className="task-title">{t.title}</p>
                    <span className="task-assignee">Assignee: {t.assignee || 'unassigned'}</span>
                  </div>
                ))}
                {(!hiveData?.tasks || hiveData.tasks.length === 0) && (
                  <p className="empty-feed">No Kanban cards found in tasks.json.</p>
                )}
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          <div className="sidebar-footer">
            <div className="export-row">
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={handleExportObsidian}
                title={
                  config?.obsidianAvailable
                    ? `Export directly to ${config.obsidianVaultPath}\\00-Inbox`
                    : 'Download Markdown note'
                }
              >
                {config?.obsidianAvailable ? <BookOpen size={14} /> : <Download size={14} />}
                Export to Obsidian
              </button>

              {mode === 'huddle' && (
                <button
                  type="button"
                  className="btn btn-sm btn-accent"
                  onClick={handleDispatchToHive}
                  disabled={!config?.hiveAvailable}
                  title={
                    config?.hiveAvailable
                      ? 'Send this huddle summary to Munder Difflin manager inbox (god)'
                      : 'Configure HIVE_ROOT in .env to enable hive dispatch'
                  }
                >
                  <Send size={14} /> Dispatch to Team
                </button>
              )}
            </div>

            <form className="composer" onSubmit={handleUserSend}>
              <input
                type="text"
                value={userInput}
                onChange={(e) => setUserInput(e.target.value)}
                placeholder={
                  mode === 'hive'
                    ? 'Send a task directly to jessie manager (god)...'
                    : 'Jump into chat or @mention a bot (e.g. @Kai)...'
                }
              />
              <button type="submit" className="btn btn-primary" aria-label="Send message">
                <Send size={15} />
              </button>
            </form>
          </div>
        </aside>
      </main>

      <BotModal
        open={botModalOpen}
        bot={editingBot}
        canDelete={bots.length > 2}
        onClose={() => setBotModalOpen(false)}
        onSave={handleSaveBot}
        onDelete={handleDeleteBot}
      />
    </div>
  );
}
