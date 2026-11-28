import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { AGY_MODEL_CHOICES, resolveAgyBinary } from './aiRouter.js';
import { CircuitBreaker } from './breaker.js';
import { HarnessHive, redactSecrets, safeReadJson, safeWriteJson } from './harnessHive.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOUNGE_HIVE_DIR = path.resolve(__dirname, '..', '.lounge-hive');

const VALID_MODES = new Set(['plan', 'accept-edits', 'auto']);
const ALLOWED_MODELS = new Set(AGY_MODEL_CHOICES.map((m) => m.id));
const MAX_LOGS_PER_AGENT = 180;
const MAX_TASKS = 80;

function nowIso() {
  return new Date().toISOString();
}

function killProcessTree(proc) {
  if (!proc || proc.killed || !proc.pid) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {});
  } else {
    try {
      proc.kill('SIGTERM');
    } catch {
      // Ignore already exited
    }
  }
}

function extractStepDetail(stepUpdate) {
  const stepType = String(stepUpdate?.step_type || '').trim();
  const state = String(stepUpdate?.state || '').trim();
  const toolName =
    stepUpdate?.tool_name ||
    stepUpdate?.tool ||
    stepUpdate?.tool_info?.name ||
    stepUpdate?.call?.name ||
    stepUpdate?.name ||
    '';

  const params = stepUpdate?.tool_info?.parameters;
  let paramHint = '';
  if (params && typeof params === 'object') {
    const firstVal =
      params.Path ||
      params.TargetFile ||
      params.AbsolutePath ||
      params.SearchDirectory ||
      params.Query ||
      params.CommandLine ||
      Object.values(params).find((v) => typeof v === 'string');
    if (typeof firstVal === 'string' && firstVal.trim()) {
      const compact = firstVal.replace(/\s+/g, ' ').trim();
      paramHint = compact.length > 64 ? `${compact.slice(0, 61)}…` : compact;
    }
  }

  const hasError = state === 'ERROR' || Boolean(stepUpdate?.tool_info?.error);
  const errorMessage = stepUpdate?.tool_info?.error?.message || '';
  const label = toolName || stepType || 'step';
  const textDelta = typeof stepUpdate?.text_delta === 'string' ? stepUpdate.text_delta : '';
  return { label, state, paramHint, textDelta, hasError, errorMessage };
}

function parseDirectives(text, knownBots, senderId) {
  const messages = [];
  const memories = [];
  const humanQuestions = [];
  if (!text) return { messages, memories, humanQuestions };

  const lines = String(text).split(/\r?\n/);
  for (const rawLine of lines) {
    // Strip optional markdown list bullets, quotes, bold stars, or wrapping backticks
    const normalized = rawLine
      .trim()
      .replace(/^(?:[-*+]\s+|\d+\.\s+|>\s*)+/, '')
      .replace(/^`+|`+$/g, '')
      .replace(/\*\*/g, '')
      .trim();

    const msgMatch = normalized.match(/^(?:MESSAGE|SEND|HANDOFF|DELEGATE)\s+@([A-Za-z0-9._ -]{1,28})\s*:\s*(.+)$/i);
    if (msgMatch && Array.isArray(knownBots)) {
      const targetKey = msgMatch[1].trim().toLowerCase();
      const body = msgMatch[2].replace(/`+$/g, '').trim();
      const target = knownBots.find(
        (b) => b.id !== senderId && (b.name.toLowerCase() === targetKey || b.id.toLowerCase() === targetKey)
      );
      if (target && body) {
        messages.push({ toBot: target, body });
      }
      continue;
    }

    const memMatch = normalized.match(/^REMEMBER\s*:\s*(.+)$/i);
    if (memMatch && memMatch[1].trim()) {
      memories.push(memMatch[1].replace(/`+$/g, '').trim());
      continue;
    }

    const askMatch = normalized.match(/^ASK_HUMAN\s*:\s*(.+)$/i);
    if (askMatch && askMatch[1].trim()) {
      humanQuestions.push(askMatch[1].replace(/`+$/g, '').trim());
    }
  }
  return { messages, memories, humanQuestions };
}

export class CodingTeamManager {
  constructor(env = process.env) {
    this.env = env;
    this.hive = new HarnessHive(LOUNGE_HIVE_DIR);
    this.breaker = new CircuitBreaker({
      enabled: true,
      hardStop: true,
      repeatedToolLimit: 6,
      errorStormLimit: 4,
      tokenCapPerAgent: 250_000,
    });
    this.hiveDir = this.hive.hiveDir;
    this.statePath = path.join(this.hiveDir, 'state.json');

    const savedState = safeReadJson(this.statePath, {});
    const defaultProject = (env.PROJECT_ROOT || '').trim() || path.resolve(__dirname, '..');

    this.config = {
      projectRoot:
        savedState?.config?.projectRoot && fs.existsSync(savedState.config.projectRoot)
          ? savedState.config.projectRoot
          : fs.existsSync(defaultProject)
            ? defaultProject
            : path.resolve(__dirname, '..'),
      executionMode: VALID_MODES.has(savedState?.config?.executionMode)
        ? savedState.config.executionMode
        : 'plan',
      model: ALLOWED_MODELS.has(savedState?.config?.model)
        ? savedState.config.model
        : (env.AGY_MODEL || 'gemini-3.8-flash-low').trim(),
      autoWakeOnMail: savedState?.config?.autoWakeOnMail ?? true,
    };

    this.knownBots = [];
    this.agents = new Map();
    const savedAgents = savedState?.agents && typeof savedState.agents === 'object' ? savedState.agents : {};
    for (const [id, info] of Object.entries(savedAgents)) {
      this.agents.set(id, {
        id,
        name: info.name || id,
        role: info.role || 'Coding Agent',
        isGod: Boolean(info.isGod),
        status: 'idle',
        conversationId: info.conversationId || null,
        workspaceForSession: info.workspaceForSession || null,
        lastTool: info.lastTool || null,
        lastSummary: info.lastSummary || '',
        lastError: null,
        currentTaskId: null,
        runsCount: Number(info.runsCount || 0),
        tokensUsed: Number(info.tokensUsed || 0),
        startedAt: null,
        updatedAt: info.updatedAt || nowIso(),
        logs: Array.isArray(info.logs) ? info.logs.slice(-60) : [],
      });
    }

    this.tasks = this.hive.readTasks().map((t) =>
      t.status === 'working' ? { ...t, status: 'stopped', updatedAt: nowIso() } : t
    );
    this.asks = Array.isArray(savedState?.asks) ? savedState.asks.slice(-40) : [];
    this.activeProcesses = new Map();
    this.taskCounter = this.tasks.reduce((max, t) => {
      const m = String(t.id || '').match(/(\d+)$/);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);

    this.persist();

    // Background Munder Difflin-style outbox -> inbox router loop
    this.routerTimer = setInterval(() => {
      this.tickRouter();
    }, 2200);
    if (typeof this.routerTimer.unref === 'function') {
      this.routerTimer.unref();
    }
  }

  persist() {
    const serializedAgents = {};
    for (const [id, a] of this.agents.entries()) {
      serializedAgents[id] = {
        id: a.id,
        name: a.name,
        role: a.role,
        isGod: Boolean(a.isGod),
        conversationId: a.conversationId,
        workspaceForSession: a.workspaceForSession,
        lastTool: a.lastTool,
        lastSummary: a.lastSummary,
        runsCount: a.runsCount,
        tokensUsed: a.tokensUsed,
        updatedAt: a.updatedAt,
        logs: a.logs.slice(-60),
      };
    }
    safeWriteJson(this.statePath, {
      config: this.config,
      agents: serializedAgents,
      asks: this.asks.slice(-40),
      updatedAt: nowIso(),
    });
    this.hive.writeTasks(this.tasks);
    this.hive.syncRegistry(
      [...this.agents.values()].map((a) => ({
        ...a,
        isRunning: this.activeProcesses.has(a.id),
        breaker: this.breaker.getState(a.id),
      })),
      this.config.projectRoot
    );
  }

  syncKnownBots(bots = []) {
    if (!Array.isArray(bots) || bots.length === 0) return;
    this.knownBots = bots.map((b, idx) => ({
      ...b,
      isGod: b.isGod ?? idx === 0,
    }));
    for (const b of this.knownBots) {
      this.ensureAgent(b);
    }
  }

  ensureAgent(bot) {
    const id = String(bot.id);
    const isGod = Boolean(bot.isGod);
    let agent = this.agents.get(id);
    if (!agent) {
      agent = {
        id,
        name: bot.name || id,
        role: bot.role || 'Coding Agent',
        isGod,
        status: 'idle',
        conversationId: null,
        workspaceForSession: null,
        lastTool: null,
        lastSummary: '',
        lastError: null,
        currentTaskId: null,
        runsCount: 0,
        tokensUsed: 0,
        startedAt: null,
        updatedAt: nowIso(),
        logs: [],
      };
      this.agents.set(id, agent);
    } else {
      if (bot.name) agent.name = bot.name;
      if (bot.role) agent.role = bot.role;
      if (bot.isGod !== undefined) agent.isGod = Boolean(bot.isGod);
    }
    this.hive.ensureAgentWorkspace(agent, { cwd: this.config.projectRoot, isGod: agent.isGod });
    return agent;
  }

  appendLog(agentId, kind, text) {
    const agent = this.agents.get(agentId);
    if (!agent) return;
    const clean = redactSecrets(String(text || '').replace(/\r\n/g, '\n').trim());
    if (!clean) return;
    const entry = { ts: nowIso(), kind, text: clean.slice(0, 1200) };
    agent.logs.push(entry);
    if (agent.logs.length > MAX_LOGS_PER_AGENT) {
      agent.logs = agent.logs.slice(-MAX_LOGS_PER_AGENT);
    }
    try {
      fs.appendFileSync(
        path.join(this.hive.logsDir, `${agentId}.log`),
        `[${entry.ts}] (${kind}) ${entry.text}\n`,
        'utf8'
      );
    } catch {
      // Non-fatal
    }
  }

  recordHumanAsk({ fromId, fromName, question, taskId = null }) {
    const cleanQ = redactSecrets(String(question || '').trim());
    if (!cleanQ) return null;
    const ask = {
      id: `ask-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      fromId,
      fromName: fromName || fromId,
      taskId,
      q: cleanQ,
      a: null,
      askedAt: nowIso(),
      answeredAt: null,
    };
    this.asks.unshift(ask);
    this.asks = this.asks.slice(0, 40);
    if (taskId) {
      const task = this.tasks.find((t) => t.id === taskId);
      if (task) {
        task.status = 'blocked';
        task.humanQA = [...(task.humanQA || []), { id: ask.id, q: cleanQ, from: fromName, askedAt: ask.askedAt }];
        task.updatedAt = nowIso();
      }
    }
    this.hive.appendEvent({ type: 'human_ask', askId: ask.id, fromId, taskId, q: cleanQ.slice(0, 120) });
    this.persist();
    return ask;
  }

  answerHumanAsk({ askId, answer, bots = [] }) {
    this.syncKnownBots(bots);
    const ask = this.asks.find((a) => a.id === askId);
    if (!ask) throw new Error('Ask Me item not found.');
    const cleanA = String(answer || '').trim();
    if (!cleanA) throw new Error('Answer cannot be empty.');

    ask.a = cleanA;
    ask.answeredAt = nowIso();
    if (ask.taskId) {
      const task = this.tasks.find((t) => t.id === ask.taskId);
      if (task) {
        task.humanQA = (task.humanQA || []).map((entry) =>
          entry.id === askId || entry.q === ask.q ? { ...entry, a: cleanA, answeredAt: ask.answeredAt } : entry
        );
        if (task.status === 'blocked') task.status = 'todo';
        task.updatedAt = nowIso();
      }
    }

    this.hive.appendEvent({ type: 'human_answered', askId, to: ask.fromId });
    this.persist();

    const targetBot =
      this.knownBots.find((b) => b.id === ask.fromId) || this.agents.get(ask.fromId);
    if (targetBot && !this.activeProcesses.has(targetBot.id)) {
      this.startAgentTask({
        bot: targetBot,
        bots: this.knownBots,
        title: `Human decision: ${ask.q.slice(0, 64)}`,
        prompt: `You previously asked the Human Lead:\n"${ask.q}"\n\nHuman Lead's answer:\n${cleanA}\n\nProceed with this decision.`,
        fromId: 'human',
        fromName: 'You',
      });
    }
    return ask;
  }

  tickRouter() {
    const botsList =
      this.knownBots.length > 0
        ? this.knownBots
        : [...this.agents.values()].map((a) => ({ id: a.id, name: a.name, role: a.role, isGod: a.isGod }));
    if (botsList.length === 0) return;

    this.hive.drainOutboxes(botsList, {
      onEscalateHuman: (env) => {
        this.recordHumanAsk({
          fromId: env.from,
          fromName: env.fromName,
          question: env.subject ? `${env.subject}: ${env.body}` : env.body,
          taskId: env.taskId,
        });
      },
      onDeliver: (targetBot, env, deliveredPath) => {
        const bState = this.breaker.getState(targetBot.id);
        const shouldWake =
          this.config.autoWakeOnMail &&
          (env.requires_reply || env.act === 'request') &&
          bState.level !== 'stopped' &&
          !this.activeProcesses.has(targetBot.id);

        if (shouldWake) {
          this.startAgentTask({
            bot: targetBot,
            bots: botsList,
            title: env.subject || `Inbox from ${env.fromName}`,
            prompt: `Incoming ${env.act} from ${env.fromName} (hop ${env.hops}):\n\n${env.body}`,
            fromId: env.from,
            fromName: env.fromName,
            existingInboxFile: deliveredPath,
            existingEnvelope: env,
          });
        }
      },
    });
  }

  updateConfig({ projectRoot, executionMode, model, autoWakeOnMail }) {
    if (typeof projectRoot === 'string' && projectRoot.trim()) {
      const resolved = path.resolve(projectRoot.trim());
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        throw new Error(`Project directory not found: "${resolved}"`);
      }
      if (resolved !== this.config.projectRoot) {
        this.config.projectRoot = resolved;
        for (const a of this.agents.values()) {
          if (a.status !== 'working') {
            a.conversationId = null;
            a.workspaceForSession = null;
          }
        }
      }
    }
    if (typeof executionMode === 'string' && VALID_MODES.has(executionMode)) {
      this.config.executionMode = executionMode;
    }
    if (typeof model === 'string' && ALLOWED_MODELS.has(model)) {
      this.config.model = model;
    }
    if (typeof autoWakeOnMail === 'boolean') {
      this.config.autoWakeOnMail = autoWakeOnMail;
    }
    this.persist();
    return { ...this.config };
  }

  buildCodingPrompt({ bot, bots, taskTitle, taskPrompt, executionMode, isOrchestratorTurn = false }) {
    const peers = (bots || [])
      .filter((b) => b.id !== bot.id)
      .map((b) => `- @${b.name} (id: ${b.id}, role: ${b.role})`)
      .join('\n');

    const memory = this.hive.readAgentMemory(bot.id).slice(-1400).trim();
    const board = this.hive.readBoard().slice(0, 1800).trim();
    const outboxDir = path.join(this.hive.agentDir(bot.id), 'outbox');

    const modeRule =
      executionMode === 'plan'
        ? 'MODE: READ-ONLY PLAN & REVIEW. Do NOT edit project files on disk. Give exact file paths, concrete architecture/code recommendations, and concise findings.'
        : executionMode === 'accept-edits'
          ? 'MODE: ACCEPT EDITS. Read and edit project files cleanly inside this repository. Keep changes minimal and focused.'
          : 'MODE: FULL AUTO CODE & VERIFY. Inspect real files, make focused edits, and run safe lint/build/test commands inside this repository.';

    const orchestratorGuide = isOrchestratorTurn
      ? [
          'YOU ARE THE LEAD ORCHESTRATOR (isGod) FOR THIS FLOOR:',
          '- Break the human lead\'s objective into clear, non-overlapping specialist tasks.',
          '- Update the shared blackboard if editing is allowed, OR summarize the plan cleanly.',
          '- To delegate work and wake teammates AUTOMATICALLY in parallel, include one line per teammate formatted EXACTLY as:',
          '  DELEGATE @TeammateName: <concrete, self-contained task instructions for their slice>',
          '- Only delegate to teammates who are actually needed.',
        ].join('\n')
      : '';

    return [
      `You are ${bot.name} (${bot.role})${bot.isGod ? ' [Lead Orchestrator]' : ''}, a concurrent coding agent in Multi-Agent Lounge.`,
      bot.personality ? `Working style: ${bot.personality}` : '',
      `Workspace root: ${this.config.projectRoot}`,
      `Hive folder: ${this.hiveDir} (your outbox: ${outboxDir})`,
      modeRule,
      orchestratorGuide,
      peers ? `Teammates on this floor:\n${peers}` : '',
      board ? `Shared Blackboard (board.md):\n${board}` : '',
      memory ? `Your Long-Term Memory (memory.md):\n${memory}` : '',
      '',
      'Mandatory Hive & Safety Rules:',
      '- Stay strictly inside the workspace root. Never read or print secrets from .env files.',
      '- NEVER run git push or destructive git resets. Local edits and verification only.',
      '- Be concise and concrete: list exact files inspected/changed and verification results.',
      '- To save a durable takeaway to your memory.md, add a line: `REMEMBER: <short note>`',
      '- To message/wake a teammate via the hive router, add a line: `MESSAGE @Name: <brief request/handoff>`',
      '- If blocked on a critical human decision, add a line: `ASK_HUMAN: <your question>`',
      '',
      `Assigned Task: ${taskTitle}`,
      `Instructions:\n${taskPrompt}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  startAgentTask({
    bot,
    bots = [],
    title,
    prompt,
    fromId = 'human',
    fromName = 'You',
    reuseSession = true,
    isOrchestratorTurn = false,
    dependsOn = [],
    existingInboxFile = null,
    existingEnvelope = null,
  }) {
    this.syncKnownBots(bots);
    const agyBin = resolveAgyBinary(this.env);
    if (!agyBin) {
      throw new Error('Antigravity CLI (agy) was not found on this machine.');
    }
    if (!fs.existsSync(this.config.projectRoot)) {
      throw new Error(`Target project root not found: ${this.config.projectRoot}`);
    }

    const agent = this.ensureAgent(bot);
    const bState = this.breaker.getState(agent.id);
    if (bState.level === 'stopped') {
      throw new Error(`${agent.name}'s circuit breaker is tripped (${bState.reason}). Reset it first.`);
    }
    if (this.activeProcesses.has(agent.id)) {
      throw new Error(`${agent.name} is already working on a task. Stop it or wait for it to finish.`);
    }

    this.taskCounter += 1;
    const taskId = `LNG-${this.taskCounter}`;
    const cleanTitle = String(title || prompt || 'Coding Task').trim().slice(0, 110);
    const cleanPrompt = String(prompt || title || '').trim();
    if (!cleanPrompt) throw new Error('Task instructions cannot be empty.');

    const task = {
      id: taskId,
      title: cleanTitle,
      description: cleanPrompt,
      assigneeId: agent.id,
      assigneeName: agent.name,
      assigneeRole: agent.role,
      mode: this.config.executionMode,
      model: this.config.model,
      status: 'working',
      dependsOn: Array.isArray(dependsOn) ? dependsOn : [],
      humanQA: [],
      createdAt: nowIso(),
      updatedAt: nowIso(),
      resultSummary: '',
      durationSec: null,
    };
    this.tasks.push(task);
    if (this.tasks.length > MAX_TASKS) this.tasks = this.tasks.slice(-MAX_TASKS);

    let inboxFile = existingInboxFile;
    let envelope = existingEnvelope;
    if (!inboxFile) {
      envelope = this.hive.createEnvelope({
        fromId,
        fromName,
        toId: agent.id,
        toName: agent.name,
        act: 'request',
        subject: `[${taskId}] ${cleanTitle}`,
        body: cleanPrompt,
        taskId,
      });
      inboxFile = this.hive.deliverToInbox(agent.id, envelope);
    }

    const fullPrompt = this.buildCodingPrompt({
      bot: agent,
      bots: this.knownBots.length ? this.knownBots : bots,
      taskTitle: `[${taskId}] ${cleanTitle}`,
      taskPrompt: cleanPrompt,
      executionMode: this.config.executionMode,
      isOrchestratorTurn,
    });

    const args = [
      '-p',
      fullPrompt,
      '--model',
      this.config.model,
      '--output-format',
      'stream-json',
      '--print-timeout',
      '240s',
    ];

    if (this.config.executionMode === 'auto') {
      args.push('--dangerously-skip-permissions');
    } else {
      args.push('--mode', this.config.executionMode);
    }

    if (reuseSession && agent.conversationId && agent.workspaceForSession === this.config.projectRoot) {
      args.push('--conversation', agent.conversationId);
    }

    const cleanEnv = { ...process.env };
    delete cleanEnv.AGENT_ID;
    delete cleanEnv.HIVE_SOCK;
    delete cleanEnv.HIVE_ROOT;

    agent.status = 'working';
    agent.currentTaskId = taskId;
    agent.lastTool = `launching (${this.config.executionMode})`;
    agent.lastError = null;
    agent.startedAt = nowIso();
    agent.updatedAt = nowIso();
    this.appendLog(
      agent.id,
      'system',
      `Started ${taskId} [${this.config.executionMode} · ${this.config.model}] in ${this.config.projectRoot}`
    );
    this.hive.appendEvent({ type: 'task_started', taskId, agentId: agent.id, title: cleanTitle });

    const proc = spawn(agyBin, args, {
      cwd: this.config.projectRoot,
      env: cleanEnv,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    this.activeProcesses.set(agent.id, {
      proc,
      taskId,
      inboxFile,
      messageId: envelope?.id || null,
      stoppedByUser: false,
      stoppedByBreaker: false,
    });
    this.persist();

    let stdoutBuf = '';
    let finalResponse = '';
    let streamedText = '';
    let lineTextBuf = '';
    let deniedNotice = '';

    const flushLineBuf = () => {
      if (lineTextBuf.trim()) {
        this.appendLog(agent.id, 'output', lineTextBuf.trim());
      }
      lineTextBuf = '';
    };

    const enforceBreaker = (state) => {
      if (state.level === 'stopped') {
        const active = this.activeProcesses.get(agent.id);
        if (active && !active.stoppedByBreaker) {
          active.stoppedByBreaker = true;
          this.appendLog(agent.id, 'error', `Circuit breaker tripped: ${state.reason}`);
          this.hive.appendEvent({ type: 'breaker_stopped', agentId: agent.id, cause: state.cause, reason: state.reason });
          killProcessTree(active.proc);
        }
      }
    };

    const handleLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (!trimmed.startsWith('{')) {
        this.appendLog(agent.id, 'stdout', trimmed);
        return;
      }
      try {
        const evt = JSON.parse(trimmed);
        if (evt.event === 'init') {
          if (evt.conversation_id) {
            agent.conversationId = evt.conversation_id;
            agent.workspaceForSession = this.config.projectRoot;
          }
          agent.lastTool = `connected (${this.config.executionMode})`;
          agent.updatedAt = nowIso();
          this.appendLog(
            agent.id,
            'init',
            `Session ${evt.conversation_id ? evt.conversation_id.slice(0, 8) : 'ready'} · mode=${this.config.executionMode}`
          );
          return;
        }
        if (evt.event === 'step_update' && evt.step_update) {
          const { label, state, paramHint, textDelta, hasError, errorMessage } = extractStepDetail(evt.step_update);
          if (label && label !== 'user_input') {
            agent.lastTool = state ? `${label} (${state.toLowerCase()})` : label;
            agent.updatedAt = nowIso();
            if (label !== 'agent_response') {
              flushLineBuf();
              this.appendLog(
                agent.id,
                hasError ? 'error' : 'tool',
                `${label}${paramHint ? `: ${paramHint}` : ''}${state ? ` [${state}]` : ''}`
              );
              if (state === 'ACTIVE') {
                enforceBreaker(this.breaker.recordToolCall(agent.id, label, paramHint));
              }
              if (hasError) {
                enforceBreaker(this.breaker.recordError(agent.id, errorMessage || label));
              }
            }
          }
          if (textDelta) {
            streamedText += textDelta;
            lineTextBuf += textDelta;
            const parts = lineTextBuf.split('\n');
            if (parts.length > 1) {
              for (let i = 0; i < parts.length - 1; i++) {
                if (parts[i].trim()) this.appendLog(agent.id, 'output', parts[i].trim());
              }
              lineTextBuf = parts[parts.length - 1];
            }
          }
          if (label === 'agent_response' && state === 'DONE') {
            flushLineBuf();
          }
          return;
        }
        if (evt.event === 'result' && evt.result) {
          flushLineBuf();
          if (evt.result.conversation_id) {
            agent.conversationId = evt.result.conversation_id;
            agent.workspaceForSession = this.config.projectRoot;
          }
          finalResponse = String(evt.result.response || streamedText || '').trim();
          if (Array.isArray(evt.result.denied_actions) && evt.result.denied_actions.length > 0) {
            const names = evt.result.denied_actions.map((d) => d.display_name || d.action).join(', ');
            deniedNotice = `Headless permission needed for ${names} — switch Coding Team mode to "Full Auto (Code + Tools)" to allow tool execution.`;
            this.appendLog(agent.id, 'stderr', deniedNotice);
          }
          if (evt.result.error && !finalResponse) {
            deniedNotice = String(evt.result.error);
            this.appendLog(agent.id, 'error', deniedNotice);
          }
          const totalTok = Number(evt.result.usage?.total_tokens || 0);
          if (totalTok > 0) {
            agent.tokensUsed += totalTok;
            this.breaker.recordTokens(agent.id, agent.tokensUsed);
          }
          if (typeof evt.result.duration_seconds === 'number') {
            task.durationSec = Math.round(evt.result.duration_seconds * 10) / 10;
          }
          agent.updatedAt = nowIso();
          this.appendLog(
            agent.id,
            'result',
            `Finished (${evt.result.status || 'DONE'}${task.durationSec ? ` in ${task.durationSec}s` : ''}${totalTok ? `, ${totalTok} tok` : ''})`
          );
        }
      } catch {
        this.appendLog(agent.id, 'stdout', trimmed);
      }
    };

    proc.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      let nl = stdoutBuf.indexOf('\n');
      while (nl !== -1) {
        const line = stdoutBuf.slice(0, nl);
        stdoutBuf = stdoutBuf.slice(nl + 1);
        handleLine(line);
        nl = stdoutBuf.indexOf('\n');
      }
    });

    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8').trim();
      if (text) this.appendLog(agent.id, 'stderr', text);
    });

    proc.on('error', (err) => {
      this.appendLog(agent.id, 'error', err.message);
      enforceBreaker(this.breaker.recordError(agent.id, err.message));
    });

    proc.on('close', (code) => {
      if (stdoutBuf.trim()) handleLine(stdoutBuf);
      const active = this.activeProcesses.get(agent.id);
      this.activeProcesses.delete(agent.id);
      this.hive.markInboxDone(inboxFile, agent.id, active?.messageId);

      const summaryText = redactSecrets((finalResponse || streamedText || deniedNotice || '').trim());
      const stopped = Boolean(active?.stoppedByUser);
      const breakerStopped = Boolean(active?.stoppedByBreaker);

      agent.runsCount += 1;
      agent.currentTaskId = null;
      agent.startedAt = null;
      agent.updatedAt = nowIso();

      if (breakerStopped) {
        const bInfo = this.breaker.getState(agent.id);
        agent.status = 'error';
        agent.lastTool = 'breaker stopped';
        agent.lastError = bInfo.reason;
        task.status = 'stopped';
        task.resultSummary = `Stopped by circuit breaker: ${bInfo.reason}`;
      } else if (stopped) {
        agent.status = 'idle';
        agent.lastTool = 'stopped';
        task.status = 'stopped';
        task.resultSummary = 'Stopped by user.';
      } else if (code === 0) {
        agent.status = 'idle';
        agent.lastTool = 'done';
        agent.lastSummary = summaryText.slice(0, 600);
        task.status = 'done';
        task.resultSummary = summaryText.slice(0, 600) || 'Completed with no text output.';

        const reportEnv = this.hive.createEnvelope({
          fromId: agent.id,
          fromName: agent.name,
          toId: 'human',
          toName: 'You',
          act: 'done',
          subject: `Done ${taskId}: ${cleanTitle}`,
          body: summaryText || 'Task completed.',
          taskId,
          requiresReply: false,
        });
        this.hive.deliverToInbox('human', reportEnv);

        const activeRoster = this.knownBots.length ? this.knownBots : bots;
        const { messages, memories, humanQuestions } = parseDirectives(summaryText, activeRoster, agent.id);

        for (const mem of memories) {
          this.hive.appendAgentMemory(agent.id, mem);
        }

        for (const q of humanQuestions) {
          this.recordHumanAsk({
            fromId: agent.id,
            fromName: agent.name,
            question: q,
            taskId,
          });
        }

        // Write parsed MESSAGE / DELEGATE directives to this agent's outbox so the router delivers & wakes peers
        const outboxDir = path.join(this.hive.agentDir(agent.id), 'outbox');
        for (const m of messages) {
          const outEnv = this.hive.createEnvelope({
            fromId: agent.id,
            fromName: agent.name,
            toId: m.toBot.id,
            toName: m.toBot.name,
            act: 'request',
            subject: isOrchestratorTurn
              ? `Delegated by ${agent.name} (${taskId})`
              : `Handoff from ${agent.name} (${taskId})`,
            body: m.body,
            hops: Number(envelope?.hops || 0),
            requiresReply: true,
            taskId,
          });
          safeWriteJson(path.join(outboxDir, `${outEnv.id}.json`), outEnv);
        }

        this.hive.appendEvent({ type: 'task_done', taskId, agentId: agent.id, durationSec: task.durationSec });
      } else {
        agent.status = 'error';
        agent.lastTool = `exit ${code}`;
        agent.lastError = `Process exited with code ${code}`;
        task.status = 'failed';
        task.resultSummary = summaryText.slice(0, 400) || `Exited with code ${code}. Check terminal log.`;
        this.hive.appendEvent({ type: 'task_failed', taskId, agentId: agent.id, code });
      }

      task.updatedAt = nowIso();
      this.persist();

      // Immediately drain any outbox messages this agent wrote during its run!
      setTimeout(() => this.tickRouter(), 150);
    });

    return { task, agent };
  }

  askOrchestrator({ bots, objective, fromName = 'You' }) {
    this.syncKnownBots(bots);
    const cleanObjective = String(objective || '').trim();
    if (!cleanObjective) throw new Error('Enter an objective for the Lead Orchestrator.');
    const god = this.knownBots.find((b) => b.isGod) || this.knownBots[0];
    if (!god) throw new Error('No Lead Orchestrator available in this room.');

    // Update blackboard header cleanly with the new objective
    const currentBoard = this.hive.readBoard();
    const updatedBoard = `${currentBoard.trimEnd()}\n\n## Lead Objective (${nowIso().slice(0, 16).replace('T', ' ')})\n- ${cleanObjective}\n`;
    this.hive.writeBoard(updatedBoard, 'human');

    return this.startAgentTask({
      bot: god,
      bots: this.knownBots,
      title: `Orchestrate: ${cleanObjective.slice(0, 82)}`,
      prompt: cleanObjective,
      fromId: 'human',
      fromName,
      isOrchestratorTurn: true,
    });
  }

  dispatchParallelTeam({ bots, objective, fromName = 'You' }) {
    this.syncKnownBots(bots);
    const cleanObjective = String(objective || '').trim();
    if (!cleanObjective) throw new Error('Enter a coding objective to split across your team.');
    if (!Array.isArray(bots) || bots.length === 0) throw new Error('No agents available to dispatch.');

    const launched = [];
    const skipped = [];

    for (const bot of this.knownBots) {
      if (this.activeProcesses.has(bot.id)) {
        skipped.push({ id: bot.id, name: bot.name, reason: 'already working' });
        continue;
      }
      const roleSlice = [
        `Shared Team Objective: ${cleanObjective}`,
        '',
        `Your dedicated slice as ${bot.name} (${bot.role}):`,
        `- Focus strictly on the ${bot.role} responsibilities of this objective so you do not step on teammates' files.`,
        '- Inspect the real repository files first, then deliver concrete findings or scoped changes for your slice.',
      ].join('\n');

      const res = this.startAgentTask({
        bot,
        bots: this.knownBots,
        title: `${bot.role}: ${cleanObjective.slice(0, 72)}`,
        prompt: roleSlice,
        fromId: 'human',
        fromName,
      });
      launched.push({ id: bot.id, name: bot.name, taskId: res.task.id });
    }

    return { launched, skipped };
  }

  sendMessage({ fromId = 'human', fromName = 'You', toBot, bots = [], subject, body, autoWake = true }) {
    this.syncKnownBots(bots);
    if (!toBot?.id) throw new Error('Recipient agent is required.');
    const cleanBody = String(body || '').trim();
    if (!cleanBody) throw new Error('Message body cannot be empty.');
    const cleanSubject = String(subject || cleanBody.slice(0, 80)).trim();

    if (autoWake && !this.activeProcesses.has(toBot.id)) {
      return this.startAgentTask({
        bot: toBot,
        bots: this.knownBots,
        title: cleanSubject,
        prompt: cleanBody,
        fromId,
        fromName,
      });
    }

    const envelope = this.hive.createEnvelope({
      fromId,
      fromName,
      toId: toBot.id,
      toName: toBot.name || toBot.id,
      act: 'request',
      subject: cleanSubject,
      body: cleanBody,
    });
    this.hive.deliverToInbox(toBot.id, envelope);
    return { queuedOnly: true, envelope };
  }

  stopAgent(agentId) {
    const active = this.activeProcesses.get(agentId);
    if (!active) return { stopped: false };
    active.stoppedByUser = true;
    this.appendLog(agentId, 'system', 'Stop requested by user — terminating agy process.');
    killProcessTree(active.proc);
    return { stopped: true, taskId: active.taskId };
  }

  resetSession(agentId) {
    const agent = this.agents.get(agentId);
    if (!agent) return { reset: false };
    if (this.activeProcesses.has(agentId)) {
      throw new Error('Stop the agent before resetting its session.');
    }
    agent.conversationId = null;
    agent.workspaceForSession = null;
    agent.lastTool = 'fresh session';
    agent.updatedAt = nowIso();
    this.breaker.reset(agentId);
    this.appendLog(agentId, 'system', 'Cleared persistent conversation ID and reset circuit breaker.');
    this.persist();
    return { reset: true };
  }

  resetBreaker(agentId) {
    this.breaker.reset(agentId);
    const agent = this.agents.get(agentId);
    if (agent && agent.status === 'error') {
      agent.status = 'idle';
      agent.lastError = null;
      agent.lastTool = 'breaker reset';
    }
    this.persist();
    return { reset: true };
  }

  deleteTask(taskId) {
    const idx = this.tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) return false;
    if (this.tasks[idx].status === 'working') {
      throw new Error('Cannot delete an in-progress task — stop the agent first.');
    }
    this.tasks.splice(idx, 1);
    this.persist();
    return true;
  }

  async readGitSummary() {
    if (!this.config.projectRoot || !fs.existsSync(this.config.projectRoot)) {
      return { isGitRepo: false, branch: '', changedFiles: [] };
    }
    try {
      const [{ stdout: branchOut }, { stdout: statusOut }] = await Promise.all([
        execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
          cwd: this.config.projectRoot,
          windowsHide: true,
          timeout: 3000,
        }),
        execFileAsync('git', ['status', '--short'], {
          cwd: this.config.projectRoot,
          windowsHide: true,
          timeout: 3000,
        }),
      ]);
      const changedFiles = String(statusOut || '')
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter(Boolean)
        .slice(0, 30);
      return {
        isGitRepo: true,
        branch: String(branchOut || '').trim(),
        changedFiles,
      };
    } catch {
      return { isGitRepo: false, branch: '', changedFiles: [] };
    }
  }

  async readGitDiff() {
    if (!this.config.projectRoot || !fs.existsSync(this.config.projectRoot)) {
      return { ok: false, diff: '' };
    }
    try {
      const { stdout } = await execFileAsync('git', ['diff', '--stat', '--patch', '--no-color'], {
        cwd: this.config.projectRoot,
        windowsHide: true,
        timeout: 4000,
        maxBuffer: 1024 * 1024,
      });
      return {
        ok: true,
        diff: redactSecrets(String(stdout || '').slice(0, 24_000)),
      };
    } catch (err) {
      return { ok: false, diff: err instanceof Error ? err.message : 'Unable to read git diff' };
    }
  }

  async getSnapshot() {
    const git = await this.readGitSummary();
    const agents = [...this.agents.values()].map((a) => ({
      ...a,
      isRunning: this.activeProcesses.has(a.id),
      breaker: this.breaker.getState(a.id),
      memoryPreview: this.hive.readAgentMemory(a.id).slice(0, 400),
      logs: a.logs.slice(-80),
    }));
    const messages = this.hive.collectMessages();
    const openAsks = this.asks.filter((a) => !a.a);

    return {
      agyAvailable: Boolean(resolveAgyBinary(this.env)),
      hiveDir: this.hiveDir,
      config: { ...this.config },
      git,
      board: this.hive.readBoard(),
      agents,
      tasks: [...this.tasks].reverse(),
      asks: this.asks,
      openAskCount: openAsks.length,
      messages,
      events: this.hive.readEvents(40).reverse(),
      activeCount: this.activeProcesses.size,
      updatedAt: nowIso(),
    };
  }
}
