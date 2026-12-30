// AI Pulse — Works seamlessly in BOTH Live Node Server mode (local/VPS) AND Static GitHub Pages mode.

const CATEGORIES = ['All', 'Models', 'Research', 'Agents', 'Engineering', 'Industry', 'Saved'];

const state = {
  mode: window.location.hostname.endsWith('github.io') || window.location.protocol === 'file:' ? 'static' : 'server',
  allItems: [],
  items: [],
  filteredItems: [],
  categoryCounts: { All: 0 },
  activeCategory: 'All',
  search: '',
  sort: 'latest',
  lastUpdated: null,
  nextUpdateAt: null,
  refreshMinutes: 15,
  isRefreshing: false,
  savedIds: new Set(loadSaved()),
  activeStoryId: null,
  pendingNewCount: 0,
  sources: [],
};

const els = {
  editionDate: document.getElementById('edition-date'),
  statusDot: document.getElementById('status-dot'),
  syncLabel: document.getElementById('sync-label'),
  syncBtn: document.getElementById('sync-btn'),
  sourcesBtn: document.getElementById('sources-btn'),
  footerSourcesBtn: document.getElementById('footer-sources-btn'),
  themeBtn: document.getElementById('theme-btn'),
  statStories: document.getElementById('stat-stories'),
  statSources: document.getElementById('stat-sources'),
  statInterval: document.getElementById('stat-interval'),
  featuredSlot: document.getElementById('featured-slot'),
  categoryTabs: document.getElementById('category-tabs'),
  searchInput: document.getElementById('search-input'),
  sortSelect: document.getElementById('sort-select'),
  storiesGrid: document.getElementById('stories-grid'),
  updateToast: document.getElementById('update-toast'),
  detailBackdrop: document.getElementById('detail-backdrop'),
  detailDrawer: document.getElementById('detail-drawer'),
  detailCategory: document.getElementById('detail-category'),
  detailTime: document.getElementById('detail-time'),
  detailBody: document.getElementById('detail-body'),
  detailCloseBtn: document.getElementById('detail-close-btn'),
  detailSaveBtn: document.getElementById('detail-save-btn'),
  detailPrevBtn: document.getElementById('detail-prev-btn'),
  detailNextBtn: document.getElementById('detail-next-btn'),
  sourcesBackdrop: document.getElementById('sources-backdrop'),
  sourcesDrawer: document.getElementById('sources-drawer'),
  sourcesCloseBtn: document.getElementById('sources-close-btn'),
  intervalSelect: document.getElementById('interval-select'),
  addSourceForm: document.getElementById('add-source-form'),
  addSourceFeedback: document.getElementById('add-source-feedback'),
  sourcesList: document.getElementById('sources-list'),
};

function loadSaved() {
  try {
    return JSON.parse(localStorage.getItem('ai-pulse-saved') || '[]');
  } catch {
    return [];
  }
}

function persistSaved() {
  try {
    localStorage.setItem('ai-pulse-saved', JSON.stringify([...state.savedIds]));
  } catch {
    // Ignore storage quota errors
  }
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hostFromUrl(url = '') {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function relativeTime(iso) {
  if (!iso) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 14) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatCountdown(targetIso) {
  if (!targetIso) return '';
  const ms = Math.max(0, new Date(targetIso).getTime() - Date.now());
  const totalSec = Math.floor(ms / 1000);
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function formatMetricBadge(metrics) {
  if (!metrics) return '';
  if (metrics.likes) return `★ ${Number(metrics.likes).toLocaleString()}`;
  if (metrics.points) return `▲ ${metrics.points}`;
  if (metrics.upvotes) return `▲ ${metrics.upvotes} paper`;
  return '';
}

function initTheme() {
  const saved = localStorage.getItem('ai-pulse-theme');
  if (saved === 'dark' || (!saved && window.matchMedia?.('(prefers-color-scheme: dark)').matches)) {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
  const syncAria = () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    els.themeBtn.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
  };
  syncAria();
  els.themeBtn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('ai-pulse-theme', next);
    syncAria();
  });
}

function updateEditionDate() {
  els.editionDate.textContent = new Date().toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function updateSyncDisplay() {
  els.statusDot.classList.toggle('syncing', state.isRefreshing);
  els.syncBtn.classList.toggle('is-syncing', state.isRefreshing);
  els.syncBtn.disabled = state.isRefreshing;

  if (state.isRefreshing) {
    els.syncLabel.textContent = 'Syncing feeds…';
    return;
  }
  if (!state.lastUpdated) {
    els.syncLabel.textContent = 'Waiting for first sync…';
    return;
  }
  if (state.mode === 'static') {
    els.syncLabel.textContent = `Updated ${relativeTime(state.lastUpdated)} · auto via Actions`;
    return;
  }
  const countdown = formatCountdown(state.nextUpdateAt);
  els.syncLabel.textContent = countdown
    ? `Updated ${relativeTime(state.lastUpdated)} · next ${countdown}`
    : `Updated ${relativeTime(state.lastUpdated)}`;
}

function applyClientFilters() {
  let items = [...state.allItems];
  if (state.activeCategory === 'Saved') {
    items = items.filter((i) => state.savedIds.has(i.id));
  } else if (state.activeCategory && state.activeCategory !== 'All') {
    items = items.filter((i) => i.category.toLowerCase() === state.activeCategory.toLowerCase());
  }

  const q = state.search.trim().toLowerCase();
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

  if (state.sort === 'covered') {
    items.sort((a, b) => (b.sources?.length || 1) - (a.sources?.length || 1) || new Date(b.publishedAt) - new Date(a.publishedAt));
  } else if (state.sort === 'trending') {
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

  state.items = items;
  state.filteredItems = items;
  renderTabs();
  renderFeed();
}

async function fetchNews() {
  if (state.mode === 'static') {
    const res = await fetch(`./data/news.json?t=${Date.now()}`, { cache: 'no-store' });
    const data = await res.json();
    state.allItems = data.items || [];
    state.lastUpdated = data.lastUpdated;
    state.nextUpdateAt = data.nextUpdateAt;
    state.refreshMinutes = data.refreshMinutes || 30;
    state.isRefreshing = false;
    state.categoryCounts = data.categoryCounts || { All: state.allItems.length };
    els.statStories.textContent = data.total ?? state.allItems.length;
    els.statInterval.textContent = '30m';
    applyClientFilters();
    updateSyncDisplay();
    return;
  }

  try {
    const params = new URLSearchParams({ sort: state.sort });
    if (state.activeCategory !== 'All' && state.activeCategory !== 'Saved') {
      params.set('category', state.activeCategory);
    }
    if (state.search.trim()) {
      params.set('q', state.search.trim());
    }
    const res = await fetch(`/api/news?${params.toString()}`);
    if (!res.ok) throw new Error('API unavailable');
    const data = await res.json();

    state.lastUpdated = data.lastUpdated;
    state.nextUpdateAt = data.nextUpdateAt;
    state.refreshMinutes = data.refreshMinutes || 15;
    state.isRefreshing = Boolean(data.isRefreshing);
    state.categoryCounts = data.categoryCounts || { All: 0 };

    let items = data.items || [];
    if (state.activeCategory === 'Saved') {
      items = items.filter((i) => state.savedIds.has(i.id));
    }
    state.allItems = items;
    state.items = items;
    state.filteredItems = items;

    els.statStories.textContent = data.total ?? items.length;
    els.statInterval.textContent = `${state.refreshMinutes}m`;
    els.intervalSelect.value = String(state.refreshMinutes);

    renderTabs();
    renderFeed();
    updateSyncDisplay();
  } catch {
    // Graceful automatic fallback to static GitHub Pages snapshot
    state.mode = 'static';
    configureStaticSourcesUi();
    await fetchNews();
  }
}

async function fetchSources() {
  if (state.mode === 'static') {
    const res = await fetch(`./data/sources.json?t=${Date.now()}`, { cache: 'no-store' });
    const data = await res.json();
    state.sources = data.sources || [];
    els.statSources.textContent = state.sources.filter((s) => s.enabled !== false).length;
    renderSourcesList();
    return;
  }

  try {
    const res = await fetch('/api/sources');
    if (!res.ok) throw new Error('API unavailable');
    const data = await res.json();
    state.sources = data.sources || [];
    const enabledCount = state.sources.filter((s) => s.enabled !== false).length;
    els.statSources.textContent = enabledCount;
    els.intervalSelect.value = String(data.refreshMinutes || 15);
    renderSourcesList();
  } catch {
    state.mode = 'static';
    configureStaticSourcesUi();
    await fetchSources();
  }
}

function configureStaticSourcesUi() {
  els.intervalSelect.disabled = true;
  els.addSourceForm.innerHTML = `
    <h3 class="section-eyebrow">GitHub Pages Static Mode</h3>
    <p class="settings-hint" style="margin:0; line-height:1.5;">
      This hosted copy auto-updates every <strong>30 minutes</strong> via GitHub Actions even when your laptop is off.
      To add, pause, or remove feeds permanently, edit <code>sources.json</code> in your GitHub repository —
      or run <code>npm start</code> locally to edit feeds directly in this panel.
    </p>
  `;
}

function renderTabs() {
  els.categoryTabs.innerHTML = CATEGORIES.map((cat) => {
    const count = cat === 'Saved' ? state.savedIds.size : (state.categoryCounts[cat] || 0);
    const active = cat === state.activeCategory;
    return `
      <button type="button" role="tab" aria-selected="${active}" class="tab-btn${active ? ' active' : ''}" data-category="${escapeHtml(cat)}">
        <span>${escapeHtml(cat)}</span>
        <span class="tab-count">${count}</span>
      </button>
    `;
  }).join('');

  els.categoryTabs.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeCategory = btn.dataset.category;
      if (state.mode === 'static') applyClientFilters();
      else fetchNews();
    });
  });
}

function pickFeaturedStory(items) {
  if (state.activeCategory !== 'All' || state.search.trim() || state.sort !== 'latest' || items.length < 3) {
    return null;
  }
  const now = Date.now();
  const candidates = items.slice(0, 28);
  let best = candidates[0];
  let bestScore = -1;

  for (const item of candidates) {
    const ageHours = (now - new Date(item.publishedAt).getTime()) / 3_600_000;
    let score = 0;
    score += ((item.sources?.length || 1) - 1) * 6;
    score += (item.specs?.length || 0) * 2.2;
    score += Math.min(4, item.takeaways?.length || 0) * 1.4;
    if (item.isFeaturedHint) score += 3;
    if (item.metrics?.likes) score += Math.min(6, item.metrics.likes / 600);
    if (ageHours <= 36) score += 3;
    else if (ageHours <= 72) score += 1;
    else score -= 3;
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best;
}

function renderFeatured(story) {
  if (!story) {
    els.featuredSlot.innerHTML = '';
    return;
  }
  const sourceCount = story.sources?.length || 1;
  const specsHtml = (story.specs || []).slice(0, 4).map((sp) => (
    `<span class="spec-chip"><span>${escapeHtml(sp.label)}:</span> ${escapeHtml(sp.value)}</span>`
  )).join('');

  const takeaways = (story.takeaways || []).slice(0, 4);
  const takeawaysHtml = takeaways.length
    ? takeaways.map((t) => `<li>${escapeHtml(t)}</li>`).join('')
    : `<li>${escapeHtml(story.summary)}</li>`;

  const sourceNames = [...new Set((story.sources || [{ name: story.sourceName }]).map((s) => s.name))].slice(0, 4);

  els.featuredSlot.innerHTML = `
    <article class="featured-card" data-story-id="${escapeHtml(story.id)}" tabindex="0" role="button" aria-label="Read details for ${escapeHtml(story.title)}">
      <div class="featured-main">
        <div>
          <div class="kicker-row">
            <span class="kicker-lead">Lead Story</span>
            <span class="meta-sep">·</span>
            <span class="story-cat">${escapeHtml(story.category)}</span>
            <span class="meta-sep">·</span>
            <span class="mono-meta">${escapeHtml(relativeTime(story.publishedAt))}</span>
          </div>
          <h2 class="featured-title" style="margin-top: 10px;">${escapeHtml(story.title)}</h2>
          <p class="featured-summary" style="margin-top: 12px;">${escapeHtml(story.summary)}</p>
        </div>

        ${specsHtml ? `<div class="spec-strip">${specsHtml}</div>` : ''}

        <div class="featured-footer">
          <div class="coverage-list">
            <span class="coverage-count">${sourceCount > 1 ? `${sourceCount} sources` : escapeHtml(story.sourceName)}</span>
            ${sourceCount > 1 ? `<span>· ${escapeHtml(sourceNames.join(', '))}</span>` : ''}
          </div>
          ${formatMetricBadge(story.metrics) ? `<span class="metric-inline">${escapeHtml(formatMetricBadge(story.metrics))}</span>` : ''}
        </div>
      </div>

      <aside class="featured-aside">
        <div>
          <h3 class="aside-label">Key Details</h3>
          <ul class="takeaway-list">${takeawaysHtml}</ul>
        </div>
        <span class="read-detail-cta">Open full brief &amp; links →</span>
      </aside>
    </article>
  `;

  const card = els.featuredSlot.querySelector('.featured-card');
  card.addEventListener('click', () => openDetail(story.id));
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openDetail(story.id);
    }
  });
}

function renderFeed() {
  const featured = pickFeaturedStory(state.filteredItems);
  renderFeatured(featured);

  const list = featured
    ? state.filteredItems.filter((i) => i.id !== featured.id)
    : state.filteredItems;

  if (!list.length && !featured) {
    els.storiesGrid.innerHTML = `<div class="empty-state">${
      state.activeCategory === 'Saved'
        ? 'No saved stories yet. Bookmark any story to keep it here.'
        : state.isRefreshing
          ? 'Syncing live AI feeds right now…'
          : 'No matching stories found. Try another filter or search term.'
    }</div>`;
    return;
  }

  els.storiesGrid.innerHTML = list.map((item) => {
    const isSaved = state.savedIds.has(item.id);
    const sourceCount = item.sources?.length || 1;
    const specsHtml = (item.specs || []).slice(0, 3).map((sp) => (
      `<span class="spec-chip">${escapeHtml(sp.value)}</span>`
    )).join('');
    const metric = formatMetricBadge(item.metrics);

    return `
      <article class="story-card" data-story-id="${escapeHtml(item.id)}" tabindex="0" role="button">
        <div>
          <div class="story-card-top">
            <div class="kicker-row">
              <span class="story-cat">${escapeHtml(item.category)}</span>
              <span class="meta-sep">·</span>
              <span class="mono-meta">${escapeHtml(relativeTime(item.publishedAt))}</span>
            </div>
            <button type="button" class="btn-icon card-save-btn${isSaved ? ' is-saved' : ''}" data-save-id="${escapeHtml(item.id)}" aria-label="${isSaved ? 'Remove bookmark' : 'Save story'}" title="${isSaved ? 'Saved' : 'Save story'}">
              <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
            </button>
          </div>
          <h3 class="story-title" style="margin-top: 8px;">${escapeHtml(item.title)}</h3>
          <p class="story-summary" style="margin-top: 8px;">${escapeHtml(item.summary)}</p>
        </div>

        <div style="display:flex; flex-direction:column; gap:10px;">
          ${specsHtml ? `<div class="story-specs">${specsHtml}</div>` : ''}
          <div class="story-footer">
            <div class="source-meta">
              <span>${escapeHtml(item.sourceName)}</span>
              ${sourceCount > 1 ? `<span class="multi-badge">+${sourceCount - 1} more</span>` : ''}
            </div>
            ${metric ? `<span class="metric-inline">${escapeHtml(metric)}</span>` : `<span class="mono-meta">${item.readMinutes || 1}m read</span>`}
          </div>
        </div>
      </article>
    `;
  }).join('');

  els.storiesGrid.querySelectorAll('.story-card').forEach((card) => {
    const id = card.dataset.storyId;
    card.addEventListener('click', () => openDetail(id));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openDetail(id);
      }
    });
  });

  els.storiesGrid.querySelectorAll('[data-save-id]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleSave(btn.dataset.saveId);
    });
  });
}

function toggleSave(id) {
  if (state.savedIds.has(id)) state.savedIds.delete(id);
  else state.savedIds.add(id);
  persistSaved();
  renderTabs();
  if (state.activeCategory === 'Saved') {
    state.filteredItems = state.filteredItems.filter((i) => state.savedIds.has(i.id));
  }
  renderFeed();
  if (state.activeStoryId === id) {
    els.detailSaveBtn.classList.toggle('is-saved', state.savedIds.has(id));
  }
}

function openDetail(id) {
  const story = state.filteredItems.find((i) => i.id === id);
  if (!story) return;

  state.activeStoryId = id;
  els.detailCategory.textContent = story.category;
  els.detailTime.textContent = new Date(story.publishedAt).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  els.detailSaveBtn.classList.toggle('is-saved', state.savedIds.has(id));

  const specsHtml = (story.specs || []).length
    ? `
      <section class="detail-block">
        <h3 class="section-eyebrow">Extracted Details &amp; Specs</h3>
        <div class="specs-table">
          ${story.specs.map((sp) => `
            <div class="spec-row">
              <div class="spec-key">${escapeHtml(sp.label)}</div>
              <div class="spec-val">${escapeHtml(sp.value)}</div>
            </div>
          `).join('')}
        </div>
      </section>
    `
    : '';

  const takeawaysHtml = (story.takeaways || []).length
    ? `
      <section class="detail-block">
        <h3 class="section-eyebrow">Key Takeaways</h3>
        <ul class="takeaway-list">
          ${story.takeaways.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}
        </ul>
      </section>
    `
    : '';

  const metricsRows = [];
  if (story.metrics?.likes) metricsRows.push({ label: 'Hugging Face Likes', value: Number(story.metrics.likes).toLocaleString() });
  if (story.metrics?.downloads) metricsRows.push({ label: 'Downloads', value: Number(story.metrics.downloads).toLocaleString() });
  if (story.metrics?.points) metricsRows.push({ label: 'HN Points', value: String(story.metrics.points) });
  if (story.metrics?.upvotes) metricsRows.push({ label: 'Paper Upvotes', value: String(story.metrics.upvotes) });
  if (story.metrics?.comments) metricsRows.push({ label: 'Comments', value: String(story.metrics.comments) });

  const metricsHtml = metricsRows.length
    ? `
      <section class="detail-block">
        <h3 class="section-eyebrow">Community Signals</h3>
        <div class="specs-table">
          ${metricsRows.map((m) => `
            <div class="spec-row">
              <div class="spec-key">${escapeHtml(m.label)}</div>
              <div class="spec-val">${escapeHtml(m.value)}</div>
            </div>
          `).join('')}
        </div>
      </section>
    `
    : '';

  const sources = story.sources?.length ? story.sources : [{ name: story.sourceName, url: story.url }];
  const sourcesHtml = `
    <section class="detail-block">
      <h3 class="section-eyebrow">Read Original Coverage (${sources.length})</h3>
      <div class="detail-sources-list">
        ${sources.map((s) => `
          <a class="detail-source-link" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">
            <span>${escapeHtml(s.name)}</span>
            <span class="detail-source-host">${escapeHtml(hostFromUrl(s.url))} ↗</span>
          </a>
        `).join('')}
      </div>
    </section>
  `;

  els.detailBody.innerHTML = `
    <div>
      <h2 class="detail-title" id="detail-title">${escapeHtml(story.title)}</h2>
      <div class="detail-byline" style="margin-top: 8px;">
        By ${escapeHtml(story.author || story.sourceName)} · ${escapeHtml(story.sourceName)} · ${story.readMinutes || 1} min read
      </div>
    </div>
    <p class="detail-summary">${escapeHtml(story.summary)}</p>
    ${specsHtml}
    ${takeawaysHtml}
    ${metricsHtml}
    ${sourcesHtml}
  `;

  els.detailBackdrop.hidden = false;
  els.detailDrawer.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeDetail() {
  state.activeStoryId = null;
  els.detailBackdrop.hidden = true;
  els.detailDrawer.hidden = true;
  if (els.sourcesDrawer.hidden) document.body.style.overflow = '';
}

function stepDetail(delta) {
  if (!state.activeStoryId) return;
  const idx = state.filteredItems.findIndex((i) => i.id === state.activeStoryId);
  if (idx === -1) return;
  const next = state.filteredItems[(idx + delta + state.filteredItems.length) % state.filteredItems.length];
  if (next) openDetail(next.id);
}

function openSources() {
  fetchSources();
  els.sourcesBackdrop.hidden = false;
  els.sourcesDrawer.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeSources() {
  els.sourcesBackdrop.hidden = true;
  els.sourcesDrawer.hidden = true;
  if (els.detailDrawer.hidden) document.body.style.overflow = '';
}

function renderSourcesList() {
  const readonly = state.mode === 'static';
  els.sourcesList.innerHTML = state.sources.map((src) => {
    const h = src.health;
    const statusClass = !src.enabled ? '' : h?.ok ? 'ok' : h ? 'err' : '';
    const statusText = !src.enabled
      ? 'Paused'
      : h?.ok
        ? `${h.count} items · ${h.latencyMs}ms · ${relativeTime(h.fetchedAt)}`
        : h?.error
          ? `Error: ${h.error}`
          : 'Pending first sync';

    return `
      <div class="source-item${src.enabled === false ? ' disabled' : ''}">
        <div class="source-info">
          <div class="source-name-row">
            <span class="health-dot ${statusClass}"></span>
            <span>${escapeHtml(src.name)}</span>
          </div>
          <div class="source-meta-line">${escapeHtml(statusText)}</div>
        </div>
        ${readonly ? '' : `
          <div class="source-actions">
            <button type="button" class="toggle-btn" data-toggle-id="${escapeHtml(src.id)}" data-enabled="${src.enabled !== false}">
              ${src.enabled !== false ? 'Pause' : 'Enable'}
            </button>
            <button type="button" class="delete-btn" data-delete-id="${escapeHtml(src.id)}" title="Remove source">✕</button>
          </div>
        `}
      </div>
    `;
  }).join('');

  if (readonly) return;

  els.sourcesList.querySelectorAll('[data-toggle-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.toggleId;
      const enabled = btn.dataset.enabled !== 'true';
      await fetch(`/api/sources/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      await fetchSources();
    });
  });

  els.sourcesList.querySelectorAll('[data-delete-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deleteId;
      await fetch(`/api/sources/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await fetchSources();
    });
  });
}

async function triggerManualSync() {
  state.isRefreshing = true;
  updateSyncDisplay();
  try {
    if (state.mode === 'server') {
      await fetch('/api/refresh', { method: 'POST' });
    }
    await Promise.all([fetchNews(), fetchSources()]);
  } finally {
    state.isRefreshing = false;
    updateSyncDisplay();
  }
}

function connectEvents() {
  if (state.mode === 'static') return;
  const es = new EventSource('/api/events');
  es.addEventListener('sync-start', () => {
    state.isRefreshing = true;
    updateSyncDisplay();
  });
  es.addEventListener('updated', async (e) => {
    state.isRefreshing = false;
    try {
      const payload = JSON.parse(e.data || '{}');
      state.lastUpdated = payload.lastUpdated;
      state.nextUpdateAt = payload.nextUpdateAt;
      await fetchSources();
      if (state.items.length === 0 || payload.trigger === 'manual' || payload.trigger === 'startup') {
        await fetchNews();
      } else if (payload.newCount > 0) {
        state.pendingNewCount += payload.newCount;
        els.updateToast.textContent = `${state.pendingNewCount} new AI ${state.pendingNewCount === 1 ? 'story' : 'stories'} available — Click to refresh`;
        els.updateToast.hidden = false;
      }
    } catch {
      await fetchNews();
    }
    updateSyncDisplay();
  });
  es.addEventListener('settings-updated', (e) => {
    const payload = JSON.parse(e.data || '{}');
    state.refreshMinutes = payload.refreshMinutes || state.refreshMinutes;
    state.nextUpdateAt = payload.nextUpdateAt || state.nextUpdateAt;
    els.statInterval.textContent = `${state.refreshMinutes}m`;
    updateSyncDisplay();
  });
  es.onerror = () => {
    els.syncLabel.textContent = 'Reconnecting…';
  };
}

function bindEvents() {
  els.syncBtn.addEventListener('click', triggerManualSync);
  els.sourcesBtn.addEventListener('click', openSources);
  els.footerSourcesBtn.addEventListener('click', openSources);
  els.sourcesCloseBtn.addEventListener('click', closeSources);
  els.sourcesBackdrop.addEventListener('click', closeSources);
  els.detailCloseBtn.addEventListener('click', closeDetail);
  els.detailBackdrop.addEventListener('click', closeDetail);
  els.detailSaveBtn.addEventListener('click', () => {
    if (state.activeStoryId) toggleSave(state.activeStoryId);
  });
  els.detailPrevBtn.addEventListener('click', () => stepDetail(-1));
  els.detailNextBtn.addEventListener('click', () => stepDetail(1));

  els.updateToast.addEventListener('click', () => {
    state.pendingNewCount = 0;
    els.updateToast.hidden = true;
    fetchNews();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  let searchTimer;
  els.searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = els.searchInput.value;
      if (state.mode === 'static') applyClientFilters();
      else fetchNews();
    }, 180);
  });

  els.sortSelect.addEventListener('change', () => {
    state.sort = els.sortSelect.value;
    if (state.mode === 'static') applyClientFilters();
    else fetchNews();
  });

  els.intervalSelect.addEventListener('change', async () => {
    if (state.mode === 'static') return;
    const mins = Number(els.intervalSelect.value);
    const res = await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshMinutes: mins }),
    });
    if (res.ok) {
      const data = await res.json();
      state.refreshMinutes = data.refreshMinutes;
      state.nextUpdateAt = data.nextUpdateAt;
      els.statInterval.textContent = `${mins}m`;
      updateSyncDisplay();
    }
  });

  els.addSourceForm.addEventListener('submit', async (e) => {
    if (state.mode === 'static') {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    const name = document.getElementById('new-source-name').value.trim();
    const url = document.getElementById('new-source-url').value.trim();
    const defaultCategory = document.getElementById('new-source-category').value;
    els.addSourceFeedback.classList.remove('error');
    els.addSourceFeedback.textContent = 'Adding feed…';

    const res = await fetch('/api/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, url, defaultCategory }),
    });
    const data = await res.json();
    if (!res.ok) {
      els.addSourceFeedback.classList.add('error');
      els.addSourceFeedback.textContent = data.error || 'Could not add feed.';
      return;
    }
    els.addSourceForm.reset();
    els.addSourceFeedback.textContent = `Added "${name}" and started syncing.`;
    fetchSources();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeDetail();
      closeSources();
    } else if (!els.detailDrawer.hidden) {
      if (e.key === 'ArrowRight') stepDetail(1);
      if (e.key === 'ArrowLeft') stepDetail(-1);
    } else if (e.key === '/' && document.activeElement !== els.searchInput && document.activeElement.tagName !== 'INPUT') {
      e.preventDefault();
      els.searchInput.focus();
    }
  });
}

async function boot() {
  initTheme();
  updateEditionDate();
  if (state.mode === 'static') configureStaticSourcesUi();
  bindEvents();
  await Promise.all([fetchNews(), fetchSources()]);
  connectEvents();
  setInterval(updateSyncDisplay, 1000);
  // In static mode, silently check for fresh GitHub Actions data every 5 minutes or when tab returns
  if (state.mode === 'static') {
    setInterval(() => fetchNews().catch(() => {}), 5 * 60 * 1000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') fetchNews().catch(() => {});
    });
  }
}

boot();
