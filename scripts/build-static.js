// Builds a self-contained static site into ./dist for GitHub Pages (zero dependencies).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchSource } from '../lib/feeds.js';
import { clusterStories } from '../lib/cluster.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SOURCES_PATH = path.join(ROOT, 'sources.json');
const PUBLIC_DIR = path.join(ROOT, 'public');
const DIST_DIR = path.join(ROOT, 'dist');
const DIST_DATA_DIR = path.join(DIST_DIR, 'data');

async function buildStatic() {
  const config = JSON.parse(fs.readFileSync(SOURCES_PATH, 'utf-8'));
  const enabledSources = (config.sources || []).filter((s) => s.enabled !== false);
  const maxItemsPerSource = Number(config.maxItemsPerSource) || 18;
  const maxTotalItems = Number(config.maxTotalItems) || 120;
  const retentionMs = (Number(config.retentionDays) || 14) * 24 * 60 * 60 * 1000;
  const cutoff = Date.now() - retentionMs;

  console.log(`[build-static] Fetching ${enabledSources.length} live AI news feeds…`);
  const results = await Promise.all(
    enabledSources.map((source) => fetchSource(source, maxItemsPerSource))
  );

  const sourceHealth = {};
  const freshItems = [];
  for (const res of results) {
    sourceHealth[res.sourceId] = {
      ok: res.ok,
      count: res.count,
      latencyMs: res.latencyMs,
      fetchedAt: res.fetchedAt,
      error: res.error,
    };
    if (res.ok) freshItems.push(...res.items);
  }

  // Carry over previous snapshot stories briefly if a feed had a temporary hiccup.
  let previousItems = [];
  const prevCachePath = path.join(ROOT, 'data', 'cache.json');
  const prevDistPath = path.join(DIST_DATA_DIR, 'news.json');
  for (const candidate of [prevDistPath, prevCachePath]) {
    try {
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf-8'));
        if (Array.isArray(parsed.items)) {
          previousItems = parsed.items;
          break;
        }
      }
    } catch {
      // Ignore invalid prior snapshot
    }
  }

  const combined = [...freshItems, ...previousItems].filter((item) => {
    const ts = new Date(item.publishedAt).getTime();
    return Number.isFinite(ts) && ts >= cutoff;
  });

  const clustered = clusterStories(combined).slice(0, maxTotalItems);
  const categoryCounts = { All: clustered.length };
  for (const item of clustered) {
    categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;
  }

  const nowIso = new Date().toISOString();
  const refreshMinutes = Number(config.refreshMinutes) || 20;
  const nextUpdateAt = new Date(Date.now() + refreshMinutes * 60 * 1000).toISOString();

  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(DIST_DATA_DIR, { recursive: true });

  // Copy static frontend assets
  for (const file of fs.readdirSync(PUBLIC_DIR)) {
    fs.copyFileSync(path.join(PUBLIC_DIR, file), path.join(DIST_DIR, file));
  }

  // Prevent Jekyll from ignoring anything on GitHub Pages
  fs.writeFileSync(path.join(DIST_DIR, '.nojekyll'), '');

  fs.writeFileSync(
    path.join(DIST_DATA_DIR, 'news.json'),
    JSON.stringify({
      mode: 'static',
      items: clustered,
      total: clustered.length,
      categoryCounts,
      lastUpdated: nowIso,
      nextUpdateAt,
      refreshMinutes,
      isRefreshing: false,
    }, null, 2),
    'utf-8'
  );

  fs.writeFileSync(
    path.join(DIST_DATA_DIR, 'sources.json'),
    JSON.stringify({
      mode: 'static',
      refreshMinutes,
      sources: (config.sources || []).map((s) => ({
        ...s,
        health: sourceHealth[s.id] || null,
      })),
    }, null, 2),
    'utf-8'
  );

  const okCount = Object.values(sourceHealth).filter((h) => h.ok).length;
  console.log(`[build-static] Built dist/ with ${clustered.length} stories from ${okCount}/${enabledSources.length} healthy sources.`);
}

buildStatic().catch((err) => {
  console.error('[build-static] Failed:', err);
  process.exit(1);
});
