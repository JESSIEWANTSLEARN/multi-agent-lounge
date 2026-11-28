import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { AGY_MODEL_CHOICES, buildObsidianNote, generateBotTurn, resolveAgyBinary } from './aiRouter.js';
import { dispatchPlanToHive, exportNoteToObsidian, readHiveSnapshot } from './hiveBridge.js';
import { CodingTeamManager } from './agentRunner.js';
import { buildLocalRepoContext, fetchGitHubUrlContext } from './repoContext.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 4175);
const codingTeam = new CodingTeamManager(process.env);

app.use(express.json({ limit: '1mb' }));

app.get('/api/config', (_req, res) => {
  const hiveRoot = (process.env.HIVE_ROOT || '').trim();
  const obsidianVaultPath = (process.env.OBSIDIAN_VAULT_PATH || '').trim();
  const agyBin = resolveAgyBinary(process.env);

  res.json({
    agyAvailable: Boolean(agyBin),
    agyModel: process.env.AGY_MODEL || 'gemini-3.8-flash-low',
    agyModels: AGY_MODEL_CHOICES,
    geminiConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    ollamaConfigured: Boolean((process.env.OLLAMA_URL || '').trim()),
    ollamaModel: process.env.OLLAMA_MODEL || 'llama3.2',
    hiveAvailable: Boolean(hiveRoot && fs.existsSync(hiveRoot)),
    hiveRoot,
    projectRoot: codingTeam.config.projectRoot,
    obsidianAvailable: Boolean(obsidianVaultPath && fs.existsSync(obsidianVaultPath)),
    obsidianVaultPath,
  });
});

async function resolveHuddleRepoContext({ includeRepoContext, messages, topic }) {
  const parts = [];
  if (includeRepoContext) {
    const localCtx = await buildLocalRepoContext(codingTeam.config.projectRoot);
    if (localCtx) parts.push(localCtx);
  }
  const ghCtx = await fetchGitHubUrlContext(messages, topic);
  if (ghCtx) parts.push(ghCtx);
  return parts.join('\n\n');
}

app.post('/api/chat/parallel', async (req, res) => {
  try {
    const {
      speakers,
      bots,
      messages,
      topic,
      presetId,
      presetName,
      preferredProvider,
      agyModel,
      includeRepoContext = false,
    } = req.body ?? {};
    if (!Array.isArray(speakers) || speakers.length === 0 || !Array.isArray(bots)) {
      res.status(400).json({ error: 'speakers and bots arrays are required' });
      return;
    }

    const repoContext = await resolveHuddleRepoContext({ includeRepoContext, messages, topic });
    const targets = speakers.slice(0, 6);
    const settled = await Promise.allSettled(
      targets.map(async (speaker) => {
        const result = await generateBotTurn({
          speaker,
          bots,
          messages: Array.isArray(messages) ? messages : [],
          topic: typeof topic === 'string' ? topic : 'General Brainstorm',
          presetId: typeof presetId === 'string' ? presetId : 'creative-lounge',
          presetName: typeof presetName === 'string' ? presetName : 'Creative Dev Lounge',
          preferredProvider: typeof preferredProvider === 'string' ? preferredProvider : 'auto',
          agyModel: typeof agyModel === 'string' ? agyModel : undefined,
          huddleRunning: false,
          repoContext,
          env: process.env,
        });
        return { speaker, ...result };
      })
    );

    const replies = [];
    for (const item of settled) {
      if (item.status === 'fulfilled') {
        replies.push(item.value);
      }
    }

    if (replies.length === 0) {
      res.status(500).json({ error: 'All parallel agent replies failed.' });
      return;
    }

    res.json({ replies, repoContextUsed: Boolean(repoContext) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Parallel generation failed' });
  }
});

app.post('/api/chat/turn', async (req, res) => {
  try {
    const {
      speaker,
      bots,
      messages,
      topic,
      presetId,
      presetName,
      preferredProvider,
      agyModel,
      huddleRunning,
      includeRepoContext = false,
    } = req.body ?? {};
    if (!speaker?.id || !speaker?.name || !Array.isArray(bots)) {
      res.status(400).json({ error: 'speaker and bots array are required' });
      return;
    }

    const repoContext = await resolveHuddleRepoContext({ includeRepoContext, messages, topic });
    const result = await generateBotTurn({
      speaker,
      bots,
      messages: Array.isArray(messages) ? messages : [],
      topic: typeof topic === 'string' ? topic : 'General Brainstorm',
      presetId: typeof presetId === 'string' ? presetId : 'creative-lounge',
      presetName: typeof presetName === 'string' ? presetName : 'Creative Dev Lounge',
      preferredProvider: typeof preferredProvider === 'string' ? preferredProvider : 'auto',
      agyModel: typeof agyModel === 'string' ? agyModel : undefined,
      huddleRunning: Boolean(huddleRunning),
      repoContext,
      env: process.env,
    });

    res.json({ ...result, repoContextUsed: Boolean(repoContext) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Turn generation failed' });
  }
});

app.get('/api/coder/snapshot', async (_req, res) => {
  try {
    const snapshot = await codingTeam.getSnapshot();
    res.json(snapshot);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load coding team snapshot' });
  }
});

app.post('/api/coder/config', (req, res) => {
  try {
    const { projectRoot, executionMode, model, autoWakeOnMail } = req.body ?? {};
    const config = codingTeam.updateConfig({ projectRoot, executionMode, model, autoWakeOnMail });
    res.json({ ok: true, config });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid workspace config' });
  }
});

app.post('/api/coder/orchestrate', (req, res) => {
  try {
    const { bots, objective } = req.body ?? {};
    const result = codingTeam.askOrchestrator({ bots, objective });
    res.status(201).json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Orchestrator launch failed' });
  }
});

app.post('/api/coder/breaker/:id/reset', (req, res) => {
  const result = codingTeam.resetBreaker(req.params.id);
  res.json({ ok: true, ...result });
});

app.get('/api/coder/board', (_req, res) => {
  res.json({ board: codingTeam.hive.readBoard() });
});

app.put('/api/coder/board', (req, res) => {
  const { board } = req.body ?? {};
  const saved = codingTeam.hive.writeBoard(board ?? '', 'human');
  res.json({ ok: true, board: saved });
});

app.get('/api/coder/memory/:id', (req, res) => {
  res.json({ agentId: req.params.id, memory: codingTeam.hive.readAgentMemory(req.params.id) });
});

app.put('/api/coder/memory/:id', (req, res) => {
  const { memory } = req.body ?? {};
  const saved = codingTeam.hive.writeAgentMemory(req.params.id, memory ?? '', 'human');
  res.json({ ok: true, memory: saved });
});

app.post('/api/coder/ask/answer', (req, res) => {
  try {
    const { askId, answer, bots } = req.body ?? {};
    const ask = codingTeam.answerHumanAsk({ askId, answer, bots });
    res.json({ ok: true, ask });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to answer question' });
  }
});

app.get('/api/coder/diff', async (_req, res) => {
  const result = await codingTeam.readGitDiff();
  res.json(result);
});

app.post('/api/coder/agents/:id/run', (req, res) => {
  try {
    const { bot, bots, title, prompt, reuseSession = true } = req.body ?? {};
    const targetBot = bot?.id ? bot : { id: req.params.id, name: req.params.id, role: 'Coding Agent' };
    const result = codingTeam.startAgentTask({
      bot: targetBot,
      bots: Array.isArray(bots) ? bots : [],
      title,
      prompt,
      reuseSession: Boolean(reuseSession),
    });
    res.status(201).json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to launch agent task' });
  }
});

app.post('/api/coder/agents/:id/stop', (req, res) => {
  const result = codingTeam.stopAgent(req.params.id);
  res.json({ ok: true, ...result });
});

app.post('/api/coder/agents/:id/reset', (req, res) => {
  try {
    const result = codingTeam.resetSession(req.params.id);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to reset session' });
  }
});

app.post('/api/coder/dispatch-all', (req, res) => {
  try {
    const { bots, objective } = req.body ?? {};
    const result = codingTeam.dispatchParallelTeam({ bots, objective });
    res.status(201).json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Parallel dispatch failed' });
  }
});

app.post('/api/coder/messages', (req, res) => {
  try {
    const { fromId, fromName, toBot, bots, subject, body, autoWake = true } = req.body ?? {};
    const result = codingTeam.sendMessage({
      fromId,
      fromName,
      toBot,
      bots: Array.isArray(bots) ? bots : [],
      subject,
      body,
      autoWake: Boolean(autoWake),
    });
    res.status(201).json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to send inbox message' });
  }
});

app.delete('/api/coder/tasks/:taskId', (req, res) => {
  try {
    const removed = codingTeam.deleteTask(req.params.taskId);
    res.json({ ok: removed });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to remove task' });
  }
});

app.get('/api/hive/snapshot', (_req, res) => {
  const hiveRoot = (process.env.HIVE_ROOT || '').trim();
  res.json(readHiveSnapshot(hiveRoot));
});

app.post('/api/hive/dispatch', (req, res) => {
  try {
    const hiveRoot = (process.env.HIVE_ROOT || '').trim();
    const { subject, body, work } = req.body ?? {};
    if (!body || !String(body).trim()) {
      res.status(400).json({ error: 'Cannot dispatch an empty plan.' });
      return;
    }
    const result = dispatchPlanToHive(hiveRoot, { subject, body, work });
    res.status(201).json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Hive dispatch failed' });
  }
});

app.post('/api/export/obsidian', (req, res) => {
  try {
    const vaultPath = (process.env.OBSIDIAN_VAULT_PATH || '').trim();
    const { title, topic, presetName, bots, messages } = req.body ?? {};
    const markdown = buildObsidianNote({
      title,
      topic,
      presetName,
      bots: Array.isArray(bots) ? bots : [],
      messages: Array.isArray(messages) ? messages : [],
    });

    if (vaultPath && fs.existsSync(vaultPath)) {
      const saved = exportNoteToObsidian(vaultPath, { title: title || topic, markdown });
      res.status(201).json({ ok: true, savedToVault: true, ...saved, markdown });
      return;
    }

    res.json({ ok: true, savedToVault: false, markdown });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Export failed' });
  }
});

// Serve built production frontend when `dist/` exists
const distDir = path.resolve(__dirname, '..', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, '127.0.0.1', () => {
  console.log(`[multi-agent-lounge] API server listening on http://127.0.0.1:${PORT}`);
});
