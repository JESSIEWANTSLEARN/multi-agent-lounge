import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { AGY_MODEL_CHOICES, resolveAgyBinary } from './aiRouter.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOUNGE_HIVE_DIR = path.resolve(__dirname, '..', '.lounge-hive');

const VALID_MODES = new Set(['plan', 'accept-edits', 'auto']);
const ALLOWED_MODELS = new Set(AGY_MODEL_CHOICES.map((m) => m.id));
const MAX_LOGS_PER_AGENT = 180;
const MAX_MESSAGES = 80;
const MAX_TASKS = 60;

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function safeReadJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function safeWriteJson(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function nowIso() {
  return new Date().toISOString();
}

function shortId(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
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

  const label = toolName || stepType || 'step';
  const textDelta = typeof stepUpdate?.text_delta === 'string' ? stepUpdate.text_delta : '';
  return { label, state, paramHint, textDelta };
}

function parseOutgoingMentions(text, knownBots, senderId) {
  const routed = [];
  if (!text || !Array.isArray(knownBots)) return routed;
  const lines = String(text).split(/\r?\n/);
  for (const rawLine of lines) {
    const match = rawLine.match(/^\s*(?:MESSAGE|SEND|HANDOFF)\s+@([A-Za-z0-9._ -]{1,28}):\s*(.+)$/i);
    if (!match) continue;
    const targetName = match[1].trim().toLowerCase();
    const body = match[2].trim();
    const target = knownBots.find(
      (b) => b.id !== senderId && (b.name.toLowerCase() === targetName || b.id.toLowerCase() === targetName)
    );
    if (target && body) {
      routed.push({ toId: target.id, toName: target.name, body });
    }
  }
  return routed;
}

export class CodingTeamManager {
  constructor(env = process.env) {
    this.env = env;
    this.hiveDir = LOUNGE_HIVE_DIR;
    this.statePath = path.join(this.hiveDir, 'state.json');
    this.tasksPath = path.join(this.hiveDir, 'tasks.json');
    this.logsDir = path.join(this.hiveDir, 'logs');
    this.agentsDir = path.join(this.hiveDir, 'agents');

    ensureDir(this.hiveDir);
    ensureDir(this.logsDir);
    ensureDir(this.agentsDir);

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
    };

    this.agents = new Map();
    const savedAgents = savedState?.agents && typeof savedState.agents === 'object' ? savedState.agents : {};
    for (const [id, info] of Object.entries(savedAgents)) {
      this.agents.set(id, {
        id,
        name: info.name || id,
        role: info.role || 'Coding Agent',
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

    const savedTasks = safeReadJson(this.tasksPath, { tasks: [] });
    this.tasks = Array.isArray(savedTasks?.tasks)
      ? savedTasks.tasks.map((t) =>
          t.status === 'working' ? { ...t, status: 'stopped', updatedAt: nowIso() } : t
        )
      : [];

    this.activeProcesses = new Map(); // agentId -> { proc, taskId, inboxFile }
    this.taskCounter = this.tasks.reduce((max, t) => {
      const m = String(t.id || '').match(/(\d+)$/);
      return m ? Math.max(max, Number(m[1])) : max;
    }, 0);

    this.persist();
  }

  persist() {
    const serializedAgents = {};
    for (const [id, a] of this.agents.entries()) {
      serializedAgents[id] = {
        id: a.id,
        name: a.name,
        role: a.role,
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
      updatedAt: nowIso(),
    });
    safeWriteJson(this.tasksPath, {
      tasks: this.tasks.slice(-MAX_TASKS),
      updatedAt: nowIso(),
    });
  }

  ensureAgent(bot) {
    const id = String(bot.id);
    let agent = this.agents.get(id);
    if (!agent) {
      agent = {
        id,
        name: bot.name || id,
        role: bot.role || 'Coding Agent',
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
    }
    ensureDir(path.join(this.agentsDir, id, 'inbox', '.done'));
    return agent;
  }

  appendLog(agentId, kind, text) {
    const agent = this.agents.get(agentId);
    if (!agent) return;
    const clean = String(text || '').replace(/\r\n/g, '\n').trim();
    if (!clean) return;
    const entry = { ts: nowIso(), kind, text: clean.slice(0, 1200) };
    agent.logs.push(entry);
    if (agent.logs.length > MAX_LOGS_PER_AGENT) {
      agent.logs = agent.logs.slice(-MAX_LOGS_PER_AGENT);
    }
    try {
      fs.appendFileSync(
        path.join(this.logsDir, `${agentId}.log`),
        `[${entry.ts}] (${kind}) ${entry.text}\n`,
        'utf8'
      );
    } catch {
      // Non-fatal log write failure
    }
  }

  writeInboxEnvelope({ fromId, fromName, toId, toName, act = 'request', subject, body, taskId = null }) {
    const inboxDir = path.join(this.agentsDir, toId, 'inbox');
    ensureDir(path.join(inboxDir, '.done'));
    const stamp = nowIso().replace(/[:.]/g, '-');
    const suffix = crypto.randomBytes(2).toString('hex');
    const id = `${stamp}-${suffix}`;
    const filePath = path.join(inboxDir, `${id}.json`);
    const envelope = {
      id,
      from: fromId,
      fromName: fromName || fromId,
      to: toId,
      toName: toName || toId,
      act,
      subject: String(subject || '').slice(0, 140),
      body: String(body || '').trim(),
      taskId,
      created_at: nowIso(),
    };
    fs.writeFileSync(filePath, JSON.stringify(envelope, null, 2), 'utf8');
    return { envelope, filePath };
  }

  markInboxDone(filePath) {
    if (!filePath || !fs.existsSync(filePath)) return;
    try {
      const doneDir = path.join(path.dirname(filePath), '.done');
      ensureDir(doneDir);
      fs.renameSync(filePath, path.join(doneDir, path.basename(filePath)));
    } catch {
      // Ignore rename race
    }
  }

  collectMessages() {
    if (!fs.existsSync(this.agentsDir)) return [];
    const items = [];
    let folders = [];
    try {
      folders = fs
        .readdirSync(this.agentsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name);
    } catch {
      return [];
    }

    for (const agentId of folders) {
      const dirs = [
        path.join(this.agentsDir, agentId, 'inbox'),
        path.join(this.agentsDir, agentId, 'inbox', '.done'),
      ];
      for (const dir of dirs) {
        if (!fs.existsSync(dir)) continue;
        let files = [];
        try {
          files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).slice(-30);
        } catch {
          continue;
        }
        for (const file of files) {
          const msg = safeReadJson(path.join(dir, file), null);
          if (!msg?.id) continue;
          const firstLine =
            String(msg.body || '')
              .split(/\r?\n/)
              .map((l) => l.trim())
              .find(Boolean) || '';
          const summary = msg.subject || firstLine || '(empty)';
          items.push({
            id: msg.id,
            fromId: msg.from || 'human',
            fromName: msg.fromName || msg.from || 'You',
            toId: msg.to || agentId,
            toName: msg.toName || agentId,
            act: msg.act || 'request',
            subject: msg.subject || '',
            body: msg.body || '',
            snippet: summary.length > 76 ? `${summary.slice(0, 73)}…` : summary,
            taskId: msg.taskId || null,
            createdAt: msg.created_at || new Date(0).toISOString(),
            isDone: dir.endsWith('.done'),
          });
        }
      }
    }

    return items
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .slice(-MAX_MESSAGES);
  }

  updateConfig({ projectRoot, executionMode, model }) {
    if (typeof projectRoot === 'string' && projectRoot.trim()) {
      const resolved = path.resolve(projectRoot.trim());
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        throw new Error(`Project directory not found: "${resolved}"`);
      }
      if (resolved !== this.config.projectRoot) {
        this.config.projectRoot = resolved;
        // Workspace changed: clear old per-workspace conversation IDs so agents start clean in the new repo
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
    this.persist();
    return { ...this.config };
  }

  buildCodingPrompt({ bot, bots, taskTitle, taskPrompt, executionMode }) {
    const peers = (bots || [])
      .filter((b) => b.id !== bot.id)
      .map((b) => `- ${b.name} (${b.role})`)
      .join('\n');

    const modeRule =
      executionMode === 'plan'
        ? 'MODE: READ-ONLY PLAN & REVIEW. Inspect files using read-only file tools (find_by_name, grep_search, view_file) rather than shell commands — do NOT modify files on disk. Give exact file paths, line numbers, and concrete patch recommendations.'
        : executionMode === 'accept-edits'
          ? 'MODE: ACCEPT EDITS. Read and edit project files cleanly using file tools inside this repository. Keep changes minimal and focused.'
          : 'MODE: FULL AUTO CODE & VERIFY. You may inspect files, make focused edits, and run build/lint/test commands inside this repository.';

    return [
      `You are ${bot.name} (${bot.role}), a concurrent coding agent in Multi-Agent Lounge.`,
      bot.personality ? `Working style: ${bot.personality}` : '',
      `Workspace root: ${this.config.projectRoot}`,
      modeRule,
      peers ? `Teammates working concurrently on this repo:\n${peers}` : '',
      '',
      'Mandatory safety & coordination rules:',
      '- Stay strictly inside the workspace root. Never read or print secrets from .env files.',
      '- NEVER run git push or force-reset history. Local edits/checks only.',
      '- Be concise and concrete: list exact files inspected/changed, verification results, and any blockers.',
      '- Optional inter-agent handoff: if you need to notify a teammate, include a single line formatted exactly as `MESSAGE @Name: your brief handoff note`.',
      '',
      `Assigned Task: ${taskTitle}`,
      `Instructions:\n${taskPrompt}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  startAgentTask({ bot, bots = [], title, prompt, fromId = 'human', fromName = 'You', reuseSession = true }) {
    const agyBin = resolveAgyBinary(this.env);
    if (!agyBin) {
      throw new Error('Antigravity CLI (agy) was not found on this machine.');
    }
    if (!fs.existsSync(this.config.projectRoot)) {
      throw new Error(`Target project root not found: ${this.config.projectRoot}`);
    }

    const agent = this.ensureAgent(bot);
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
      createdAt: nowIso(),
      updatedAt: nowIso(),
      resultSummary: '',
      durationSec: null,
    };
    this.tasks.push(task);
    if (this.tasks.length > MAX_TASKS) this.tasks = this.tasks.slice(-MAX_TASKS);

    const { filePath: inboxFile } = this.writeInboxEnvelope({
      fromId,
      fromName,
      toId: agent.id,
      toName: agent.name,
      act: 'request',
      subject: `[${taskId}] ${cleanTitle}`,
      body: cleanPrompt,
      taskId,
    });

    const fullPrompt = this.buildCodingPrompt({
      bot: agent,
      bots,
      taskTitle: `[${taskId}] ${cleanTitle}`,
      taskPrompt: cleanPrompt,
      executionMode: this.config.executionMode,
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
      // Headless full-auto coding mode uses agy's documented non-interactive tool approval flag
      args.push('--dangerously-skip-permissions');
    } else {
      args.push('--mode', this.config.executionMode);
    }

    if (reuseSession && agent.conversationId && agent.workspaceForSession === this.config.projectRoot) {
      args.push('--conversation', agent.conversationId);
    }

    // Strip external Munder Difflin hook env vars so agy-hook.cjs stays isolated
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
    this.appendLog(agent.id, 'system', `Started ${taskId} [${this.config.executionMode} · ${this.config.model}] in ${this.config.projectRoot}`);

    const proc = spawn(agyBin, args, {
      cwd: this.config.projectRoot,
      env: cleanEnv,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    this.activeProcesses.set(agent.id, { proc, taskId, inboxFile, stoppedByUser: false });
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
          agent.lastTool = `connected (${evt.init?.permission_mode || this.config.executionMode})`;
          agent.updatedAt = nowIso();
          this.appendLog(
            agent.id,
            'init',
            `Session ${evt.conversation_id ? evt.conversation_id.slice(0, 8) : 'ready'} · mode=${this.config.executionMode}`
          );
          return;
        }
        if (evt.event === 'step_update' && evt.step_update) {
          const { label, state, paramHint, textDelta } = extractStepDetail(evt.step_update);
          if (label && label !== 'user_input') {
            agent.lastTool = state ? `${label} (${state.toLowerCase()})` : label;
            agent.updatedAt = nowIso();
            if (label !== 'agent_response') {
              flushLineBuf();
              this.appendLog(
                agent.id,
                'tool',
                `${label}${paramHint ? `: ${paramHint}` : ''}${state ? ` [${state}]` : ''}`
              );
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
          if (totalTok > 0) agent.tokensUsed += totalTok;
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
    });

    proc.on('close', (code) => {
      if (stdoutBuf.trim()) handleLine(stdoutBuf);
      const active = this.activeProcesses.get(agent.id);
      this.activeProcesses.delete(agent.id);
      this.markInboxDone(inboxFile);

      const summaryText = (finalResponse || streamedText || deniedNotice || '').trim();
      const stopped = Boolean(active?.stoppedByUser);

      agent.runsCount += 1;
      agent.currentTaskId = null;
      agent.startedAt = null;
      agent.updatedAt = nowIso();

      if (stopped) {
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

        // Write completion report to human/outbox log so Team Feed shows real agent reports
        this.writeInboxEnvelope({
          fromId: agent.id,
          fromName: agent.name,
          toId: 'human',
          toName: 'You',
          act: 'inform',
          subject: `Done ${taskId}: ${cleanTitle}`,
          body: summaryText || 'Task completed.',
          taskId,
        });

        // Auto-route any explicit `MESSAGE @Teammate: ...` handoffs to peer inboxes
        const mentions = parseOutgoingMentions(summaryText, bots, agent.id);
        for (const m of mentions) {
          this.writeInboxEnvelope({
            fromId: agent.id,
            fromName: agent.name,
            toId: m.toId,
            toName: m.toName,
            act: 'inform',
            subject: `Handoff from ${agent.name} (${taskId})`,
            body: m.body,
            taskId,
          });
        }
      } else {
        agent.status = 'error';
        agent.lastTool = `exit ${code}`;
        agent.lastError = `Process exited with code ${code}`;
        task.status = 'failed';
        task.resultSummary = summaryText.slice(0, 400) || `Exited with code ${code}. Check terminal log.`;
      }

      task.updatedAt = nowIso();
      this.persist();
    });

    return { task, agent };
  }

  dispatchParallelTeam({ bots, objective, fromName = 'You' }) {
    const cleanObjective = String(objective || '').trim();
    if (!cleanObjective) throw new Error('Enter a coding objective to split across your team.');
    if (!Array.isArray(bots) || bots.length === 0) throw new Error('No agents available to dispatch.');

    const launched = [];
    const skipped = [];

    for (const bot of bots) {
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
        bots,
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
    if (!toBot?.id) throw new Error('Recipient agent is required.');
    const cleanBody = String(body || '').trim();
    if (!cleanBody) throw new Error('Message body cannot be empty.');
    const cleanSubject = String(subject || cleanBody.slice(0, 80)).trim();

    if (autoWake && !this.activeProcesses.has(toBot.id)) {
      return this.startAgentTask({
        bot: toBot,
        bots,
        title: cleanSubject,
        prompt: cleanBody,
        fromId,
        fromName,
      });
    }

    const { envelope } = this.writeInboxEnvelope({
      fromId,
      fromName,
      toId: toBot.id,
      toName: toBot.name || toBot.id,
      act: 'request',
      subject: cleanSubject,
      body: cleanBody,
    });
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
    this.appendLog(agentId, 'system', 'Cleared persistent conversation ID (next task starts a fresh session).');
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
        .slice(0, 25);
      return {
        isGitRepo: true,
        branch: String(branchOut || '').trim(),
        changedFiles,
      };
    } catch {
      return { isGitRepo: false, branch: '', changedFiles: [] };
    }
  }

  async getSnapshot() {
    const git = await this.readGitSummary();
    const agents = [...this.agents.values()].map((a) => ({
      ...a,
      isRunning: this.activeProcesses.has(a.id),
      logs: a.logs.slice(-80),
    }));
    const messages = this.collectMessages();

    return {
      agyAvailable: Boolean(resolveAgyBinary(this.env)),
      hiveDir: this.hiveDir,
      config: { ...this.config },
      git,
      agents,
      tasks: [...this.tasks].reverse(),
      messages,
      activeCount: this.activeProcesses.size,
      updatedAt: nowIso(),
    };
  }
}

export { shortId };
