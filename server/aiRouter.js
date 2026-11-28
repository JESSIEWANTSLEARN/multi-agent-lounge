import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const AGY_MODEL_CHOICES = [
  { id: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Low · Fast)' },
  { id: 'gemini-3.8-flash-medium', label: 'Gemini 3.8 Flash (Medium)' },
  { id: 'gemini-4-argon-low', label: 'Gemini 4 Argon (Low)' },
  { id: 'gemini-4-neon-low', label: 'Gemini 4 Neon (Low)' },
  { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
];

export function resolveAgyBinary(env = process.env) {
  const configured = (env.AGY_BIN || '').trim();
  if (configured && fs.existsSync(configured)) return configured;

  const candidates =
    process.platform === 'win32'
      ? [
          path.join(env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'agy', 'bin', 'agy.exe'),
          path.join(os.homedir(), '.local', 'bin', 'agy.exe'),
        ]
      : [
          path.join(os.homedir(), '.local', 'bin', 'agy'),
          '/usr/local/bin/agy',
        ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Multi-provider AI router with automatic quota/availability fallback:
 *   auto: Antigravity CLI (agy) -> Gemini API -> Demo Mode
 *
 * Keeps prompts compact so bots converse quickly and stay readable in speech bubbles.
 */

function compactHistory(messages, limit = 10) {
  return (messages ?? [])
    .slice(-limit)
    .map((m) => `${m.senderName} (${m.senderRole || 'Participant'}): ${m.text}`)
    .join('\n');
}

function buildSystemPrompt(speaker, bots, topic, presetName, engineLabel, lastIsUser, huddleRunning, repoContext = '') {
  const roster = bots
    .map((b) => `- ${b.name} (${b.role}): ${b.personality}`)
    .join('\n');

  return [
    `You are ${speaker.name}, acting as "${speaker.role}" in a 2D pixel lounge called "${presetName || 'Multi-Agent Lounge'}".`,
    `Engine powering you: ${engineLabel}.`,
    `Personality & style: ${speaker.personality}`,
    `Background room topic (optional context): ${topic}`,
    `Other participants in the room:\n${roster}`,
    repoContext ? `\nLive Repository Context (fetched by the Lounge harness for you to inspect):\n${repoContext}` : '',
    '',
    'Rules:',
    '- Reply in 1 to 2 crisp, natural sentences (max ~38 words) so it fits cleanly inside a pixel speech bubble.',
    lastIsUser
      ? '- IMPORTANT: The human ("You") just spoke directly to the room. Reply directly and naturally to what they actually said! If Live Repository Context is provided above, use those real facts directly instead of saying you cannot see the repo.'
      : '- React directly to the latest speaker and move the room topic forward. Use @Name occasionally to hand off to a teammate.',
    !huddleRunning && lastIsUser
      ? '- Address the human directly (do not end with an unanswered question to another bot).'
      : '- Keep the team conversation collaborative and lively.',
    '- Do NOT use tools, do NOT inspect files, and do NOT prefix your reply with your own name or markdown headings.',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildUserTurnPrompt({ historyText, topic, lastMsg }) {
  if (!historyText) {
    return `Start the room discussion in character on the topic: "${topic}".`;
  }
  if (lastMsg?.senderType === 'user') {
    return `Recent room conversation:\n${historyText}\n\nThe human ("You") just said: "${lastMsg.text}"\nReply directly and naturally to them in character.`;
  }
  return `Recent room conversation:\n${historyText}\n\nRespond briefly in character to the latest message on "${topic}".`;
}

async function callAntigravityCli({ agyBin, model, systemPrompt, userTurn }) {
  const combinedPrompt = `${systemPrompt}\n\n---\n${userTurn}`;

  // Strip hive hook env vars so Munder Difflin's global agy-hook.cjs stays a no-op
  const cleanEnv = { ...process.env };
  delete cleanEnv.AGENT_ID;
  delete cleanEnv.HIVE_SOCK;
  delete cleanEnv.HIVE_ROOT;

  const args = [
    '-p',
    combinedPrompt,
    '--disable-slash-commands',
    '--output-format',
    'text',
    '--print-timeout',
    '30s',
  ];
  if (model) {
    args.push('--model', model);
  }

  const { stdout } = await execFileAsync(agyBin, args, {
    cwd: os.tmpdir(),
    env: cleanEnv,
    windowsHide: true,
    timeout: 35_000,
    maxBuffer: 512 * 1024,
  });

  const text = String(stdout || '')
    .replace(/\r\n/g, '\n')
    .trim();

  if (!text) throw new Error('Antigravity CLI returned an empty response');
  return text;
}

async function callGemini({ apiKey, model, systemPrompt, userTurn }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [
          {
            role: 'user',
            parts: [{ text: userTurn }],
          },
        ],
        generationConfig: {
          temperature: 0.8,
          maxOutputTokens: 160,
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini HTTP ${res.status}: ${errText.slice(0, 140)}`);
    }

    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim();

    if (!text) throw new Error('Gemini returned an empty response');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function callOllama({ baseUrl, model, systemPrompt, userTurn }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userTurn },
        ],
        options: { num_predict: 140, temperature: 0.8 },
      }),
    });
    if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
    const data = await res.json();
    const text = data?.message?.content?.trim();
    if (!text) throw new Error('Ollama returned an empty response');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

function generateDemoReply({ speaker, bots, messages, topic, presetId }) {
  const peers = bots.filter((b) => b.id !== speaker.id);
  const peer = peers.length ? peers[messages.length % peers.length] : null;
  const lastMsg = messages[messages.length - 1];
  const shortTopic = (topic || 'our project').slice(0, 70);
  const lastIsUser = lastMsg?.senderType === 'user';

  if (lastIsUser) {
    const userSnippet = lastMsg.text.slice(0, 68);
    if (presetId === 'defense-panel') {
      const bank = [
        `Good point on "${userSnippet}". Walk me through how your schema enforces that under concurrent requests without race conditions.`,
        `I hear you—"${userSnippet}" sounds clear on paper, but how does a non-technical user recover if validation fails on mobile?`,
        `Interesting answer regarding "${userSnippet}". What edge case could still bypass your authorization check, @${peer?.name ?? 'Panel'}?`,
        `Thanks for clarifying "${userSnippet}". Let's check whether your test cases actually prove that behavior end-to-end.`,
      ];
      return bank[messages.length % bank.length];
    }
    const bank = [
      `Love that direction ("${userSnippet}")! @${peer?.name ?? 'Team'}, how should we split the first small milestone so we can verify it fast?`,
      `Got it—building around "${userSnippet}" keeps the scope super focused. I can outline the exact edge cases while @${peer?.name ?? 'Team'} drafts the flow.`,
      `Makes total sense on "${userSnippet}". Let's lock down the contract first, then export the agreed steps straight to Obsidian or Munder Difflin.`,
      `Great call! Focusing on "${userSnippet}" avoids over-engineering. @${peer?.name ?? 'Team'}, anything blocking us from shipping that first?`,
    ];
    return bank[messages.length % bank.length];
  }

  const turnIdx = messages.length;
  if (presetId === 'defense-panel') {
    const role = speaker.role.toLowerCase();
    if (role.includes('database') || role.includes('3nf')) {
      const lines = [
        `Looking at "${shortTopic}", convince me your tables are strictly in 3NF—are there any transitive dependencies or missing UNIQUE constraints?`,
        `What happens when two residents book the last slot at the exact same millisecond? Show me your transaction lock strategy.`,
        `Good, now check your indexes: if your query uses a function on a date column, MySQL ignores the index. How did you avoid that?`,
      ];
      return lines[turnIdx % lines.length];
    }
    if (role.includes('ui') || role.includes('ux')) {
      const lines = [
        `For "${shortTopic}", what happens on a 360px phone screen when a resident opens the booking modal or prints a confirmation slip?`,
        `Wait—if a resident's session expires mid-form, do they get a clear redirect and message, or a confusing raw error?`,
        `@${peer?.name ?? 'Chair'}, I also want to verify accessible error states and keyboard focus inside dialogs before signing off.`,
      ];
      return lines[turnIdx % lines.length];
    }
    if (role.includes('security')) {
      const lines = [
        `Let's stress-test "${shortTopic}" for security: if a resident manually hits a staff API route or tampers with an appointment ID, what stops them?`,
        `Are your cookie-authenticated endpoints protected against CSRF and brute-force login attempts with rate limiting?`,
        `Also verify your .env and credentials are strictly excluded from Git—no secrets in commit history, right @${peer?.name ?? 'Panel'}?`,
      ];
      return lines[turnIdx % lines.length];
    }
    const chairLines = [
      `Welcome to the mock defense on "${shortTopic}"! Pitch your core problem and architecture in 2–3 sentences, and the panel will grill you.`,
      `Solid exchange so far—let's hear the presenter's direct answer in the chat box below before we score this round.`,
      `@${peer?.name ?? 'Panel'}, let's wrap this topic with one concrete improvement the presenter can add before final defense.`,
    ];
    return chairLines[turnIdx % chairLines.length];
  }

  if (presetId === 'study-cafe') {
    const role = speaker.role.toLowerCase();
    if (role.includes('explainer')) {
      const lines = [
        `Let's break down "${shortTopic}" simply: start with the core problem it solves, then trace one real input all the way to the output.`,
        `Think of it like a restaurant kitchen—clear separation of roles prevents chaos when traffic spikes. @${peer?.name ?? 'Turing'}, ready with a quick check question?`,
        `Key rule to remember for exams: always tie the theory back to a concrete constraint in your schema or API contract.`,
      ];
      return lines[turnIdx % lines.length];
    }
    if (role.includes('quiz')) {
      const lines = [
        `Quick quiz on "${shortTopic}": if you had to explain the #1 failure mode in one sentence to your professor, what would you say?`,
        `True or false—and explain why: adding more layers always improves maintainability? Drop your answer in chat!`,
        `Nice! Follow-up challenge for @${peer?.name ?? 'Grace'}: give us a real-world bug that happens when teams skip this principle.`,
      ];
      return lines[turnIdx % lines.length];
    }
    const exLines = [
      `Real-world example for "${shortTopic}": in a clinic scheduler, skipping a row lock lets two patients grab the 10th CT Scan slot at once!`,
      `Another practical case: converting local dates with toISOString() in UTC+8 silently shifts morning bookings to yesterday.`,
      `Want to test your understanding? Type your own example in chat and we'll refine it into a crisp Obsidian study note!`,
    ];
    return exLines[turnIdx % exLines.length];
  }

  const role = speaker.role.toLowerCase();
  if (role.includes('product') || role.includes('pm')) {
    const lines = [
      `Let's align on "${shortTopic}"—what is the smallest slice a user can feel immediately in the first 30 seconds?`,
      `Love that idea! @${peer?.name ?? 'Kai'}, can we keep the API contract dead-simple so the UI and backend don't block each other?`,
      `Once we agree on these 3 bullet points, we can export the spec to Obsidian or dispatch it straight to Munder Difflin's coding team.`,
    ];
    return lines[turnIdx % lines.length];
  }
  if (role.includes('backend') || role.includes('architect')) {
    const lines = [
      `For "${shortTopic}", I'd keep the server stateless with clean JSON endpoints and an automatic fallback chain so a single provider limit never stalls the room.`,
      `Agreed—and if we read the hive's fleet.json and inbox files read-only, we get live visibility without risking any write conflicts, @${peer?.name ?? 'Mia'}.`,
      `One guardrail: keep all secrets in .env (git-ignored) and validate every export path so writes stay strictly inside the target folder.`,
    ];
    return lines[turnIdx % lines.length];
  }
  if (role.includes('frontend') || role.includes('ux')) {
    const lines = [
      `Visual idea for "${shortTopic}": crisp pixel-art sprites on a cozy canvas on the left, paired with a clean dark-mode live chat feed on the right!`,
      `If bots physically gather around the round table when a huddle starts, you immediately see who is talking without hunting through tabs.`,
      `@${peer?.name ?? 'Leo'}, let's also add a pause button, speed slider, and mute toggle so the room stays chill while you work.`,
    ];
    return lines[turnIdx % lines.length];
  }
  const qaLines = [
    `Checking edge cases on "${shortTopic}": what happens if the user has no API key yet, or if a model hits a 429 credit limit mid-conversation?`,
    `If Demo Mode works out of the box and Antigravity falls back cleanly on errors, the app will never look frozen during a live demo!`,
    `@${peer?.name ?? 'Nova'}, I'd also verify keyboard accessibility and clean error banners before we ship v0.1 to GitHub.`,
  ];
  return qaLines[turnIdx % qaLines.length];
}

export async function generateBotTurn({
  speaker,
  bots,
  messages,
  topic,
  presetId,
  presetName,
  preferredProvider = 'auto',
  agyModel: requestedAgyModel,
  huddleRunning = false,
  repoContext = '',
  env,
}) {
  const historyText = compactHistory(messages, 10);
  const lastMsg = (messages ?? [])[Math.max(0, (messages ?? []).length - 1)];
  const lastIsUser = lastMsg?.senderType === 'user';
  const userTurn = buildUserTurnPrompt({ historyText, topic, lastMsg });

  const agyBin = resolveAgyBinary(env);
  const allowedAgy = new Set(AGY_MODEL_CHOICES.map((m) => m.id));
  const defaultAgyModel = (env.AGY_MODEL || 'gemini-3.8-flash-low').trim();
  const agyModel = requestedAgyModel && allowedAgy.has(requestedAgyModel) ? requestedAgyModel : defaultAgyModel;

  const geminiKey = (env.GEMINI_API_KEY || '').trim();
  const geminiModel = (env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
  const ollamaUrl = (env.OLLAMA_URL || '').trim();
  const ollamaModel = (env.OLLAMA_MODEL || 'llama3.2').trim();

  const order =
    preferredProvider === 'demo'
      ? ['demo']
      : preferredProvider === 'ollama'
        ? ['ollama', 'antigravity', 'gemini', 'demo']
        : preferredProvider === 'gemini'
          ? ['gemini', 'antigravity', 'demo']
          : ['antigravity', 'gemini', 'demo'];

  let fallbackReason = null;

  for (const provider of order) {
    if (provider === 'antigravity') {
      if (!agyBin) {
        if (preferredProvider === 'antigravity') {
          fallbackReason = 'Antigravity CLI (agy) not found — fell back automatically';
        }
        continue;
      }
      try {
        const systemPrompt = buildSystemPrompt(
          speaker,
          bots,
          topic,
          presetName,
          `Antigravity CLI (${agyModel})`,
          lastIsUser,
          huddleRunning,
          repoContext
        );
        const text = await callAntigravityCli({
          agyBin,
          model: agyModel,
          systemPrompt,
          userTurn,
        });
        return { text, providerUsed: `agy · ${agyModel}`, fallbackReason };
      } catch (err) {
        fallbackReason = `Antigravity CLI fallback (${err.message.slice(0, 90)})`;
      }
    }

    if (provider === 'gemini') {
      if (!geminiKey) {
        if (preferredProvider === 'gemini') {
          fallbackReason = 'GEMINI_API_KEY not set in .env — fell back automatically';
        }
        continue;
      }
      try {
        const systemPrompt = buildSystemPrompt(
          speaker,
          bots,
          topic,
          presetName,
          `Gemini API (${geminiModel})`,
          lastIsUser,
          huddleRunning,
          repoContext
        );
        const text = await callGemini({
          apiKey: geminiKey,
          model: geminiModel,
          systemPrompt,
          userTurn,
        });
        return { text, providerUsed: `gemini · ${geminiModel}`, fallbackReason };
      } catch (err) {
        fallbackReason = `${err.message} — auto-fallback active`;
      }
    }

    if (provider === 'ollama') {
      if (!ollamaUrl) continue;
      try {
        const systemPrompt = buildSystemPrompt(
          speaker,
          bots,
          topic,
          presetName,
          `Local Ollama (${ollamaModel})`,
          lastIsUser,
          huddleRunning,
          repoContext
        );
        const text = await callOllama({
          baseUrl: ollamaUrl,
          model: ollamaModel,
          systemPrompt,
          userTurn,
        });
        return { text, providerUsed: `ollama · ${ollamaModel}`, fallbackReason };
      } catch (err) {
        fallbackReason = fallbackReason
          ? `${fallbackReason}; Ollama unavailable`
          : `Ollama unreachable (${err.message}) — fell back`;
      }
    }

    if (provider === 'demo') {
      const text = generateDemoReply({ speaker, bots, messages, topic, presetId });
      return { text, providerUsed: 'demo', fallbackReason };
    }
  }

  const text = generateDemoReply({ speaker, bots, messages, topic, presetId });
  return { text, providerUsed: 'demo', fallbackReason };
}

export function buildObsidianNote({ title, topic, presetName, bots, messages }) {
  const now = new Date();
  const isoDate = now.toISOString().slice(0, 10);
  const safeTitle = (title || topic || 'Lounge Huddle').trim();
  const participants = bots.map((b) => `- **${b.name}** — ${b.role}`).join('\n');
  const highlights = messages
    .filter((m) => m.text && m.text.length > 20)
    .slice(-5)
    .map((m) => `- **${m.senderName}:** ${m.text}`)
    .join('\n');
  const transcript = messages
    .map((m) => `> **${m.senderName}** *(${m.senderRole || 'User'} · ${m.time || ''})*\n> ${m.text}`)
    .join('\n\n');

  return [
    '---',
    'tags:',
    '  - multi-agent-lounge',
    '  - huddle',
    `date: "${isoDate}"`,
    `preset: "${(presetName || 'Custom').replace(/"/g, "'")}"`,
    '---',
    '',
    `# ${safeTitle}`,
    '',
    `**Topic:** ${topic || 'General Discussion'}  `,
    `**Room Preset:** ${presetName || 'Custom Lounge'}  `,
    '**Related:** [[Home]] · [[Sprint & QA Log]]',
    '',
    '## Participants',
    participants || '- (No bots listed)',
    '',
    '## Recent Highlights',
    highlights || '- No messages yet.',
    '',
    '## Action Items',
    '- [ ] Review highlights and dispatch approved tasks to coding team',
    '',
    '## Full Transcript',
    transcript || '_No transcript recorded._',
    '',
  ].join('\n');
}
