# AI Pulse — Auto-Updating AI News & Model Release Tracker

**AI Pulse** is a tiny, zero-dependency, mobile-ready AI newsroom that automatically fetches the latest AI news, open-source model releases, research papers, and community discussions from across the internet — then merges duplicate coverage and extracts the technical specs that actually matter (like `30 to 38 MiB`, `Apache 2.0`, `75 languages`, `On-device · INT4`, benchmarks, and bulleted key takeaways).

You can use it in **two ways**:
1. **Directly on your phone (24/7, free, laptop OFF):** Deployed to **GitHub Pages** and auto-updated every **30 minutes** by **GitHub Actions**. Install it to your home screen like a real app!
2. **Locally on your laptop (live server):** Instant real-time sync with live Server-Sent Events (SSE) and in-app editing of `sources.json`.

---

## What It Does

- **Aggregates 10 live, zero-API-key AI feeds out of the box:**
  - MarkTechPost
  - Hugging Face Trending Models (with live likes, downloads, license & language count)
  - Hugging Face Daily Papers
  - TestingCatalog
  - Analytics India Mag (AI News)
  - The Verge AI
  - OpenAI News
  - MIT Technology Review (AI)
  - Simon Willison's Weblog
  - Hacker News (AI discussions)
- **Extracts structured details automatically** (no paid LLM or API keys required):
  - **Model size / scale** (e.g., `30 to 38 MiB`, `34 MB`, `72.9M`, `27B`)
  - **License** (e.g., `Apache 2.0`, `MIT`, handles relicensing phrases like *"from GPL-3.0 to Apache 2.0"*)
  - **Languages** (e.g., `75 languages`)
  - **Runtime / quantization** (e.g., `On-device · INT4`, `CPU-only`, `Browser / WASM`)
  - **Task & benchmarks** (e.g., `Speech recognition`, WER scores)
  - **Key takeaways** pulled cleanly from article content
- **Clusters duplicate coverage** — If MarkTechPost, TestingCatalog, and Hugging Face all cover the same release (for example, *Telegram TinyASR*), they merge into **one rich lead card** with all source links inside the reader drawer.
- **Mobile-first & installable (PWA)** — Clean editorial design with Light/Dark mode, instant search, category tabs (`All`, `Models`, `Research`, `Agents`, `Engineering`, `Industry`, `Saved`), bookmarks saved in your browser, and keyboard shortcuts (`/` to search, `←` / `→` to browse stories, `Esc` to close).

---

## Using AI Pulse on Your Mobile Phone (GitHub Pages)

Once deployed to GitHub Pages, open your live URL on your phone:

```text
https://<your-github-username>.github.io/<repo-name>/
```

### Add to Home Screen (feels like a native app!)
- **iPhone (Safari):** Open the URL → tap **Share** → **Add to Home Screen** → **Add**.
- **Android (Chrome):** Open the URL → tap **⋮ (Menu)** → **Add to Home screen** / **Install app**.

### How It Auto-Updates Without Your Laptop
The included GitHub Actions workflow (`.github/workflows/update-and-deploy.yml`) runs **automatically every 30 minutes** on GitHub's servers:
1. Checks out your repo.
2. Runs `node scripts/build-static.js` to fetch fresh AI news from all enabled feeds in `sources.json`.
3. Builds a static snapshot into `dist/` (`data/news.json` + `data/sources.json`).
4. Deploys it live to **GitHub Pages**.

You can also trigger an update manually anytime from GitHub → **Actions** → **Update AI News & Deploy to GitHub Pages** → **Run workflow**.

> **Note:** GitHub's free cron schedule can occasionally delay runs by a few minutes during peak times, and scheduled workflows pause after 60 days of repo inactivity (just click **Enable workflow** or push a commit to resume).

---

## Running Locally on Your Laptop

Requires **Node.js 20+** (zero `npm install` needed — no external dependencies!).

```bash
git clone https://github.com/sundarponnuru-boop/ai-pulse.git
cd ai-pulse
npm start
```

Open `http://localhost:3000`.

### Local Server Commands
| Command | What it does |
| --- | --- |
| `npm start` | Starts the live auto-updating server on port `3000` (with SSE push updates + editable Sources UI). |
| `npm run dev` | Starts the server with `node --watch` so code edits reload automatically. |
| `npm run build` | Builds the static GitHub Pages bundle into `./dist/` locally to test before pushing. |

### Environment Variables
- `PORT` — Change the HTTP port (default: `3000`). Example: `PORT=4000 npm start`.

---

## How to Maintain & Customize Feeds

All sources and settings live in **one readable file**: [`sources.json`](./sources.json).

### Add a new RSS or Atom feed
Edit `sources.json` (either locally, via the **Sources** drawer when running `npm start`, or directly inside the GitHub web editor on mobile!):

```json
{
  "id": "ars-technica-ai",
  "name": "Ars Technica AI",
  "type": "rss",
  "url": "https://feeds.arstechnica.com/arstechnica/technology-lab",
  "defaultCategory": "Industry",
  "enabled": true
}
```

Supported `type` values:
- `rss` — Standard RSS 2.0 feeds (also auto-detects Atom)
- `atom` — Atom XML feeds
- `hf-models` — Hugging Face Trending Models JSON API
- `hf-papers` — Hugging Face Daily Papers JSON API
- `hn-ai` — Hacker News Algolia JSON search API

### Pause or delete a feed
Set `"enabled": false` in `sources.json` (or click **Pause** / **✕** in the **Sources** drawer when running locally).

### Change the auto-update interval
- **GitHub Pages:** Edit `cron: "*/30 * * * *"` in `.github/workflows/update-and-deploy.yml`.
- **Local server:** Change `"refreshMinutes": 15` in `sources.json` (or use the dropdown inside the **Sources** drawer).

---

## Project Structure

```text
ai-pulse/
├── sources.json                        # Single source of truth for feeds & refresh settings
├── server.js                           # Zero-dependency Node.js server (API + SSE + cache)
├── package.json                        # Scripts (start, dev, build) — zero dependencies
├── scripts/
│   └── build-static.js                 # Builds static ./dist/ site for GitHub Pages
├── .github/workflows/
│   └── update-and-deploy.yml           # Auto-fetches AI news & deploys GitHub Pages every 30m
├── lib/
│   ├── feeds.js                        # RSS 2.0, Atom, Hugging Face & Hacker News fetchers
│   ├── extract.js                      # Spec extractor, takeaways builder & auto-categorizer
│   └── cluster.js                      # Cross-source story deduplication & merging
├── public/
│   ├── index.html                      # Editorial HTML5 UI + PWA tags
│   ├── styles.css                      # Warm-editorial CSS design system + dark theme
│   ├── app.js                          # Dual-mode client (live server OR static GitHub Pages)
│   ├── manifest.json                   # Mobile "Add to Home Screen" manifest
│   └── icon.svg                        # App icon & favicon
└── data/                               # Auto-generated local cache (gitignored)
```

---

## Deploying Your Own Copy to GitHub Pages (If Forking)

1. Push this repository to GitHub with default branch `main`.
2. Go to **Settings → Pages**.
3. Under **Build and deployment → Source**, choose **Deploy from a branch**, select **`gh-pages`** and **`/ (root)`**, and click **Save**.
4. Open the **Actions** tab, select **Update AI News & Deploy to GitHub Pages**, and click **Run workflow**.
5. Wait ~30 seconds — your live mobile-ready URL (`https://sundarponnuru-boop.github.io/ai-pulse/`) updates automatically every 30 minutes!

---

## Troubleshooting

- **A feed shows an error dot in Sources:** Some publishers temporarily rate-limit or block automated requests (e.g., HTTP `403`). You can pause/remove it in `sources.json`; all other feeds continue updating normally.
- **No stories show after opening locally:** Wait 2–4 seconds on the very first run while `server.js` completes the initial live fetch. Subsequent restarts load instantaneously from `data/cache.json`.
- **Pages site didn't update yet:** Check the **Actions** tab to confirm the latest scheduled run completed successfully, then pull down to refresh on mobile.
