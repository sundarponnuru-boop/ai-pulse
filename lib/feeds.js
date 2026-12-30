// Zero-dependency RSS/Atom/JSON feed fetchers.
import crypto from 'node:crypto';
import {
  decodeEntities,
  stripHtml,
  extractFirstImage,
  extractKeyTakeaways,
  buildSummary,
  extractSpecs,
  detectCategory,
  estimateReadMinutes,
} from './extract.js';

const USER_AGENT = 'AI-Pulse/1.0 (+https://localhost; self-hosted AI news aggregator)';

async function fetchWithTimeout(url, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/rss+xml, application/atom+xml, application/xml, application/json, text/xml, */*',
      },
      redirect: 'follow',
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function makeId(sourceId, url, title) {
  return crypto
    .createHash('sha1')
    .update(`${sourceId}:${url || title}`)
    .digest('hex')
    .slice(0, 12);
}

function getTagContent(block, tagName) {
  const escaped = tagName.replace(/:/g, '\\:');
  const regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
  const m = block.match(regex);
  return m ? decodeEntities(m[1]).trim() : '';
}

function getAttr(block, tagName, attrName) {
  const escaped = tagName.replace(/:/g, '\\:');
  const regex = new RegExp(`<${escaped}\\b[^>]*\\b${attrName}=["']([^"']+)["'][^>]*>`, 'i');
  const m = block.match(regex);
  return m ? decodeEntities(m[1]).trim() : '';
}

function safeDate(raw) {
  if (!raw) return new Date().toISOString();
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function safeHttpUrl(url) {
  if (!url) return '';
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function normalizeArticle({
  source,
  title,
  url,
  publishedAt,
  rawHtml,
  rawText,
  image,
  author,
  tags = [],
  cardData = null,
  metrics = null,
}) {
  const cleanTitle = stripHtml(title).replace(/\s+/g, ' ').trim();
  const cleanUrl = safeHttpUrl(url);
  if (!cleanTitle || !cleanUrl) return null;

  const plainText = rawText ? stripHtml(rawText) : stripHtml(rawHtml);
  const summary = buildSummary(plainText, 240);
  const takeaways = extractKeyTakeaways(rawHtml || '', plainText);
  const specs = extractSpecs({ title: cleanTitle, text: plainText, tags, cardData });
  const category = detectCategory(cleanTitle, plainText, source.defaultCategory || 'Industry');

  return {
    id: makeId(source.id, cleanUrl, cleanTitle),
    title: cleanTitle,
    url: cleanUrl,
    sourceId: source.id,
    sourceName: source.name,
    publishedAt: safeDate(publishedAt),
    author: stripHtml(author || '').replace(/\s+/g, ' ').trim() || source.name,
    summary,
    takeaways,
    specs,
    category,
    image: safeHttpUrl(image) || null,
    readMinutes: estimateReadMinutes(plainText || rawHtml),
    metrics,
    tags: tags.slice(0, 6),
    sources: [{ name: source.name, url: cleanUrl, sourceId: source.id }],
    isFeaturedHint: /\b(TinyASR|34\s*MB|open-source|releases?|Qwen-Image|Gemini|Claude|DeepSeek|GPT-)/i.test(cleanTitle),
  };
}

function parseRss(xml, source, limit) {
  const items = [];
  const matches = xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi);
  for (const m of matches) {
    if (items.length >= limit) break;
    const block = m[1];
    const title = getTagContent(block, 'title');
    const link = getTagContent(block, 'link') || getTagContent(block, 'guid');
    const pubDate = getTagContent(block, 'pubDate') || getTagContent(block, 'dc:date');
    const creator = getTagContent(block, 'dc:creator') || getTagContent(block, 'author');
    const contentEncoded = getTagContent(block, 'content:encoded');
    const description = getTagContent(block, 'description');
    const rawHtml = contentEncoded || description;
    const mediaUrl =
      getAttr(block, 'media:content', 'url') ||
      getAttr(block, 'media:thumbnail', 'url') ||
      getAttr(block, 'enclosure', 'url') ||
      extractFirstImage(rawHtml);

    const catMatches = [...block.matchAll(/<category(?:\s[^>]*)?>([\s\S]*?)<\/category>/gi)]
      .map((c) => stripHtml(decodeEntities(c[1])).trim())
      .filter(Boolean);

    const item = normalizeArticle({
      source,
      title,
      url: link,
      publishedAt: pubDate,
      rawHtml,
      rawText: description || contentEncoded,
      image: mediaUrl,
      author: creator,
      tags: catMatches,
    });
    if (item) items.push(item);
  }
  return items;
}

function parseAtom(xml, source, limit) {
  const items = [];
  const matches = xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi);
  for (const m of matches) {
    if (items.length >= limit) break;
    const block = m[1];
    const title = getTagContent(block, 'title');
    const link =
      getAttr(block, 'link', 'href') ||
      getTagContent(block, 'id');
    const pubDate = getTagContent(block, 'published') || getTagContent(block, 'updated');
    const authorBlock = getTagContent(block, 'author');
    const author = getTagContent(authorBlock, 'name') || authorBlock;
    const content = getTagContent(block, 'content');
    const summary = getTagContent(block, 'summary');
    const rawHtml = content || summary;
    const image =
      getAttr(block, 'media:content', 'url') ||
      getAttr(block, 'media:thumbnail', 'url') ||
      extractFirstImage(rawHtml);

    const item = normalizeArticle({
      source,
      title,
      url: link,
      publishedAt: pubDate,
      rawHtml,
      rawText: summary || content,
      image,
      author,
    });
    if (item) items.push(item);
  }
  return items;
}

async function fetchHfModels(source, limit) {
  const text = await fetchWithTimeout(source.url);
  const data = JSON.parse(text);
  const list = (data.recentlyTrending || []).slice(0, limit);

  // Enrich top 6 trending models with full model card metadata (license, language count, tags).
  const enriched = await Promise.all(
    list.map(async (entry, idx) => {
      const repo = entry.repoData || {};
      const modelId = repo.id;
      if (!modelId) return null;

      let detail = null;
      if (idx < 6) {
        try {
          const detailText = await fetchWithTimeout(`https://huggingface.co/api/models/${modelId}`, 5000);
          detail = JSON.parse(detailText);
        } catch {
          // Keep trending summary even if detail call times out
        }
      }

      const cardData = detail?.cardData || {};
      const tags = Array.isArray(detail?.tags) ? detail.tags : [];
      const langCount = Array.isArray(cardData.language) ? cardData.language.length : 0;
      const task = (repo.pipeline_tag || cardData.pipeline_tag || '').replace(/-/g, ' ');
      const orgName = repo.authorData?.fullname || repo.author || modelId.split('/')[0];
      const likes = Number(repo.likes || 0);
      const downloads = Number(repo.downloads || 0);

      const headlineSentence = `${orgName} published trending model ${modelId} on Hugging Face${task ? ` for ${task}` : ''}.`;
      const detailsParts = [];
      if (langCount > 1) detailsParts.push(`Supports ${langCount} languages`);
      if (cardData.license) {
        const cleanLic = String(cardData.license).replace(/apache[- ]2\.0/i, 'Apache 2.0').replace(/mit/i, 'MIT').replace(/gpl[- ]3\.0/i, 'GPL-3.0');
        detailsParts.push(`${cleanLic} license`);
      }
      if (tags.includes('int4') || tags.includes('quantized')) detailsParts.push('quantized / compact weights');
      if (tags.includes('on-device')) detailsParts.push('built for on-device inference');

      const bullets = [
        headlineSentence,
        detailsParts.length ? `${detailsParts.join(', ')}.` : '',
        `Currently trending with ${likes.toLocaleString()} likes${downloads ? ` and ${downloads.toLocaleString()} downloads` : ''} on Hugging Face.`,
      ].filter(Boolean);

      const summaryText = bullets.join(' ');
      const titleParts = [modelId];
      if (task) titleParts.push(`— ${task.charAt(0).toUpperCase() + task.slice(1)}`);

      return normalizeArticle({
        source,
        title: titleParts.join(' '),
        url: `https://huggingface.co/${modelId}`,
        publishedAt: repo.lastModified || new Date().toISOString(),
        rawText: summaryText,
        rawHtml: `<ul>${bullets.map((p) => `<li>${p}</li>`).join('')}</ul>`,
        author: orgName,
        tags,
        cardData,
        metrics: { likes, downloads, type: 'hf' },
      });
    })
  );

  return enriched.filter(Boolean);
}

async function fetchHfPapers(source, limit) {
  const text = await fetchWithTimeout(source.url);
  const list = (JSON.parse(text) || []).slice(0, limit);

  return list
    .map((entry) => {
      const p = entry.paper || {};
      const title = entry.title || p.title;
      const paperId = p.id;
      const url = paperId ? `https://huggingface.co/papers/${paperId}` : '';
      const summary = entry.summary || p.summary || '';
      const authors = (p.authors || []).map((a) => a.name).filter(Boolean).slice(0, 3);
      const authorLabel = authors.length ? authors.join(', ') + (p.authors.length > 3 ? ' et al.' : '') : 'Research team';
      const upvotes = Number(p.upvotes || 0);
      const numComments = Number(entry.numComments || 0);

      return normalizeArticle({
        source,
        title,
        url,
        publishedAt: entry.publishedAt || p.publishedAt,
        rawText: summary,
        rawHtml: '',
        image: entry.thumbnail || null,
        author: authorLabel,
        tags: ['paper', 'arxiv'],
        metrics: { upvotes, comments: numComments, type: 'paper' },
      });
    })
    .filter(Boolean);
}

async function fetchHnAi(source, limit) {
  const text = await fetchWithTimeout(source.url);
  const data = JSON.parse(text);
  const hits = (data.hits || []).slice(0, limit);

  return hits
    .map((hit) => {
      const targetUrl = hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`;
      const points = Number(hit.points || 0);
      const comments = Number(hit.num_comments || 0);
      const hnDiscussUrl = `https://news.ycombinator.com/item?id=${hit.objectID}`;
      const rawText = `Trending Hacker News discussion with ${points} points and ${comments} comments, posted by ${hit.author || 'the community'}.`;

      const item = normalizeArticle({
        source,
        title: hit.title,
        url: targetUrl,
        publishedAt: hit.created_at,
        rawText,
        rawHtml: '',
        author: hit.author || 'Hacker News',
        tags: ['discussion', 'hacker-news'],
        metrics: { points, comments, discussUrl: hnDiscussUrl, type: 'hn' },
      });
      if (item && hnDiscussUrl !== targetUrl) {
        item.sources.push({ name: 'HN Discussion', url: hnDiscussUrl, sourceId: 'hn-discuss' });
      }
      return item;
    })
    .filter(Boolean);
}

export async function fetchSource(source, maxItems = 18) {
  const startedAt = Date.now();
  try {
    let items = [];
    if (source.type === 'hf-models') {
      items = await fetchHfModels(source, maxItems);
    } else if (source.type === 'hf-papers') {
      items = await fetchHfPapers(source, maxItems);
    } else if (source.type === 'hn-ai') {
      items = await fetchHnAi(source, maxItems);
    } else if (source.type === 'atom') {
      const xml = await fetchWithTimeout(source.url);
      items = parseAtom(xml, source, maxItems);
    } else {
      const xml = await fetchWithTimeout(source.url);
      // Auto-detect Atom feeds even if user added them with type: "rss"
      if (/<feed\b[^>]*>/i.test(xml.slice(0, 600)) && !/<channel\b/i.test(xml.slice(0, 1200))) {
        items = parseAtom(xml, source, maxItems);
      } else {
        items = parseRss(xml, source, maxItems);
      }
    }

    return {
      sourceId: source.id,
      ok: true,
      items,
      count: items.length,
      latencyMs: Date.now() - startedAt,
      fetchedAt: new Date().toISOString(),
      error: null,
    };
  } catch (err) {
    return {
      sourceId: source.id,
      ok: false,
      items: [],
      count: 0,
      latencyMs: Date.now() - startedAt,
      fetchedAt: new Date().toISOString(),
      error: err?.name === 'AbortError' ? 'Timed out' : err?.message || 'Fetch failed',
    };
  }
}
