import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { AGY_MODEL_CHOICES, buildObsidianNote, generateBotTurn, resolveAgyBinary } from './aiRouter.js';
import { dispatchPlanToHive, exportNoteToObsidian, readHiveSnapshot } from './hiveBridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 4175);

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
    obsidianAvailable: Boolean(obsidianVaultPath && fs.existsSync(obsidianVaultPath)),
    obsidianVaultPath,
  });
});

app.post('/api/chat/turn', async (req, res) => {
  try {
    const { speaker, bots, messages, topic, presetId, presetName, preferredProvider, agyModel, huddleRunning } =
      req.body ?? {};
    if (!speaker?.id || !speaker?.name || !Array.isArray(bots)) {
      res.status(400).json({ error: 'speaker and bots array are required' });
      return;
    }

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
      env: process.env,
    });

    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Turn generation failed' });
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
