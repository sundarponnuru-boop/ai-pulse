// Zero-dependency auto-updating AI News server with SSE live updates and persistent JSON cache.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchSource } from './lib/feeds.js';
import { clusterStories } from './lib/cluster.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const SOURCES_PATH = path.join(__dirname, 'sources.json');
const DATA_DIR = path.join(__dirname, 'data');
const CACHE_PATH = path.join(DATA_DIR, 'cache.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

let config = loadConfig();
let state = loadCache();
let isRefreshing = false;
let refreshTimer = null;
const sseClients = new Set();

function loadConfig() {
  return JSON.parse(fs.readFileSync(SOURCES_PATH, 'utf-8'));
}

function saveConfig(nextConfig) {
  config = nextConfig;
  fs.writeFileSync(SOURCES_PATH, JSON.stringify(config, null, 2) + '\n', 'utf-8');
  scheduleAutoRefresh();
}

function loadCache() {
  try {
    if (fs.existsSync(CACHE_PATH)) {
      return JSON.parse(fs.readFileSync(CACHE_PATH, 'utf-8'));
    }
  } catch {
    // Ignore corrupted cache and refetch cleanly
  }
  return {
    items: [],
    lastUpdated: null,
    nextUpdateAt: null,
    sourceHealth: {},
  };
}

function saveCache() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CACHE_PATH, JSON.stringify(state, null, 2), 'utf-8');
}

function broadcastEvent(event, payload) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(msg);
    } catch {
      sseClients.delete(res);
    }
  }
}

function computeNextUpdateIso() {
  const mins = Math.max(2, Number(config.refreshMinutes) || 15);
  return new Date(Date.now() + mins * 60 * 1000).toISOString();
}

function scheduleAutoRefresh() {
  if (refreshTimer) clearInterval(refreshTimer);
  const mins = Math.max(2, Number(config.refreshMinutes) || 15);
  state.nextUpdateAt = computeNextUpdateIso();
  refreshTimer = setInterval(() => {
    refreshAllFeeds('auto').catch((err) => console.error('Auto-refresh error:', err));
  }, mins * 60 * 1000);
}

async function refreshAllFeeds(trigger = 'manual') {
  if (isRefreshing) return { skipped: true, reason: 'Already refreshing' };
  isRefreshing = true;
  broadcastEvent('sync-start', { trigger, startedAt: new Date().toISOString() });

  try {
    const enabledSources = (config.sources || []).filter((s) => s.enabled !== false);
    const maxItemsPerSource = Number(config.maxItemsPerSource) || 18;
    const maxTotalItems = Number(config.maxTotalItems) || 120;
    const retentionMs = (Number(config.retentionDays) || 14) * 24 * 60 * 60 * 1000;
    const cutoff = Date.now() - retentionMs;

    const results = await Promise.all(
      enabledSources.map((source) => fetchSource(source, maxItemsPerSource))
    );

    const newHealth = { ...state.sourceHealth };
    const freshItems = [];
    for (const res of results) {
      newHealth[res.sourceId] = {
        ok: res.ok,
        count: res.count,
        latencyMs: res.latencyMs,
        fetchedAt: res.fetchedAt,
        error: res.error,
      };
      if (res.ok) freshItems.push(...res.items);
    }

    // Merge with recent cached items so transient feed hiccups don't blank stories.
    const survivingOld = (state.items || []).filter((item) => {
      const ts = new Date(item.publishedAt).getTime();
      return Number.isFinite(ts) && ts >= cutoff;
    });

    const combined = [...freshItems, ...survivingOld].filter((item) => {
      const ts = new Date(item.publishedAt).getTime();
      return Number.isFinite(ts) && ts >= cutoff;
    });

    const prevUrls = new Set((state.items || []).map((i) => i.url));
    const clustered = clusterStories(combined).slice(0, maxTotalItems);
    const newCount = clustered.filter((i) => !prevUrls.has(i.url)).length;

    state = {
      items: clustered,
      lastUpdated: new Date().toISOString(),
      nextUpdateAt: computeNextUpdateIso(),
      sourceHealth: newHealth,
    };
    saveCache();

    const summary = {
      trigger,
      total: clustered.length,
      newCount,
      lastUpdated: state.lastUpdated,
      nextUpdateAt: state.nextUpdateAt,
    };
    broadcastEvent('updated', summary);
    console.log(`[AI Pulse] Synced (${trigger}): ${clustered.length} stories (${newCount} new) from ${enabledSources.length} sources`);
    return summary;
  } finally {
    isRefreshing = false;
  }
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 200_000) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  const target = pathname === '/' ? '/index.html' : pathname;
  const resolved = path.normalize(path.join(PUBLIC_DIR, target));
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(resolved, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  // Live Server-Sent Events stream for instant browser auto-updates
  if (pathname === '/api/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ lastUpdated: state.lastUpdated, nextUpdateAt: state.nextUpdateAt })}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  // News query endpoint
  if (pathname === '/api/news' && req.method === 'GET') {
    const category = url.searchParams.get('category') || 'All';
    const sourceId = url.searchParams.get('source') || '';
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const sort = url.searchParams.get('sort') || 'latest';

    let items = [...(state.items || [])];
    if (category && category !== 'All') {
      items = items.filter((i) => i.category.toLowerCase() === category.toLowerCase());
    }
    if (sourceId) {
      items = items.filter((i) => (i.sources || []).some((s) => s.sourceId === sourceId) || i.sourceId === sourceId);
    }
    if (q) {
      items = items.filter((i) => {
        const hay = [
          i.title,
          i.summary,
          i.sourceName,
          i.author,
          ...(i.takeaways || []),
          ...(i.specs || []).map((s) => `${s.label} ${s.value}`),
          ...(i.tags || []),
        ].join(' ').toLowerCase();
        return hay.includes(q);
      });
    }

    if (sort === 'covered') {
      items.sort((a, b) => (b.sources?.length || 1) - (a.sources?.length || 1) || new Date(b.publishedAt) - new Date(a.publishedAt));
    } else if (sort === 'trending') {
      const score = (i) =>
        (i.sources?.length || 1) * 180 +
        (i.metrics?.likes || 0) * 0.25 +
        (i.metrics?.points || 0) * 2 +
        (i.metrics?.upvotes || 0) * 12 +
        (i.specs?.length || 0) * 15;
      items.sort((a, b) => score(b) - score(a));
    } else {
      items.sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
    }

    const categoryCounts = { All: state.items.length };
    for (const item of state.items) {
      categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;
    }

    return sendJson(res, 200, {
      items,
      total: state.items.length,
      filteredTotal: items.length,
      categoryCounts,
      lastUpdated: state.lastUpdated,
      nextUpdateAt: state.nextUpdateAt,
      refreshMinutes: config.refreshMinutes,
      isRefreshing,
    });
  }

  // Trigger immediate live sync
  if (pathname === '/api/refresh' && req.method === 'POST') {
    const result = await refreshAllFeeds('manual');
    return sendJson(res, 200, result);
  }

  // Sources & settings CRUD (writes directly to sources.json!)
  if (pathname === '/api/sources' && req.method === 'GET') {
    return sendJson(res, 200, {
      refreshMinutes: config.refreshMinutes,
      sources: (config.sources || []).map((s) => ({
        ...s,
        health: state.sourceHealth?.[s.id] || null,
      })),
    });
  }

  if (pathname === '/api/settings' && req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const mins = Number(body.refreshMinutes);
      if (!Number.isFinite(mins) || mins < 2 || mins > 360) {
        return sendJson(res, 400, { error: 'refreshMinutes must be between 2 and 360' });
      }
      saveConfig({ ...config, refreshMinutes: Math.round(mins) });
      broadcastEvent('settings-updated', { refreshMinutes: config.refreshMinutes, nextUpdateAt: state.nextUpdateAt });
      return sendJson(res, 200, { refreshMinutes: config.refreshMinutes, nextUpdateAt: state.nextUpdateAt });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (pathname === '/api/sources' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const rawUrl = String(body.url || '').trim();
      const defaultCategory = String(body.defaultCategory || 'Industry').trim();
      if (!name || !rawUrl) {
        return sendJson(res, 400, { error: 'Both name and feed URL are required.' });
      }
      let parsed;
      try {
        parsed = new URL(rawUrl);
      } catch {
        return sendJson(res, 400, { error: 'Invalid URL.' });
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return sendJson(res, 400, { error: 'Feed URL must use http:// or https://.' });
      }
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `feed-${Date.now()}`;
      if (config.sources.some((s) => s.url === parsed.toString() || s.id === id)) {
        return sendJson(res, 409, { error: 'This source is already configured.' });
      }
      const newSource = {
        id,
        name,
        type: body.type === 'atom' ? 'atom' : 'rss',
        url: parsed.toString(),
        defaultCategory,
        enabled: true,
      };
      saveConfig({ ...config, sources: [...config.sources, newSource] });
      refreshAllFeeds('source-added').catch(() => {});
      return sendJson(res, 201, newSource);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (pathname.startsWith('/api/sources/') && req.method === 'PATCH') {
    const id = decodeURIComponent(pathname.slice('/api/sources/'.length));
    try {
      const body = await readJsonBody(req);
      const idx = config.sources.findIndex((s) => s.id === id);
      if (idx === -1) return sendJson(res, 404, { error: 'Source not found' });
      const updated = {
        ...config.sources[idx],
        ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
        ...(typeof body.defaultCategory === 'string' ? { defaultCategory: body.defaultCategory } : {}),
      };
      const sources = [...config.sources];
      sources[idx] = updated;
      saveConfig({ ...config, sources });
      return sendJson(res, 200, updated);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (pathname.startsWith('/api/sources/') && req.method === 'DELETE') {
    const id = decodeURIComponent(pathname.slice('/api/sources/'.length));
    const nextSources = config.sources.filter((s) => s.id !== id);
    if (nextSources.length === config.sources.length) {
      return sendJson(res, 404, { error: 'Source not found' });
    }
    saveConfig({ ...config, sources: nextSources });
    return sendJson(res, 200, { deleted: id });
  }

  if (pathname === '/api/health') {
    return sendJson(res, 200, { status: 'ok', stories: state.items.length, lastUpdated: state.lastUpdated });
  }

  serveStatic(req, res, pathname);
});

server.listen(PORT, () => {
  console.log(`AI Pulse running at http://localhost:${PORT}`);
  scheduleAutoRefresh();
  // Fetch immediately on boot so the very first view has fresh internet news
  refreshAllFeeds('startup').catch((err) => console.error('Startup refresh error:', err));
});
