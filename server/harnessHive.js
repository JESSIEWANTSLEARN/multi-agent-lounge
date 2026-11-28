import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * On-Disk Multi-Agent Hive Layer — adapted from Munder Difflin's MIT-licensed
 * HIVE.md architecture:
 *
 *   .lounge-hive/
 *     PROTOCOL.md           # Agent-facing coordination contract
 *     registry.json         # Roster: agents, roles, isGod, status, session, breaker
 *     board.md              # Shared blackboard / co-authored plan
 *     tasks.json            # Task ledger with dependsOn + humanQA ("Ask Me")
 *     log.jsonl             # Append-only structured activity stream
 *     agents/<id>/
 *       identity.md         # Role, personality, capabilities
 *       memory.md           # Persistent per-agent long-term memory
 *       inbox/              # Incoming FIPA-lite JSON messages
 *       inbox/.done/        # Processed archive
 *       outbox/             # Outgoing FIPA-lite JSON messages (drained by router)
 *       outbox/.sent/       # Sent archive
 *       cursor.json         # Last processed message ID (idempotency)
 */

export const MAX_HOPS = 4;
const MAX_MESSAGES = 100;
const MAX_EVENTS = 120;
const MAX_TASKS = 80;
const REPLY_ACTS = new Set(['request', 'query', 'propose']);

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function nowIso() {
  return new Date().toISOString();
}

export function safeReadJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function safeWriteJson(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

/**
 * Redact common API keys / tokens / passwords before writing hive logs or UI feeds.
 */
export function redactSecrets(input) {
  if (!input) return '';
  return String(input)
    .replace(/\b(sk-[A-Za-z0-9_-]{16,})\b/g, '[REDACTED_KEY]')
    .replace(/\b(AIza[0-9A-Za-z_-]{20,})\b/g, '[REDACTED_GEMINI_KEY]')
    .replace(/\b(ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,})\b/g, '[REDACTED_GH_TOKEN]')
    .replace(/(password|secret|api_key|token)\s*[:=]\s*["']?[^\s"']{6,}["']?/gi, '$1=[REDACTED]');
}

const DEFAULT_PROTOCOL_MD = `# Multi-Agent Lounge — Hive Protocol

You are part of a concurrent multi-agent team coordinated through plain files in \`.lounge-hive/\` (adapted from Munder Difflin's MIT Hive architecture).

## Files You Own & Read
- \`agents/<your-id>/identity.md\` — Your role and responsibilities.
- \`agents/<your-id>/memory.md\` — Your persistent long-term memory across tasks. Read it on startup and append brief durable learnings (conventions, gotchas, paths).
- \`board.md\` — Shared team blackboard / live plan. Read it to stay aligned; only the Lead Orchestrator (\`isGod\`) should rewrite it.
- \`registry.json\` — Current roster of all teammates and their roles.

## How to Message Teammates (FIPA-lite Outbox)
Write one JSON file per message into \`agents/<your-id>/outbox/<timestamp>-<rand>.json\` (or include a line \`MESSAGE @Name: your brief note\` in your final response). The harness router delivers it automatically to the recipient's \`inbox/\` and wakes them if idle:

\`\`\`json
{
  "to": "kai",
  "act": "request",
  "subject": "Short summary",
  "body": "Concrete, self-contained instructions or findings",
  "requires_reply": true,
  "needs_human": false
}
\`\`\`

- Allowed \`act\` values: \`request\`, \`inform\`, \`propose\`, \`query\`, \`agree\`, \`refuse\`, \`done\`, \`note\`.
- Only \`request\` / \`query\` / \`propose\` obligate a reply; \`inform\` / \`done\` / \`note\` are terminal.
- To ask the human lead a blocking question, write a message with \`"to": "human", "needs_human": true\` or include a line \`ASK_HUMAN: <your question>\`.

## Safety Rules
- Never run \`git push\` or destructive git resets.
- Never read, copy, or print secrets from \`.env\` files.
- Only edit files inside your assigned workspace root and your own \`agents/<your-id>/\` directory.
`;

const DEFAULT_BOARD_MD = `# Shared Team Blackboard

> Living architectural plan shared by all coding agents in this workspace.
> Updated by the Lead Orchestrator (or Human Lead) so concurrent workers stay aligned.

## Current Objective
- Ready for your first coding task or Huddle plan!

## Ownership Slices
- **Lead / Orchestrator:** Architecture alignment, task breakdown, final sign-off
- **Backend:** API routes, database schema, business logic
- **Frontend / UX:** UI components, styling, responsive states
- **QA / Critic:** Edge cases, tests, lint/build verification
`;

export class HarnessHive {
  constructor(hiveDir) {
    this.hiveDir = hiveDir;
    this.protocolPath = path.join(hiveDir, 'PROTOCOL.md');
    this.registryPath = path.join(hiveDir, 'registry.json');
    this.boardPath = path.join(hiveDir, 'board.md');
    this.tasksPath = path.join(hiveDir, 'tasks.json');
    this.logPath = path.join(hiveDir, 'log.jsonl');
    this.agentsDir = path.join(hiveDir, 'agents');
    this.logsDir = path.join(hiveDir, 'logs');

    ensureDir(this.hiveDir);
    ensureDir(this.agentsDir);
    ensureDir(this.logsDir);

    if (!fs.existsSync(this.protocolPath)) {
      fs.writeFileSync(this.protocolPath, DEFAULT_PROTOCOL_MD, 'utf8');
    }
    if (!fs.existsSync(this.boardPath)) {
      fs.writeFileSync(this.boardPath, DEFAULT_BOARD_MD, 'utf8');
    }
    if (!fs.existsSync(this.registryPath)) {
      safeWriteJson(this.registryPath, { agents: {}, updatedAt: nowIso() });
    }
    if (!fs.existsSync(this.tasksPath)) {
      safeWriteJson(this.tasksPath, { tasks: [], updatedAt: nowIso() });
    }
  }

  appendEvent(event) {
    const entry = {
      ts: nowIso(),
      ...event,
    };
    try {
      fs.appendFileSync(this.logPath, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch {
      // Non-fatal event log error
    }
    return entry;
  }

  readEvents(limit = MAX_EVENTS) {
    if (!fs.existsSync(this.logPath)) return [];
    try {
      const lines = fs
        .readFileSync(this.logPath, 'utf8')
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(-limit);
      return lines
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  readBoard() {
    try {
      return fs.existsSync(this.boardPath) ? fs.readFileSync(this.boardPath, 'utf8') : '';
    } catch {
      return '';
    }
  }

  writeBoard(markdown, actor = 'human') {
    const clean = redactSecrets(String(markdown ?? ''));
    fs.writeFileSync(this.boardPath, clean, 'utf8');
    this.appendEvent({ type: 'board_updated', actor });
    return clean;
  }

  agentDir(agentId) {
    return path.join(this.agentsDir, String(agentId));
  }

  ensureAgentWorkspace(bot, { cwd = '', isGod = false } = {}) {
    const id = String(bot.id);
    const dir = this.agentDir(id);
    ensureDir(path.join(dir, 'inbox', '.done'));
    ensureDir(path.join(dir, 'outbox', '.sent'));

    const identityPath = path.join(dir, 'identity.md');
    const identityContent = [
      `# ${bot.name || id}`,
      '',
      `- **Agent ID:** \`${id}\``,
      `- **Role:** ${bot.role || 'Coding Agent'}`,
      `- **Floor Authority:** ${isGod ? 'Lead Orchestrator (isGod — owns board.md and task delegation)' : 'Specialist Worker'}`,
      bot.personality ? `- **Working Style:** ${bot.personality}` : '',
      cwd ? `- **Workspace Root:** \`${cwd}\`` : '',
      '',
    ]
      .filter(Boolean)
      .join('\n');
    fs.writeFileSync(identityPath, identityContent, 'utf8');

    const memoryPath = path.join(dir, 'memory.md');
    if (!fs.existsSync(memoryPath)) {
      fs.writeFileSync(
        memoryPath,
        `# ${bot.name || id} — Long-Term Memory\n\n> Durable notes, repo conventions, and verified facts remembered across tasks.\n\n- Initialized on ${nowIso().slice(0, 10)}.\n`,
        'utf8'
      );
    }

    const cursorPath = path.join(dir, 'cursor.json');
    if (!fs.existsSync(cursorPath)) {
      safeWriteJson(cursorPath, { lastProcessed: null, updatedAt: nowIso() });
    }

    return {
      dir,
      identityPath,
      memoryPath,
      inboxDir: path.join(dir, 'inbox'),
      outboxDir: path.join(dir, 'outbox'),
      cursorPath,
    };
  }

  readAgentMemory(agentId) {
    const memoryPath = path.join(this.agentDir(agentId), 'memory.md');
    try {
      return fs.existsSync(memoryPath) ? fs.readFileSync(memoryPath, 'utf8') : '';
    } catch {
      return '';
    }
  }

  writeAgentMemory(agentId, content, actor = 'human') {
    const dir = this.agentDir(agentId);
    ensureDir(dir);
    const memoryPath = path.join(dir, 'memory.md');
    const clean = redactSecrets(String(content ?? ''));
    fs.writeFileSync(memoryPath, clean, 'utf8');
    this.appendEvent({ type: 'memory_updated', agentId, actor });
    return clean;
  }

  appendAgentMemory(agentId, note) {
    const clean = redactSecrets(String(note || '').trim());
    if (!clean) return;
    const current = this.readAgentMemory(agentId);
    const stamp = nowIso().slice(0, 16).replace('T', ' ');
    const next = `${current.trimEnd()}\n- [${stamp}] ${clean}\n`;
    this.writeAgentMemory(agentId, next, agentId);
  }

  syncRegistry(agentsList, projectRoot) {
    const agentsMap = {};
    for (const a of agentsList) {
      agentsMap[a.id] = {
        id: a.id,
        name: a.name,
        role: a.role,
        isGod: Boolean(a.isGod),
        status: a.isRunning ? 'working' : a.status || 'idle',
        breaker: a.breaker?.level || 'healthy',
        conversationId: a.conversationId || null,
        cwd: projectRoot,
        lastTool: a.lastTool || null,
        updatedAt: a.updatedAt || nowIso(),
      };
    }
    safeWriteJson(this.registryPath, {
      projectRoot,
      agents: agentsMap,
      updatedAt: nowIso(),
    });
  }

  readTasks() {
    const doc = safeReadJson(this.tasksPath, { tasks: [] });
    return Array.isArray(doc?.tasks) ? doc.tasks : [];
  }

  writeTasks(tasks) {
    safeWriteJson(this.tasksPath, {
      tasks: tasks.slice(-MAX_TASKS),
      updatedAt: nowIso(),
    });
  }

  createEnvelope({
    fromId,
    fromName,
    toId,
    toName,
    act = 'request',
    subject = '',
    body = '',
    conversation = null,
    inReplyTo = null,
    hops = 0,
    requiresReply = null,
    needsHuman = false,
    work = '',
    taskId = null,
  }) {
    const stamp = nowIso().replace(/[:.]/g, '-');
    const suffix = crypto.randomBytes(2).toString('hex');
    const id = `${stamp}-${suffix}`;
    const safeAct = String(act || 'request').toLowerCase();
    return {
      id,
      conversation: conversation || `conv-${suffix}`,
      in_reply_to: inReplyTo,
      from: String(fromId || 'human'),
      fromName: String(fromName || fromId || 'You'),
      to: String(toId || 'human'),
      toName: String(toName || toId || 'You'),
      act: safeAct,
      subject: redactSecrets(String(subject || '')).slice(0, 140),
      body: redactSecrets(String(body || '').trim()),
      hops: Number(hops || 0),
      requires_reply: requiresReply === null ? REPLY_ACTS.has(safeAct) : Boolean(requiresReply),
      needs_human: Boolean(needsHuman),
      work: String(work || ''),
      taskId: taskId || null,
      created_at: nowIso(),
    };
  }

  deliverToInbox(targetId, envelope) {
    const inboxDir = path.join(this.agentDir(targetId), 'inbox');
    ensureDir(path.join(inboxDir, '.done'));
    const filePath = path.join(inboxDir, `${envelope.id}.json`);
    safeWriteJson(filePath, envelope);
    this.appendEvent({
      type: 'message_delivered',
      id: envelope.id,
      from: envelope.from,
      to: targetId,
      act: envelope.act,
      subject: envelope.subject,
      hops: envelope.hops,
    });
    return filePath;
  }

  markInboxDone(filePath, agentId = null, messageId = null) {
    if (filePath && fs.existsSync(filePath)) {
      try {
        const doneDir = path.join(path.dirname(filePath), '.done');
        ensureDir(doneDir);
        fs.renameSync(filePath, path.join(doneDir, path.basename(filePath)));
      } catch {
        // Ignore rename race
      }
    }
    if (agentId && messageId) {
      safeWriteJson(path.join(this.agentDir(agentId), 'cursor.json'), {
        lastProcessed: messageId,
        updatedAt: nowIso(),
      });
    }
  }

  /**
   * Drain all `agents/<id>/outbox/*.json` files written by concurrent agents
   * and route them to recipients' inboxes (enforcing MAX_HOPS anti-livelock).
   */
  drainOutboxes(knownBots, { onDeliver, onEscalateHuman } = {}) {
    if (!fs.existsSync(this.agentsDir)) return [];
    const routed = [];
    const botById = new Map((knownBots || []).map((b) => [b.id.toLowerCase(), b]));
    const botByName = new Map((knownBots || []).map((b) => [b.name.toLowerCase(), b]));

    const resolveTarget = (rawTo) => {
      const key = String(rawTo || '').trim().toLowerCase();
      if (!key) return null;
      if (key === 'human' || key === 'user' || key === 'broadcast' || key === 'all') return { special: key };
      if (key === 'god' || key === 'orchestrator' || key === 'lead') {
        return (knownBots || []).find((b) => b.isGod) || (knownBots || [])[0] || null;
      }
      return botById.get(key) || botByName.get(key) || null;
    };

    let folders = [];
    try {
      folders = fs
        .readdirSync(this.agentsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name);
    } catch {
      return [];
    }

    for (const senderId of folders) {
      const outboxDir = path.join(this.agentDir(senderId), 'outbox');
      const sentDir = path.join(outboxDir, '.sent');
      if (!fs.existsSync(outboxDir)) continue;
      ensureDir(sentDir);

      let files = [];
      try {
        files = fs.readdirSync(outboxDir).filter((f) => f.endsWith('.json'));
      } catch {
        continue;
      }

      for (const file of files) {
        const srcPath = path.join(outboxDir, file);
        const raw = safeReadJson(srcPath, null);
        // Move to .sent immediately so another router tick never double-delivers
        try {
          fs.renameSync(srcPath, path.join(sentDir, file));
        } catch {
          continue;
        }
        if (!raw || typeof raw !== 'object') continue;

        const senderBot = botById.get(senderId.toLowerCase());
        const nextHops = Number(raw.hops || 0) + 1;
        const target = resolveTarget(raw.to);

        // Anti-livelock hop cap: escalate to human instead of infinite bot ping-pong
        if (nextHops > MAX_HOPS || raw.needs_human || target?.special === 'human' || target?.special === 'user') {
          const env = this.createEnvelope({
            fromId: senderId,
            fromName: senderBot?.name || raw.fromName || senderId,
            toId: 'human',
            toName: 'You',
            act: raw.act || 'query',
            subject:
              nextHops > MAX_HOPS
                ? `[Hop cap ${MAX_HOPS} reached] ${raw.subject || 'Needs human decision'}`
                : raw.subject || 'Agent question for human lead',
            body: raw.body || '',
            conversation: raw.conversation,
            inReplyTo: raw.in_reply_to || null,
            hops: nextHops,
            needsHuman: true,
            work: raw.work || '',
            taskId: raw.taskId || null,
          });
          this.deliverToInbox('human', env);
          routed.push(env);
          if (onEscalateHuman) onEscalateHuman(env);
          continue;
        }

        if (target?.special === 'broadcast' || target?.special === 'all') {
          for (const peer of knownBots || []) {
            if (peer.id === senderId) continue;
            const env = this.createEnvelope({
              fromId: senderId,
              fromName: senderBot?.name || senderId,
              toId: peer.id,
              toName: peer.name,
              act: raw.act || 'inform',
              subject: raw.subject || `Broadcast from ${senderBot?.name || senderId}`,
              body: raw.body || '',
              conversation: raw.conversation,
              hops: nextHops,
              requiresReply: false,
              work: raw.work || '',
              taskId: raw.taskId || null,
            });
            const deliveredPath = this.deliverToInbox(peer.id, env);
            routed.push(env);
            if (onDeliver) onDeliver(peer, env, deliveredPath);
          }
          continue;
        }

        if (target?.id && target.id !== senderId) {
          const env = this.createEnvelope({
            fromId: senderId,
            fromName: senderBot?.name || senderId,
            toId: target.id,
            toName: target.name,
            act: raw.act || 'request',
            subject: raw.subject || `Message from ${senderBot?.name || senderId}`,
            body: raw.body || '',
            conversation: raw.conversation,
            inReplyTo: raw.in_reply_to || null,
            hops: nextHops,
            requiresReply: raw.requires_reply ?? null,
            work: raw.work || '',
            taskId: raw.taskId || null,
          });
          const deliveredPath = this.deliverToInbox(target.id, env);
          routed.push(env);
          if (onDeliver) onDeliver(target, env, deliveredPath);
        }
      }
    }

    return routed;
  }

  collectMessages(limit = MAX_MESSAGES) {
    if (!fs.existsSync(this.agentsDir)) return [];
    const seen = new Map();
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
        path.join(this.agentDir(agentId), 'inbox'),
        path.join(this.agentDir(agentId), 'inbox', '.done'),
      ];
      for (const dir of dirs) {
        if (!fs.existsSync(dir)) continue;
        let files = [];
        try {
          files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).slice(-40);
        } catch {
          continue;
        }
        for (const file of files) {
          const msg = safeReadJson(path.join(dir, file), null);
          if (!msg?.id || seen.has(msg.id)) continue;
          const firstLine =
            String(msg.body || '')
              .split(/\r?\n/)
              .map((l) => l.trim())
              .find(Boolean) || '';
          const summary = msg.subject || firstLine || '(empty)';
          seen.set(msg.id, {
            id: msg.id,
            conversation: msg.conversation || '',
            fromId: msg.from || 'human',
            fromName: msg.fromName || msg.from || 'You',
            toId: msg.to || agentId,
            toName: msg.toName || agentId,
            act: msg.act || 'request',
            subject: msg.subject || '',
            body: msg.body || '',
            snippet: summary.length > 76 ? `${summary.slice(0, 73)}…` : summary,
            hops: Number(msg.hops || 0),
            needsHuman: Boolean(msg.needs_human),
            taskId: msg.taskId || null,
            createdAt: msg.created_at || new Date(0).toISOString(),
            isDone: dir.endsWith('.done'),
          });
        }
      }
    }

    return [...seen.values()]
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .slice(-limit);
  }
}
