// Zero-dependency HTML cleaner, key-takeaway extractor, spec parser, and auto-categorizer.

const HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
};

export function decodeEntities(str = '') {
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-zA-Z]+);/g, (match, name) => HTML_ENTITIES[name.toLowerCase()] ?? match);
}

export function stripHtml(html = '') {
  return decodeEntities(
    String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
}

export function extractFirstImage(html = '') {
  const match = String(html).match(/<img[^>]+src=["']([^"']+)["']/i);
  if (!match) return null;
  const url = decodeEntities(match[1]).trim();
  if (!/^https?:\/\//i.test(url)) return null;
  // Filter out tiny tracking pixels / avatars / icons
  if (/1x1|pixel|spacer|favicon|emoji|gravatar|badge/i.test(url)) return null;
  return url;
}

export function extractKeyTakeaways(html = '', plainText = '') {
  const bullets = [];
  const liMatches = String(html).matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi);
  for (const m of liMatches) {
    const line = stripHtml(m[1]).replace(/\s+/g, ' ').trim();
    if (
      line.length >= 28 &&
      line.length <= 240 &&
      !/^(home|about|contact|privacy|subscribe|follow us|read more|share|table of contents)/i.test(line)
    ) {
      bullets.push(line);
      if (bullets.length >= 5) break;
    }
  }
  if (bullets.length >= 2) return bullets;

  // Fallback: extract up to 4 informative sentences containing concrete numbers, specs, or actions.
  const clean = plainText.replace(/\s+/g, ' ').trim();
  const sentences = clean
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 38 && s.length <= 240 && !/^The post .* appeared first on/i.test(s));

  const scored = sentences
    .slice(0, 14)
    .map((sentence, idx) => {
      let score = 0;
      if (/\b\d+(\.\d+)?\s*(MB|MiB|GB|GiB|KB|B|M|K|ms|s|%|languages?|fps|x|tokens?)\b/i.test(sentence)) score += 3;
      if (/\b(Apache|MIT|GPL|BSD|open-source|on-device|offline|CPU|GPU|WASM|quantiz|int4|int8|fp8|WER|benchmark|release|launch)/i.test(sentence)) score += 2;
      if (idx < 3) score += 1;
      return { sentence, score, idx };
    })
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, 4)
    .sort((a, b) => a.idx - b.idx)
    .map((s) => s.sentence);

  return scored;
}

export function buildSummary(text = '', maxLen = 230) {
  const cleaned = stripHtml(text)
    .replace(/The post .* appeared first on .*\./gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxLen) return cleaned;
  const cut = cleaned.slice(0, maxLen);
  const lastSentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (lastSentence > maxLen * 0.55) return cut.slice(0, lastSentence + 1).trim();
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > 40 ? cut.slice(0, lastSpace) : cut).trim() + '…';
}

export function extractSpecs({ title = '', text = '', tags = [], cardData = null }) {
  const combined = `${title}\n${text}`;
  const specs = [];
  const seenLabels = new Set();

  const addSpec = (label, value) => {
    const key = label.toLowerCase();
    if (!value || seenLabels.has(key)) return;
    seenLabels.add(key);
    specs.push({ label, value: String(value).trim() });
  };

  // Size / Footprint (e.g., "30 to 38 MiB", "34 MB", "72.9M", "27B")
  const rangeSize = combined.match(/\b(\d+(?:\.\d+)?\s*(?:to|–|-)\s*\d+(?:\.\d+)?\s*(?:MB|MiB|GB|GiB|KB))\b/i);
  const singleSize = combined.match(/\b(\d+(?:\.\d+)?\s*(?:MB|MiB|GB|GiB|KB))\b/i);
  const paramSize = combined.match(/\b(\d+(?:\.\d+)?\s*[BM])\s+(?:parameter|param|reasoning|language|model|LLM|VLM|MoE|active)\b/i)
    || title.match(/\b(\d+(?:\.\d+)?[BM])\b/);

  if (rangeSize) addSpec('Size', rangeSize[1].replace(/\s+/g, ' '));
  else if (singleSize) addSpec('Size', singleSize[1].replace(/\s+/g, ' '));
  else if (paramSize) addSpec('Scale', paramSize[1].replace(/\s+/g, ''));

  // License (prefer current/new license on relicensing phrases like "from GPL-3.0 to Apache 2.0")
  if (cardData?.license) {
    const cleanLic = String(cardData.license).replace(/apache[- ]2\.0/i, 'Apache 2.0').replace(/mit/i, 'MIT').replace(/gpl[- ]3\.0/i, 'GPL-3.0');
    addSpec('License', cleanLic);
  } else {
    const transitionMatch = combined.match(/\b(?:moved?|switched?|relicensed?|changed?)\b[^.\n]{0,60}\bto\s+(Apache[- ]2\.0|MIT|GPL[- ]3\.0|BSD[- ]3|CC-BY(?:-NC)?[- ]4\.0)\b/i);
    const licMatch = transitionMatch || combined.match(/\b(Apache[- ]2\.0|MIT\s+license|GPL[- ]3\.0|CC-BY(?:-NC)?[- ]4\.0|BSD[- ]3|open[- ]weights?|open[- ]source)\b/i);
    if (licMatch) {
      const val = licMatch[1].replace(/\s+license/i, '').replace(/apache[- ]2\.0/i, 'Apache 2.0').replace(/gpl[- ]3\.0/i, 'GPL-3.0');
      addSpec('License', val.charAt(0).toUpperCase() + val.slice(1));
    }
  }

  // Languages
  if (Array.isArray(cardData?.language) && cardData.language.length >= 2) {
    addSpec('Languages', `${cardData.language.length} languages`);
  } else {
    const langMatch = combined.match(/\b(\d{2,3})\+?\s+languages?\b/i);
    if (langMatch) addSpec('Languages', `${langMatch[1]} languages`);
  }

  // Quantization / Runtime
  const runtimeParts = [];
  if (/\b(on-device|offline)\b/i.test(combined)) runtimeParts.push('On-device');
  if (/\bCPU\b/.test(combined) && /\b(no GPU|CPU alone|CPU-only|on a CPU)\b/i.test(combined)) runtimeParts.push('CPU-only');
  else if (/\bbrowser|wasm|webassembly|webgpu\b/i.test(combined)) runtimeParts.push('Browser / WASM');
  if (/\bint4\b/i.test(combined) || tags.includes('int4')) runtimeParts.push('INT4');
  else if (/\bint8\b/i.test(combined) || tags.includes('int8')) runtimeParts.push('INT8');
  else if (/\bfp8\b/i.test(combined)) runtimeParts.push('FP8');
  else if (/\bgguf\b/i.test(combined)) runtimeParts.push('GGUF');

  if (runtimeParts.length > 0) {
    addSpec('Runtime', runtimeParts.slice(0, 2).join(' · '));
  }

  // Task / Modality
  if (cardData?.pipeline_tag) {
    addSpec('Task', cardData.pipeline_tag.replace(/-/g, ' '));
  } else if (/\bspeech[- ]to[- ]text|speech recognition|\bASR\b/i.test(combined)) {
    addSpec('Task', 'Speech recognition');
  } else if (/\btext[- ]to[- ]image|image editing|image generation/i.test(combined)) {
    addSpec('Task', 'Image generation');
  } else if (/\bvideo generation|text[- ]to[- ]video/i.test(combined)) {
    addSpec('Task', 'Video generation');
  } else if (/\brobot[- ]control|robotics|VLA\b/i.test(combined)) {
    addSpec('Task', 'Robotics');
  } else if (/\bvoice AI|full[- ]duplex|TTS\b/i.test(combined)) {
    addSpec('Task', 'Voice AI');
  }

  // Key benchmark / metric snippet
  const metricMatch =
    combined.match(/\b((?:Hindi|English|[A-Z][a-z]+)?\s*WER(?:\s+is|\s+of)?\s+\d+(?:\.\d+)?%)/i) ||
    combined.match(/\b(\d+(?:\.\d+)?%\s*(?:accuracy|WER|faster|smaller|reduction))/i) ||
    combined.match(/\b(scores?\s+[\d,]+(?:\.\d+)?\s+on\s+[A-Za-z0-9' -]{3,36})/i);
  if (metricMatch) {
    const val = metricMatch[1].trim().replace(/\s+(?:edit|board|single|image)$/i, (m) => m);
    addSpec('Metric', val.length > 38 ? val.slice(0, val.lastIndexOf(' ', 38)) : val);
  }

  return specs.slice(0, 5);
}

export function detectCategory(title = '', text = '', defaultCategory = 'Industry') {
  const s = `${title} ${text.slice(0, 320)}`;
  if (/\b(releases?|released|open-sources?|open-sourced|drops?|launches?|model|TinyASR|Qwen|Gemini|Claude|Llama|GPT|DeepSeek|Mistral|Whisper|weights|checkpoint|quantiz)\b/i.test(title)) {
    if (/\b(paper|arxiv|benchmark|diagnosing|studying|framework|survey)\b/i.test(title)) return 'Research';
    return 'Models';
  }
  if (/\b(paper|arxiv|study|research|benchmark|safeguards?|cryptanalysis|training method)\b/i.test(title)) return 'Research';
  if (/\b(agent|agents|agentic|MCP|harness|workflow|copilot|autonomous|tool use)\b/i.test(s)) return 'Agents';
  if (/\b(SDK|API|plugin|library|Rust|Python|WASM|CUDA|inference|runtime|debug|open-source|code|forking)\b/i.test(title)) return 'Engineering';
  if (/\b(funding|policy|copyright|regulation|acquisition|valuation|revenue|State of AI|report|lawsuit)\b/i.test(s)) return 'Industry';
  return defaultCategory;
}

export function estimateReadMinutes(text = '') {
  const words = stripHtml(text).split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.min(18, Math.round(words / 220) || 1));
}
