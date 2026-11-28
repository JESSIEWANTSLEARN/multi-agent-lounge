import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Bot,
  CheckCircle2,
  Cpu,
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
  Square,
  StepForward,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { LoungeCanvas } from './components/LoungeCanvas.jsx';
import { BotModal } from './components/BotModal.jsx';
import { CodingTeamPanel } from './components/CodingTeamPanel.jsx';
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

  const [mode, setMode] = useState('huddle'); // 'huddle' | 'coder' | 'hive'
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
      text: 'Welcome to the lounge! Chat with 1 bot, switch to Parallel/Relay (or type @all) for everyone at once, or open Coding Team to run parallel agy coding agents on your repo.',
      time: formatTime(),
      provider: 'system',
    },
  ]);

  const [isRunning, setIsRunning] = useState(false);
  const [paceMs, setPaceMs] = useState(4500);
  const [replyMode, setReplyMode] = useState('single'); // 'single' | 'relay' | 'parallel'
  const [includeRepoContext, setIncludeRepoContext] = useState(true);
  const [providerPref, setProviderPref] = useState('auto'); // 'auto' | 'antigravity' | 'gemini' | 'ollama' | 'demo'
  const [agyModel, setAgyModel] = useState('gemini-3.8-flash-low');
  const [sfxEnabled, setSfxEnabled] = useState(true);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [thinkingBotIds, setThinkingBotIds] = useState([]);
  const [activeBubbles, setActiveBubbles] = useState([
    {
      botId: 'nova',
      text: 'Type @all to talk to all 4 of us, or open Coding Team!',
    },
  ]);
  const [selectedBotId, setSelectedBotId] = useState(null);
  const [gatherSignal, setGatherSignal] = useState(0);
  const [userInput, setUserInput] = useState('');
  const [toast, setToast] = useState(null);
  const [config, setConfig] = useState(null);

  // Bot add/edit modal state
  const [botModalOpen, setBotModalOpen] = useState(false);
  const [editingBot, setEditingBot] = useState(null);

  // Built-in Concurrent Coding Team state
  const [coderData, setCoderData] = useState(null);

  // External Munder Difflin Hive state
  const [hiveData, setHiveData] = useState(null);
  const [hiveTab, setHiveTab] = useState('chat'); // 'chat' | 'tasks'

  const chatEndRef = useRef(null);
  const turnInFlightRef = useRef(false);
  const pendingUserReplyRef = useRef(null);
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

  // Poll Built-in Concurrent Coding Team snapshot
  const loadCoderSnapshot = useCallback(async () => {
    try {
      const res = await fetch('/api/coder/snapshot');
      if (!res.ok) return;
      const data = await res.json();
      setCoderData(data);
    } catch {
      // Server offline
    }
  }, []);

  useEffect(() => {
    if (mode !== 'coder' && !(coderData?.activeCount > 0)) return undefined;
    const initTimer = setTimeout(() => {
      void loadCoderSnapshot();
    }, 0);
    const iv = setInterval(() => {
      void loadCoderSnapshot();
    }, 1800);
    return () => {
      clearTimeout(initTimer);
      clearInterval(iv);
    };
  }, [mode, coderData?.activeCount, loadCoderSnapshot]);

  // Poll External Hive snapshot while in External Hive mode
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
  }, [messages.length, hiveData?.messages?.length, thinkingBotIds.length, mode]);

  const activePreset = useMemo(
    () => ROOM_PRESETS.find((p) => p.id === presetId) || ROOM_PRESETS[0],
    [presetId]
  );

  // Merge bots with live Coding Team runtime status (working -> walks to coding desk!)
  const coderBots = useMemo(() => {
    const rtMap = new Map((coderData?.agents || []).map((a) => [a.id, a]));
    return bots.map((b) => {
      const rt = rtMap.get(b.id);
      return {
        ...b,
        status: rt?.isRunning ? 'working' : rt?.status === 'error' ? 'error' : 'idle',
        lastTool: rt?.lastTool || null,
        conversationId: rt?.conversationId || null,
        tokensUsed: rt?.tokensUsed || 0,
      };
    });
  }, [bots, coderData]);

  const coderBubbles = useMemo(() => {
    if (mode !== 'coder' || !coderData?.agents?.length) return [];
    const list = [];
    for (const a of coderData.agents) {
      if (!a.isRunning && a.lastSummary) {
        const firstLine = a.lastSummary
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find(Boolean);
        if (firstLine) {
          list.push({ botId: a.id, text: firstLine.slice(0, 120) });
        }
      }
    }
    return list.slice(-2);
  }, [mode, coderData]);

  // Map external Munder Difflin agents into 2D Lounge bot descriptors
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

  const hiveBubbles = useMemo(() => {
    if (mode !== 'hive' || !hiveData?.messages?.length) return [];
    const latest = hiveData.messages[hiveData.messages.length - 1];
    return [
      {
        botId: latest.fromId,
        text: `${latest.toName ? `@${latest.toName}: ` : ''}${latest.snippet}`,
      },
    ];
  }, [mode, hiveData]);

  const runSingleBotTurn = useCallback(
    async (forcedSpeaker = null, customMsgs = null) => {
      const currentBots = botsRef.current;
      const currentMsgs = customMsgs || messagesRef.current;
      const speaker =
        forcedSpeaker ||
        selectNextSpeaker({
          bots: currentBots,
          messages: currentMsgs,
          lastSpeakerId: lastSpeakerRef.current,
        });
      if (!speaker) return null;

      setThinkingBotIds([speaker.id]);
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
          includeRepoContext,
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
      const updated = [...currentMsgs.slice(-80), nextMsg];
      messagesRef.current = updated;
      setMessages(updated);
      setActiveBubbles([{ botId: speaker.id, text: data.text }]);

      if (sfxEnabled) playDialogueBlip(speaker.pitch || 440);
      if (ttsEnabled) speakLine(`${speaker.name} says: ${data.text}`, (speaker.pitch || 440) / 440);
      if (data.fallbackReason) showToast(data.fallbackReason, 'warn');
      return updated;
    },
    [
      topic,
      presetId,
      activePreset.name,
      providerPref,
      agyModel,
      isRunning,
      includeRepoContext,
      sfxEnabled,
      ttsEnabled,
      showToast,
    ]
  );

  const runGroupReply = useCallback(
    async (style) => {
      if (turnInFlightRef.current || mode !== 'huddle') return;
      const currentBots = botsRef.current;
      if (!currentBots.length) return;

      turnInFlightRef.current = true;
      try {
        if (style === 'parallel') {
          setThinkingBotIds(currentBots.map((b) => b.id));
          const res = await fetch('/api/chat/parallel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              speakers: currentBots,
              bots: currentBots,
              messages: messagesRef.current.slice(-12),
              topic,
              presetId,
              presetName: activePreset.name,
              preferredProvider: providerPref,
              agyModel,
              includeRepoContext,
            }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Parallel reply failed');

          const newMsgs = (data.replies || []).map((r, idx) => ({
            id: `mp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
            senderId: r.speaker.id,
            senderName: r.speaker.name,
            senderRole: r.speaker.role,
            senderType: 'bot',
            color: r.speaker.color,
            text: r.text,
            time: formatTime(),
            provider: r.providerUsed || 'demo',
            fallbackReason: r.fallbackReason || null,
          }));

          const updated = [...messagesRef.current.slice(-76), ...newMsgs];
          messagesRef.current = updated;
          setMessages(updated);
          setActiveBubbles(newMsgs.map((m) => ({ botId: m.senderId, text: m.text })));
          if (newMsgs.length) {
            lastSpeakerRef.current = newMsgs[newMsgs.length - 1].senderId;
            if (sfxEnabled) playDialogueBlip(480);
          }
          const warn = newMsgs.find((m) => m.fallbackReason)?.fallbackReason;
          if (warn) showToast(warn, 'warn');
        } else if (style === 'relay') {
          let rolling = messagesRef.current;
          for (const bot of currentBots) {
            rolling = (await runSingleBotTurn(bot, rolling)) || rolling;
          }
        } else {
          await runSingleBotTurn();
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Turn error', 'error');
        setIsRunning(false);
      } finally {
        setThinkingBotIds([]);
        turnInFlightRef.current = false;
        const queuedStyle = pendingUserReplyRef.current;
        if (queuedStyle) {
          pendingUserReplyRef.current = null;
          setTimeout(() => {
            void runGroupReply(queuedStyle);
          }, 120);
        }
      }
    },
    [
      mode,
      topic,
      presetId,
      activePreset.name,
      providerPref,
      agyModel,
      includeRepoContext,
      sfxEnabled,
      showToast,
      runSingleBotTurn,
    ]
  );

  // Autonomous conversation loop when Start Huddle is active
  useEffect(() => {
    if (!isRunning || mode !== 'huddle') return undefined;
    const timer = setInterval(() => {
      void runGroupReply('single');
    }, paceMs);
    return () => clearInterval(timer);
  }, [isRunning, mode, paceMs, runGroupReply]);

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
        text: `Switched room to "${preset.name}". Topic: "${preset.defaultTopic}". Use 1 Bot, Relay, or Parallel below!`,
        time: formatTime(),
        provider: 'system',
      },
    ]);
    setActiveBubbles([{ botId: starter.id, text: `Ready for ${preset.name}!` }]);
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
    const nextMessages = [...messagesRef.current, userMsg];
    messagesRef.current = nextMessages;
    setMessages(nextMessages);
    lastSpeakerRef.current = 'human';
    setGatherSignal((n) => n + 1);

    // `@all` or `@everyone` triggers parallel group reply automatically; `@BotName` targets that single bot
    const mentionsAll = /@(all|everyone|team)\b/i.test(text);
    const mentionsSpecificBot = botsRef.current.some((b) => {
      const escaped = b.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`@${escaped}\\b`, 'i').test(text);
    });
    const chosenStyle = mentionsAll ? 'parallel' : mentionsSpecificBot ? 'single' : replyMode;

    if (turnInFlightRef.current) {
      pendingUserReplyRef.current = chosenStyle;
    } else {
      setTimeout(() => {
        void runGroupReply(chosenStyle);
      }, 160);
    }
  };

  // --- Built-in Concurrent Coding Team Handlers ---
  const handleCoderUpdateConfig = async (patch) => {
    try {
      const res = await fetch('/api/coder/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Config update failed');
      showToast('Coding workspace updated.', 'success');
      await loadCoderSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Workspace update failed', 'error');
    }
  };

  const handleCoderRunAgent = async (bot, promptText) => {
    try {
      const res = await fetch(`/api/coder/agents/${encodeURIComponent(bot.id)}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bot,
          bots,
          title: promptText.slice(0, 90),
          prompt: promptText,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to start coding agent');
      setSelectedBotId(bot.id);
      showToast(`${bot.name} started ${data.task?.id || 'coding task'}!`, 'success');
      await loadCoderSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to start agent', 'error');
    }
  };

  const handleCoderStopAgent = async (botId) => {
    try {
      await fetch(`/api/coder/agents/${encodeURIComponent(botId)}/stop`, { method: 'POST' });
      showToast('Stopped coding agent.');
      await loadCoderSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Stop failed', 'error');
    }
  };

  const handleCoderStopAll = async () => {
    const running = (coderData?.agents || []).filter((a) => a.isRunning);
    await Promise.all(
      running.map((a) => fetch(`/api/coder/agents/${encodeURIComponent(a.id)}/stop`, { method: 'POST' }))
    );
    showToast(`Stopped ${running.length} running agent(s).`);
    await loadCoderSnapshot();
  };

  const handleCoderResetSession = async (botId) => {
    try {
      const res = await fetch(`/api/coder/agents/${encodeURIComponent(botId)}/reset`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reset failed');
      showToast('Cleared agent session memory — next run starts fresh.');
      await loadCoderSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Reset failed', 'error');
    }
  };

  const handleCoderDispatchAll = async (objectiveText) => {
    try {
      const res = await fetch('/api/coder/dispatch-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bots, objective: objectiveText }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Parallel dispatch failed');
      const count = data.launched?.length ?? 0;
      showToast(`Launched ${count} coding agent(s) in parallel!`, 'success');
      if (data.launched?.[0]?.id) setSelectedBotId(data.launched[0].id);
      await loadCoderSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Parallel dispatch failed', 'error');
    }
  };

  const handleCoderSendMessage = async (toBot, body) => {
    try {
      const res = await fetch('/api/coder/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromId: 'human',
          fromName: 'You',
          toBot,
          bots,
          subject: body.slice(0, 80),
          body,
          autoWake: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Message failed');
      showToast(
        data.queuedOnly
          ? `Queued inbox message for ${toBot.name}.`
          : `Sent inbox message and woke ${toBot.name}!`,
        'success'
      );
      await loadCoderSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Inbox send failed', 'error');
    }
  };

  const handleCoderDeleteTask = async (taskId) => {
    try {
      const res = await fetch(`/api/coder/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Delete failed');
      await loadCoderSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const handleCoderOrchestrate = async (objectiveText) => {
    try {
      const res = await fetch('/api/coder/orchestrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bots, objective: objectiveText }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Orchestrator failed');
      if (data.agent?.id) setSelectedBotId(data.agent.id);
      showToast(`${data.agent?.name || 'Lead'} is orchestrating and delegating via outbox/inbox!`, 'success');
      await loadCoderSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Orchestrator failed', 'error');
    }
  };

  const handleCoderResetBreaker = async (botId) => {
    try {
      await fetch(`/api/coder/breaker/${encodeURIComponent(botId)}/reset`, { method: 'POST' });
      showToast('Circuit breaker reset.', 'success');
      await loadCoderSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Breaker reset failed', 'error');
    }
  };

  const handleCoderAnswerAsk = async (askId, answer) => {
    try {
      const res = await fetch('/api/coder/ask/answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ askId, answer, bots }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Answer failed');
      showToast('Decision recorded — waking agent!', 'success');
      await loadCoderSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to submit answer', 'error');
    }
  };

  const handleCoderSaveBoard = async (board) => {
    try {
      const res = await fetch('/api/coder/board', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ board }),
      });
      if (!res.ok) throw new Error('Failed to save board.md');
      showToast('Saved shared blackboard (board.md)!', 'success');
      await loadCoderSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Save failed', 'error');
    }
  };

  const handleCoderSaveMemory = async (agentId, memory) => {
    try {
      const res = await fetch(`/api/coder/memory/${encodeURIComponent(agentId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memory }),
      });
      if (!res.ok) throw new Error('Failed to save memory.md');
      showToast('Saved agent long-term memory.md!', 'success');
      await loadCoderSnapshot();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Save failed', 'error');
    }
  };

  const handleSendHuddleToCodingTeam = async () => {
    const summaryLines = messages
      .filter((m) => m.provider !== 'system')
      .slice(-6)
      .map((m) => `- ${m.senderName} (${m.senderRole}): ${m.text}`)
      .join('\n');
    const objective = summaryLines
      ? `${topic}\n\nHuddle decisions:\n${summaryLines}`
      : topic;

    setIsRunning(false);
    stopSpeaking();
    setMode('coder');
    await handleCoderDispatchAll(objective);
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
          : mode === 'coder'
            ? (coderData?.tasks || []).map((t) => ({
                senderName: `${t.assigneeName} (${t.id})`,
                senderRole: `${t.status} · ${t.mode}`,
                text: `${t.title}\n\n${t.resultSummary || t.description}`,
                time: formatTime(t.updatedAt),
              }))
            : messages;

      const res = await fetch('/api/export/obsidian', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title:
            mode === 'hive'
              ? 'Munder Difflin External Hive Log'
              : mode === 'coder'
                ? 'Coding Team Parallel Report'
                : `${activePreset.name} Huddle`,
          topic:
            mode === 'coder'
              ? `Workspace: ${coderData?.config?.projectRoot || ''}`
              : mode === 'hive'
                ? 'Live Coding Team Sync'
                : topic,
          presetName:
            mode === 'coder'
              ? 'Concurrent Coding Team'
              : mode === 'hive'
                ? 'External Hive'
                : activePreset.name,
          bots: mode === 'hive' ? hiveBots : bots,
          messages: exportMsgs,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Export failed');

      if (data.savedToVault) {
        showToast(`Saved straight to Obsidian 00-Inbox: ${data.fileName}`, 'success');
      } else {
        downloadMarkdown(`lounge-export-${Date.now()}.md`, data.markdown);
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

  const visibleBots = mode === 'hive' ? hiveBots : mode === 'coder' ? coderBots : bots;
  const thinkingBots = useMemo(
    () => bots.filter((b) => thinkingBotIds.includes(b.id)),
    [bots, thinkingBotIds]
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-dot" />
          <div>
            <h1>Multi-Agent Lounge</h1>
            <p className="brand-sub">2D Pixel AI Huddles &amp; Concurrent Coding Team</p>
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
            <Sparkles size={14} /> Huddle
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'coder'}
            className={`mode-btn ${mode === 'coder' ? 'active' : ''}`}
            onClick={() => {
              setIsRunning(false);
              stopSpeaking();
              setMode('coder');
            }}
          >
            <Cpu size={14} /> Coding Team
            {coderData?.activeCount > 0 && <span className="live-pill warn">{coderData.activeCount}</span>}
            {coderData?.openAskCount > 0 && <span className="live-pill danger">{coderData.openAskCount}?</span>}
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
            <Radio size={14} /> External Hive
            {config?.hiveAvailable && <span className="live-pill">LIVE</span>}
          </button>
        </div>

        <div className="topbar-controls">
          {mode !== 'hive' && (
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
          )}

          {mode === 'huddle' && (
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
          )}

          {mode !== 'hive' &&
            (mode === 'coder' || providerPref === 'auto' || providerPref === 'antigravity') &&
            config?.agyAvailable &&
            config?.agyModels?.length > 0 && (
              <select
                className="select-input"
                value={agyModel}
                onChange={(e) => {
                  const next = e.target.value;
                  setAgyModel(next);
                  if (mode === 'coder') {
                    void handleCoderUpdateConfig({ model: next });
                  }
                }}
                aria-label="Antigravity Model"
                title="Choose which Antigravity CLI model powers bots & coding agents"
              >
                {config.agyModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            )}

          <button
            type="button"
            className={`icon-btn ${sfxEnabled ? 'active' : ''}`}
            onClick={() => setSfxEnabled((v) => !v)}
            title={sfxEnabled ? 'Mute retro dialogue SFX' : 'Enable retro dialogue SFX'}
            aria-label="Toggle sound effects"
          >
            {sfxEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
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
            {ttsEnabled ? <Mic size={16} /> : <MicOff size={16} />}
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
                    if (!isRunning) void runGroupReply('single');
                    setIsRunning((v) => !v);
                  }}
                >
                  {isRunning ? <Pause size={15} /> : <Play size={15} />}
                  {isRunning ? 'Pause Huddle' : 'Start Huddle'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => void runGroupReply('single')}
                  disabled={thinkingBotIds.length > 0}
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
            ) : mode === 'coder' ? (
              <>
                <div className="hive-status-line">
                  <span className={`dot ${coderData?.agyAvailable ? 'online' : 'offline'}`} />
                  <strong>Coding Team:</strong>
                  <span className="muted">
                    {coderData?.activeCount > 0
                      ? `${coderData.activeCount} agy agent(s) working in parallel`
                      : `Idle · click an avatar or dispatch tasks below`}
                  </span>
                </div>
                <div className="spacer" />
                {coderData?.activeCount > 0 && (
                  <button type="button" className="btn btn-danger" onClick={() => void handleCoderStopAll()}>
                    <Square size={13} /> Stop All
                  </button>
                )}
                <button type="button" className="btn btn-ghost" onClick={() => void loadCoderSnapshot()}>
                  <RefreshCw size={14} /> Refresh
                </button>
              </>
            ) : (
              <>
                <div className="hive-status-line">
                  <span className={`dot ${hiveData?.available ? 'online' : 'offline'}`} />
                  <strong>External Munder Difflin Hive:</strong>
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
            activeBubbles={mode === 'hive' ? hiveBubbles : mode === 'coder' ? coderBubbles : activeBubbles}
            thinkingBotIds={mode === 'huddle' ? thinkingBotIds : []}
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
                  <span className="roster-role">
                    {mode === 'coder' && bot.lastTool ? bot.lastTool : bot.role}
                  </span>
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

        {/* RIGHT: Live Bot Chat / Concurrent Coding Team / External Hive Feed */}
        <aside className="sidebar-pane">
          {mode === 'coder' ? (
            <CodingTeamPanel
              bots={bots}
              coderData={coderData}
              selectedBotId={selectedBotId}
              onSelectBot={setSelectedBotId}
              onUpdateConfig={handleCoderUpdateConfig}
              onRunAgent={handleCoderRunAgent}
              onStopAgent={handleCoderStopAgent}
              onResetSession={handleCoderResetSession}
              onResetBreaker={handleCoderResetBreaker}
              onOrchestrate={handleCoderOrchestrate}
              onDispatchAll={handleCoderDispatchAll}
              onSendMessage={handleCoderSendMessage}
              onAnswerAsk={handleCoderAnswerAsk}
              onSaveBoard={handleCoderSaveBoard}
              onSaveMemory={handleCoderSaveMemory}
              onDeleteTask={handleCoderDeleteTask}
              onExportObsidian={handleExportObsidian}
              obsidianAvailable={Boolean(config?.obsidianAvailable)}
            />
          ) : (
            <>
              <div className="sidebar-header">
                <div className="sidebar-title">
                  <h2>{mode === 'hive' ? 'EXTERNAL HIVE FEED' : 'LIVE BOT CHAT'}</h2>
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
                    {thinkingBots.length > 0 && (
                      <article className="chat-item thinking-item" aria-live="polite">
                        <div
                          className="chat-avatar"
                          style={{ background: thinkingBots[0].color }}
                        >
                          {thinkingBots.length > 1 ? thinkingBots.length : thinkingBots[0].name.slice(0, 1)}
                        </div>
                        <div className="chat-body">
                          <div className="chat-meta">
                            <span className="chat-name" style={{ color: thinkingBots[0].color }}>
                              {thinkingBots.map((b) => b.name).join(', ')}
                            </span>
                            <span className="chat-role">
                              {thinkingBots.length > 1 ? 'Parallel Agents' : thinkingBots[0].role}
                            </span>
                          </div>
                          <p className="thinking-text">
                            {thinkingBots.length > 1
                              ? `All ${thinkingBots.length} agents thinking concurrently via ${
                                  providerPref === 'demo' ? 'Demo Mode' : 'Antigravity'
                                }…`
                              : `Thinking via ${providerPref === 'demo' ? 'Demo Mode' : 'Antigravity'}…`}
                          </p>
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
                      No inter-agent messages found yet in your external hive folder. Dispatch a message below to wake your team!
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
                    Obsidian
                  </button>

                  {mode === 'huddle' && (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm btn-accent"
                        onClick={() => void handleSendHuddleToCodingTeam()}
                        title="Send this huddle plan to your built-in Coding Team and run all 4 agents in parallel"
                      >
                        <Zap size={13} /> Code Plan
                      </button>

                      {config?.hiveAvailable && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={handleDispatchToHive}
                          title="Send this huddle summary to external Munder Difflin manager inbox (god)"
                        >
                          <Send size={13} /> External Hive
                        </button>
                      )}
                    </>
                  )}
                </div>

                {mode === 'huddle' && (
                  <div className="reply-mode-row" role="group" aria-label="Bot reply mode">
                    <span className="reply-mode-label">Replies:</span>
                    <button
                      type="button"
                      className={`chip-btn ${replyMode === 'single' ? 'active' : ''}`}
                      onClick={() => setReplyMode('single')}
                    >
                      1 Bot
                    </button>
                    <button
                      type="button"
                      className={`chip-btn ${replyMode === 'relay' ? 'active' : ''}`}
                      onClick={() => setReplyMode('relay')}
                      title="All bots answer one after another, reacting to each other"
                    >
                      All · Relay
                    </button>
                    <button
                      type="button"
                      className={`chip-btn ${replyMode === 'parallel' ? 'active' : ''}`}
                      onClick={() => setReplyMode('parallel')}
                      title="All bots run concurrently at the same time with simultaneous bubbles"
                    >
                      All · Parallel
                    </button>
                    <button
                      type="button"
                      className={`chip-btn ${includeRepoContext ? 'active-repo' : ''}`}
                      onClick={() => setIncludeRepoContext((v) => !v)}
                      title="Share active repo README/files + pasted public GitHub URLs with Huddle bots"
                      style={{ marginLeft: 'auto' }}
                    >
                      Repo Context {includeRepoContext ? 'ON' : 'OFF'}
                    </button>
                  </div>
                )}

                <form className="composer" onSubmit={handleUserSend}>
                  <input
                    type="text"
                    value={userInput}
                    onChange={(e) => setUserInput(e.target.value)}
                    placeholder={
                      mode === 'hive'
                        ? 'Send a task directly to external manager (god)...'
                        : 'Chat, @Name for one bot, or @all for everyone...'
                    }
                  />
                  <button type="submit" className="btn btn-primary" aria-label="Send message">
                    <Send size={15} />
                  </button>
                </form>
              </div>
            </>
          )}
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
