// Deduplicates and clusters multi-source coverage of the same AI story (e.g., Telegram TinyASR across 4 feeds).

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'for', 'on', 'with', 'at', 'by', 'from', 'as', 'is', 'are',
  'was', 'were', 'be', 'been', 'being', 'it', 'its', 'this', 'that', 'these', 'those', 'into', 'now', 'new',
  'how', 'what', 'why', 'when', 'where', 'who', 'can', 'will', 'just', 'over', 'out', 'all', 'more', 'most',
  'model', 'models', 'ai', 'artificial', 'intelligence', 'news', 'trending', 'hugging', 'face', 'release',
  'releases', 'released', 'open', 'source', 'sources', 'sourced', 'announces', 'announced', 'launch', 'launches',
  'adds', 'shows', 'report', 'automatic', 'speech', 'recognition', 'language', 'languages',
]);

function normalizeUrl(raw = '') {
  try {
    const u = new URL(raw);
    u.hash = '';
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'ref']) {
      u.searchParams.delete(key);
    }
    return u.toString().replace(/\/$/, '').toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

function titleTokens(title = '') {
  return title
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9.\-+/ ]+/g, ' ')
    .split(/[\s/]+/)
    .map((t) => t.replace(/^[.\-+]+|[.\-+]+$/g, ''))
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const tok of a) {
    if (b.has(tok)) shared += 1;
  }
  const union = a.size + b.size - shared;
  return shared / union;
}

const COMMON_TECH_WORDS = new Set([
  'google', 'openai', 'meta', 'nvidia', 'apple', 'microsoft', 'amazon', 'anthropic', 'alibaba', 'telegram',
  'deepmind', 'github', 'python', 'javascript', 'browser', 'desktop', 'mobile', 'android', 'windows',
  'linux', 'server', 'system', 'systems', 'agent', 'agents', 'agentic', 'update', 'updates', 'review',
  'research', 'tooling', 'tools', 'video', 'image', 'images', 'audio', 'voice', 'local', 'cloud', 'world',
  'worlds', 'token', 'tokens', 'context', 'window', 'coding', 'developer', 'developers', 'building',
  'running', 'using', 'based', 'making', 'better', 'faster', 'smaller', 'larger', 'billion', 'million',
  'parameters', 'parameter', 'weights', 'checkpoint', 'dataset', 'training', 'inference', 'benchmark',
  'benchmarks', 'safeguards', 'security', 'privacy', 'platform', 'feature', 'features', 'memory',
  'network', 'support', 'supports', 'supported', 'state', 'science', 'future', 'today', 'first',
  'enterprise', 'assistant', 'assistants', 'chatbot', 'search', 'engine', 'studio', 'workspace',
]);

function shouldMerge(aTokens, bTokens, aTitle, bTitle) {
  let shared = 0;
  const sharedTokens = [];
  for (const tok of aTokens) {
    if (bTokens.has(tok)) {
      shared += 1;
      sharedTokens.push(tok);
    }
  }
  const hasDistinctProduct = sharedTokens.some(
    (t) =>
      !COMMON_TECH_WORDS.has(t) &&
      ((/[0-9]/.test(t) && t.length >= 4) ||
        (t.includes('-') && t.length >= 6) ||
        t.length >= 7)
  );
  // Single unique codename match like "tinyasr" merges HF model cards with news coverage
  const isUniqueCodename = sharedTokens.some(
    (t) => !COMMON_TECH_WORDS.has(t) && (/[a-z][A-Z]|[a-z]-[a-z]|\d/.test(t) || /^[a-z]+asr$|^[a-z]+llm$|^[a-z]+tts$/.test(t)) && t.length >= 6
  );
  if (isUniqueCodename) return true;
  if (hasDistinctProduct && shared >= 2) return true;
  if (shared >= 3 && jaccard(aTokens, bTokens) >= 0.42) return true;
  if (aTitle.toLowerCase() === bTitle.toLowerCase()) return true;
  return false;
}

function pickPrimary(a, b) {
  // Prefer richer RSS articles over bare HF/HN stubs, otherwise newer timestamp.
  const score = (item) => {
    let s = 0;
    if (item.sourceId === 'marktechpost') s += 4;
    if (item.sourceId === 'analytics-india-mag' || item.sourceId === 'the-verge-ai' || item.sourceId === 'openai-news') s += 3;
    if (item.sourceId === 'testingcatalog' || item.sourceId === 'mit-tech-review-ai' || item.sourceId === 'simon-willison') s += 2;
    if (item.image) s += 1;
    s += Math.min(3, (item.takeaways?.length || 0));
    s += Math.min(3, (item.specs?.length || 0));
    return s;
  };
  return score(b) > score(a) ? b : a;
}

export function clusterStories(items) {
  const clusters = [];

  for (const item of items) {
    const normUrl = normalizeUrl(item.url);
    const tokens = new Set(titleTokens(item.title));

    let match = null;
    for (const c of clusters) {
      if (c.urls.has(normUrl)) {
        match = c;
        break;
      }
      if (shouldMerge(c.tokens, tokens, c.primary.title, item.title)) {
        match = c;
        break;
      }
    }

    if (!match) {
      clusters.push({
        primary: { ...item, sources: [...(item.sources || [])], specs: [...(item.specs || [])], takeaways: [...(item.takeaways || [])] },
        urls: new Set([normUrl]),
        tokens,
      });
      continue;
    }

    match.urls.add(normUrl);
    for (const t of tokens) match.tokens.add(t);

    const winner = pickPrimary(match.primary, item);
    const loser = winner === match.primary ? item : match.primary;

    // Merge unique source links
    const sourceMap = new Map();
    for (const s of [...(winner.sources || []), ...(loser.sources || [])]) {
      const key = normalizeUrl(s.url);
      if (!sourceMap.has(key)) sourceMap.set(key, s);
    }

    // Merge unique specs (prefer HF model card license when present)
    const specMap = new Map();
    for (const sp of [...(winner.specs || []), ...(loser.specs || [])]) {
      const key = sp.label.toLowerCase();
      if (!specMap.has(key)) {
        specMap.set(key, sp);
      } else if (key === 'license' && /apache|mit/i.test(sp.value) && /gpl/i.test(specMap.get(key).value)) {
        specMap.set(key, sp);
      } else if (key === 'runtime' && sp.value.length > specMap.get(key).value.length) {
        specMap.set(key, sp);
      }
    }

    // Merge takeaways (keep winner first, add non-duplicate informative ones)
    const takeawaySet = new Set((winner.takeaways || []).map((t) => t.toLowerCase()));
    const mergedTakeaways = [...(winner.takeaways || [])];
    for (const t of loser.takeaways || []) {
      if (mergedTakeaways.length >= 6) break;
      if (!takeawaySet.has(t.toLowerCase())) {
        mergedTakeaways.push(t);
        takeawaySet.add(t.toLowerCase());
      }
    }

    // Keep best metrics (likes/upvotes/points)
    const metrics = winner.metrics && loser.metrics
      ? {
          likes: Math.max(winner.metrics.likes || 0, loser.metrics.likes || 0) || undefined,
          downloads: Math.max(winner.metrics.downloads || 0, loser.metrics.downloads || 0) || undefined,
          upvotes: Math.max(winner.metrics.upvotes || 0, loser.metrics.upvotes || 0) || undefined,
          points: Math.max(winner.metrics.points || 0, loser.metrics.points || 0) || undefined,
          comments: Math.max(winner.metrics.comments || 0, loser.metrics.comments || 0) || undefined,
          discussUrl: winner.metrics.discussUrl || loser.metrics.discussUrl,
          type: winner.metrics.type || loser.metrics.type,
        }
      : winner.metrics || loser.metrics;

    // Keep the most recent timestamp
    const newest = new Date(item.publishedAt) > new Date(match.primary.publishedAt)
      ? item.publishedAt
      : match.primary.publishedAt;

    match.primary = {
      ...winner,
      publishedAt: newest,
      image: winner.image || loser.image || null,
      summary: (winner.summary || '').length >= (loser.summary || '').length ? winner.summary : loser.summary,
      specs: [...specMap.values()].slice(0, 6),
      takeaways: mergedTakeaways,
      sources: [...sourceMap.values()].slice(0, 6),
      metrics,
    };
  }

  return clusters
    .map((c) => c.primary)
    .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
}
