import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ghCache = new Map(); // "owner/repo" -> { expiresAt, summary }

/**
 * Build a compact, secret-free context snippet of the active local workspace
 * (directory structure, git branch/status, and README excerpt).
 */
export async function buildLocalRepoContext(projectRoot) {
  if (!projectRoot || !fs.existsSync(projectRoot)) return '';
  try {
    const entries = fs
      .readdirSync(projectRoot, { withFileTypes: true })
      .filter((d) => !['node_modules', '.git', 'vendor', 'dist', 'out', '.lounge-hive'].includes(d.name))
      .slice(0, 28)
      .map((d) => (d.isDirectory() ? `${d.name}/` : d.name));

    let branch = '';
    let changed = [];
    try {
      const [{ stdout: br }, { stdout: st }] = await Promise.all([
        execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
          cwd: projectRoot,
          windowsHide: true,
          timeout: 2500,
        }),
        execFileAsync('git', ['status', '--short'], {
          cwd: projectRoot,
          windowsHide: true,
          timeout: 2500,
        }),
      ]);
      branch = String(br || '').trim();
      changed = String(st || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 10);
    } catch {
      // Not a git repo
    }

    let readmeSnippet = '';
    for (const candidate of ['README.md', 'readme.md', 'PROJECT_SPEC.md']) {
      const p = path.join(projectRoot, candidate);
      if (fs.existsSync(p)) {
        readmeSnippet = fs.readFileSync(p, 'utf8').slice(0, 1200).trim();
        break;
      }
    }

    return [
      `Active Local Repository: ${path.basename(projectRoot)} (${projectRoot})`,
      branch ? `Git Branch: ${branch}${changed.length ? ` (${changed.length} modified: ${changed.slice(0, 5).join(', ')})` : ' (clean)'}` : '',
      `Top-level files: ${entries.join(', ')}`,
      readmeSnippet ? `README excerpt:\n${readmeSnippet}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  } catch {
    return '';
  }
}

/**
 * Detect public GitHub repository URLs in recent messages and fetch cached public
 * metadata + README excerpt so Huddle bots can inspect real GitHub repos.
 */
export async function fetchGitHubUrlContext(messages = [], topic = '') {
  const haystack = [
    topic || '',
    ...(messages || []).slice(-6).map((m) => m.text || ''),
  ].join('\n');

  const match = haystack.match(/https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#\s]|$)/i);
  if (!match) return '';

  const owner = match[1];
  const repo = match[2].replace(/\.git$/i, '');
  const key = `${owner}/${repo}`.toLowerCase();
  const cached = ghCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.summary;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'multi-agent-lounge',
    };
    const [metaRes, readmeRes] = await Promise.all([
      fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {
        headers,
        signal: controller.signal,
      }),
      fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/readme`, {
        headers,
        signal: controller.signal,
      }).catch(() => null),
    ]);

    if (!metaRes.ok) return '';
    const meta = await metaRes.json();

    let readmeExcerpt = '';
    if (readmeRes && readmeRes.ok) {
      const rData = await readmeRes.json().catch(() => null);
      if (rData?.content && rData.encoding === 'base64') {
        readmeExcerpt = Buffer.from(rData.content, 'base64').toString('utf8').slice(0, 1200).trim();
      }
    }

    const summary = [
      `Referenced GitHub Repo: ${meta.full_name} (${meta.html_url})`,
      meta.description ? `Description: ${meta.description}` : '',
      `Language: ${meta.language || 'Unknown'} | Stars: ${meta.stargazers_count ?? 0} | License: ${meta.license?.spdx_id || 'Unknown'} | Default Branch: ${meta.default_branch || 'main'}`,
      Array.isArray(meta.topics) && meta.topics.length ? `Topics: ${meta.topics.join(', ')}` : '',
      readmeExcerpt ? `README excerpt:\n${readmeExcerpt}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    ghCache.set(key, { expiresAt: Date.now() + 5 * 60_000, summary });
    return summary;
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}
