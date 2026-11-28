import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function safeReadJson(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function collectAgentMessages(hiveRoot, agentNames) {
  const agentsDir = path.join(hiveRoot, 'agents');
  if (!fs.existsSync(agentsDir)) return [];

  const seen = new Map();
  let agentFolders = [];
  try {
    agentFolders = fs
      .readdirSync(agentsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return [];
  }

  for (const agentId of agentFolders) {
    const dirs = [
      path.join(agentsDir, agentId, 'inbox'),
      path.join(agentsDir, agentId, 'inbox', '.done'),
    ];
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue;
      let files = [];
      try {
        files = fs
          .readdirSync(dir)
          .filter((f) => f.endsWith('.json'))
          .slice(-40);
      } catch {
        continue;
      }
      for (const file of files) {
        const msg = safeReadJson(path.join(dir, file));
        if (!msg || typeof msg !== 'object') continue;
        const id = msg.id || `${agentId}-${file}`;
        if (seen.has(id)) continue;

        const fromId = msg.from || 'unknown';
        const toId = msg.to || agentId;
        const rawBody = typeof msg.body === 'string' ? msg.body : '';
        const subject = typeof msg.subject === 'string' ? msg.subject.trim() : '';
        const firstLine = rawBody
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find((l) => l.length > 0) || '';
        const summaryText = subject || firstLine || '(empty message)';
        const bubbleSnippet = summaryText.length > 76 ? `${summaryText.slice(0, 73)}...` : summaryText;

        seen.set(id, {
          id,
          fromId,
          fromName: agentNames[fromId] || fromId,
          toId,
          toName: agentNames[toId] || toId,
          act: msg.act || 'inform',
          work: msg.work || '',
          subject,
          body: rawBody,
          snippet: bubbleSnippet,
          createdAt: msg.created_at || new Date(0).toISOString(),
          isDone: dir.endsWith('.done'),
        });
      }
    }
  }

  return [...seen.values()]
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .slice(-60);
}

export function readHiveSnapshot(hiveRoot) {
  if (!hiveRoot || !fs.existsSync(hiveRoot)) {
    return {
      available: false,
      hiveRoot: hiveRoot || '',
      agents: [],
      tasks: [],
      messages: [],
      board: '',
      updatedAt: new Date().toISOString(),
    };
  }

  const fleet = safeReadJson(path.join(hiveRoot, 'fleet.json'));
  const registry = safeReadJson(path.join(hiveRoot, 'registry.json'));
  const tasksDoc = safeReadJson(path.join(hiveRoot, 'tasks.json'));

  const agentNames = {};
  const regAgents = registry?.agents ?? {};
  for (const [id, entry] of Object.entries(regAgents)) {
    if (entry?.name) agentNames[id] = entry.name;
  }

  const fleetAgents = Array.isArray(fleet?.agents) ? fleet.agents : [];
  for (const a of fleetAgents) {
    if (a?.id && a?.name) agentNames[a.id] = a.name;
  }

  const agents = fleetAgents.map((a) => ({
    id: a.id,
    name: a.name || a.id,
    role: a.role || (a.isGod ? 'Orchestrator' : 'Worker'),
    status: a.sleeping ? 'sleeping' : a.status || 'idle',
    isGod: Boolean(a.isGod),
    breaker: a.breaker || 'healthy',
    inboxBacklog: Number(a.inboxBacklog || 0),
    lastTool: a.lastTool || null,
    cwd: a.cwd || '',
  }));

  let board = '';
  try {
    const boardPath = path.join(hiveRoot, 'board.md');
    if (fs.existsSync(boardPath)) board = fs.readFileSync(boardPath, 'utf8');
  } catch {
    board = '';
  }

  const tasks = Array.isArray(tasksDoc?.tasks) ? tasksDoc.tasks : [];
  const messages = collectAgentMessages(hiveRoot, agentNames);

  return {
    available: true,
    hiveRoot,
    floor: fleet?.floor || 'unknown',
    agents,
    tasks,
    messages,
    board,
    updatedAt: new Date().toISOString(),
  };
}

export function dispatchPlanToHive(hiveRoot, { subject, body, work = 'Multi-Agent Lounge Plan' }) {
  if (!hiveRoot || !fs.existsSync(hiveRoot)) {
    throw new Error(`Hive directory not found at "${hiveRoot || '(not configured)'}"`);
  }
  const inboxDir = path.join(hiveRoot, 'agents', 'god', 'inbox');
  fs.mkdirSync(inboxDir, { recursive: true });

  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const suffix = crypto.randomBytes(3).toString('hex');
  const id = `${stamp}-${suffix}`;
  const filePath = path.join(inboxDir, `${id}.json`);

  const payload = {
    id,
    conversation: `conv-${suffix}`,
    in_reply_to: null,
    from: 'human-lounge',
    to: 'god',
    act: 'request',
    subject: (subject || 'Plan dispatched from Multi-Agent Lounge').slice(0, 140),
    body: String(body || '').trim(),
    hops: 0,
    requires_reply: true,
    needs_human: false,
    created_at: now.toISOString(),
    work,
  };

  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
  return { id, filePath };
}

export function exportNoteToObsidian(vaultPath, { title, markdown }) {
  if (!vaultPath || !fs.existsSync(vaultPath)) {
    throw new Error(`Obsidian vault not found at "${vaultPath || '(not configured)'}"`);
  }
  const inboxDir = path.resolve(vaultPath, '00-Inbox');
  const resolvedVault = path.resolve(vaultPath);
  if (!inboxDir.startsWith(resolvedVault)) {
    throw new Error('Invalid Obsidian export path');
  }
  fs.mkdirSync(inboxDir, { recursive: true });

  const datePart = new Date().toISOString().slice(0, 10);
  const slug = String(title || 'Lounge-Huddle')
    .replace(/[<>:"/\\|?*]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64) || 'Lounge-Huddle';

  const fileName = `${datePart} - ${slug}.md`;
  const filePath = path.resolve(inboxDir, fileName);
  if (!filePath.startsWith(inboxDir + path.sep)) {
    throw new Error('Unsafe file name for Obsidian export');
  }

  fs.writeFileSync(filePath, markdown, 'utf8');
  return { fileName, filePath };
}
