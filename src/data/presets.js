export const BOT_PALETTES = [
  { color: '#c084fc', shirt: '#7c3aed', hair: '#2e1065', skin: '#f5c7a9' },
  { color: '#38bdf8', shirt: '#0284c7', hair: '#1e293b', skin: '#e8b496' },
  { color: '#fb7185', shirt: '#e11d48', hair: '#451a03', skin: '#f8d0b8' },
  { color: '#34d399', shirt: '#059669', hair: '#3b2416', skin: '#d99e7c' },
  { color: '#fbbf24', shirt: '#d97706', hair: '#1c1917', skin: '#f0bfa0' },
  { color: '#f472b6', shirt: '#db2777', hair: '#312e81', skin: '#f6cab0' },
];

export const ROOM_PRESETS = [
  {
    id: 'creative-lounge',
    name: 'Creative Dev Lounge',
    badge: 'Brainstorm',
    defaultTopic: 'Designing our next feature: live voice chat, dark mode polish, and Obsidian export',
    description: 'Product, Frontend, Backend, and QA teammates debating features and architecture around the lounge table.',
    bots: [
      {
        id: 'nova',
        name: 'Nova',
        role: 'Product Manager',
        personality: 'Energetic, user-focused, keeps the team aligned on small high-impact milestones.',
        color: '#c084fc',
        shirt: '#7c3aed',
        hair: '#2e1065',
        skin: '#f5c7a9',
        pitch: 520,
        homeZone: 'table_w',
      },
      {
        id: 'kai',
        name: 'Kai',
        role: 'Backend Architect',
        personality: 'Pragmatic systems thinker who cares about clean APIs, fallbacks, and database integrity.',
        color: '#38bdf8',
        shirt: '#0284c7',
        hair: '#1e293b',
        skin: '#e8b496',
        pitch: 340,
        homeZone: 'table_n',
      },
      {
        id: 'mia',
        name: 'Mia',
        role: 'Frontend & UX Designer',
        personality: 'Creative visual thinker focused on cozy pixel aesthetics, responsive layouts, and smooth UX.',
        color: '#fb7185',
        shirt: '#e11d48',
        hair: '#451a03',
        skin: '#f8d0b8',
        pitch: 590,
        homeZone: 'table_e',
      },
      {
        id: 'leo',
        name: 'Leo',
        role: 'QA & Edge-Case Critic',
        personality: 'Sharp, friendly skeptic who spots race conditions, quota limits, and broken mobile states early.',
        color: '#34d399',
        shirt: '#059669',
        hair: '#3b2416',
        skin: '#d99e7c',
        pitch: 410,
        homeZone: 'table_s',
      },
    ],
  },
  {
    id: 'defense-panel',
    name: 'CSP109 Defense Panel',
    badge: 'Mock Defense',
    defaultTopic: 'Defending Cabuyao HAIN Center: Priority-Indexed Appointment Scheduling & 3NF MySQL Schema',
    description: 'Practice your project/thesis defense against 4 realistic panelists who grill DB design, UX, and security.',
    bots: [
      {
        id: 'santos',
        name: 'Dean Santos',
        role: 'Panel Chair',
        personality: 'Fair, structured academic chair who keeps defense questions focused on objectives and real-world impact.',
        color: '#fbbf24',
        shirt: '#b45309',
        hair: '#475569',
        skin: '#e2ae8c',
        pitch: 320,
        homeZone: 'table_n',
      },
      {
        id: 'reyes',
        name: 'Dr. Reyes',
        role: 'Database & 3NF Critic',
        personality: 'Strict database professor who drills normalization, row locks, indexes, and foreign-key constraints.',
        color: '#38bdf8',
        shirt: '#1d4ed8',
        hair: '#1e293b',
        skin: '#d99e7c',
        pitch: 360,
        homeZone: 'table_w',
      },
      {
        id: 'lim',
        name: 'Prof. Lim',
        role: 'UI/UX & Accessibility Panelist',
        personality: 'Detail-oriented HCI reviewer who checks mobile responsiveness, print flows, and resident clarity.',
        color: '#fb7185',
        shirt: '#be185d',
        hair: '#292524',
        skin: '#f6cab0',
        pitch: 560,
        homeZone: 'table_e',
      },
      {
        id: 'cruz',
        name: 'Engr. Cruz',
        role: 'Security & Edge-Case Panelist',
        personality: 'Security engineer who probes RBAC role bypasses, CSRF, rate limiting, and invalid date inputs.',
        color: '#34d399',
        shirt: '#047857',
        hair: '#171717',
        skin: '#e5b293',
        pitch: 390,
        homeZone: 'table_s',
      },
    ],
  },
  {
    id: 'study-cafe',
    name: 'CS Study Café',
    badge: 'Study Group',
    defaultTopic: 'Software Engineering 1: 3NF Normalization, Concurrency Locks, and REST RBAC',
    description: 'Chill study partners who explain concepts simply, quiz you, and share real-world coding examples.',
    bots: [
      {
        id: 'ada',
        name: 'Ada',
        role: 'Concept Explainer',
        personality: 'Warm, crystal-clear teacher who uses simple analogies and step-by-step mental models.',
        color: '#c084fc',
        shirt: '#6d28d9',
        hair: '#3b0764',
        skin: '#f5c7a9',
        pitch: 540,
        homeZone: 'sofa_1',
      },
      {
        id: 'turing',
        name: 'Turing',
        role: 'Quiz Master',
        personality: 'Playful challenger who asks short exam-style questions and checks if you truly understand why.',
        color: '#38bdf8',
        shirt: '#0369a1',
        hair: '#334155',
        skin: '#f0bfa0',
        pitch: 370,
        homeZone: 'table_n',
      },
      {
        id: 'grace',
        name: 'Grace',
        role: 'Real-World Example Builder',
        personality: 'Hands-on engineer who connects theory directly to real bugs in Laravel, React, and MySQL.',
        color: '#34d399',
        shirt: '#059669',
        hair: '#451a03',
        skin: '#e8b496',
        pitch: 490,
        homeZone: 'coffee_1',
      },
    ],
  },
];

export function selectNextSpeaker({ bots, messages, lastSpeakerId }) {
  if (!bots.length) return null;
  const last = messages[messages.length - 1];

  // 1. Honor explicit @mention in the latest message
  if (last?.text) {
    for (const bot of bots) {
      if (bot.id === lastSpeakerId) continue;
      const escaped = bot.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`@${escaped}\\b`, 'i').test(last.text)) {
        return bot;
      }
    }
  }

  // 2. Fair round-robin avoiding immediate self-reply
  const candidates = bots.filter((b) => b.id !== lastSpeakerId);
  if (!candidates.length) return bots[0];

  const recentCounts = new Map(candidates.map((b) => [b.id, 0]));
  for (const m of messages.slice(-8)) {
    if (m.provider !== 'system' && recentCounts.has(m.senderId)) {
      recentCounts.set(m.senderId, recentCounts.get(m.senderId) + 1);
    }
  }
  candidates.sort((a, b) => (recentCounts.get(a.id) ?? 0) - (recentCounts.get(b.id) ?? 0));
  return candidates[0];
}
