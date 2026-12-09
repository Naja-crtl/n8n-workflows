# News Watcher: news that affects our software or our clients, and a weekly website post

Every morning it reads tech feeds (.NET, Windows release health, Microsoft security news, n8n releases and news, AI agents, automation) and Lebanese official news (taxes and VAT, BDL circulars, electronic payments, the minimum wage). Gemini scores each item 0 to 10 for how much it affects what NB-Systems runs (.NET apps on IIS on client PCs, Laravel, self-hosted n8n, AI features, Render and Cloudflare) or its clients. Anything at 8+ (a critical patch, a breaking change, an official change clients must apply) goes to Telegram right away. Every Monday it sends the week's digest and drafts one post for the website's `/news/` section as a pull request: about a news item business owners should know about if there is one, otherwise an evergreen topic. Nothing is published until you merge it.

Edit `build.mjs`, then run `node build.mjs` to write `workflow.json`. `node test.mjs` runs the Code nodes with fake inputs (`--live` also reads the real feeds).

## How it works

Every trigger goes through **Settings** (feeds, areas, scores, evergreen topics, repo) and **Which trigger?**.

**Daily check** (07:00, or **Test news check** by hand)

1. **Fetch news** (Code): reads each feed in Settings (RSS or Atom, or a Google News search) from the last 2 days, at most 15 items per feed. A failing feed is skipped; if all fail, the run stops and Error Alerts reports it.
2. **Save new items** (Postgres): one row per link in `news.items`. A link already stored is ignored.
3. **Unscored items**: everything from the last 3 days without a score (up to 150), so a run where Gemini failed is caught up the next day.
4. **Scoring prompt**, **Gemini: score**, **Parse scores**, **Save scores**: one Gemini call scores all items against the `areas` in Settings, with what it affects and what to do, and whether business owners should hear about it (`for_clients`).
5. **Alert text** and **Telegram alert**: only when something scored `alert_score` (8) or more, with sound. Quiet days send nothing.

**Monday digest and post** (08:00)

1. **Week's news**: the last 7 days scored `digest_min_score` (5) or more.
2. **Pick topic**: the best news item scored `post_min_score` (7) or more, marked `for_clients`, that has no post yet, otherwise the next evergreen topic from Settings that hasn't been written. Each topic is used once (`news.drafts`).
3. **Post prompt**, **Gemini: write post**, **Post file**: a 350 to 600 word post in Markdown, in the site's voice, and its Arabic translation. Facts Gemini can't be sure of are marked `[CHECK: ...]`. Em dashes are removed.
4. **Get main branch**, **Create branch**, **Add post file**, **Add Arabic file**, **Open pull request** (GitHub API): branch `news/<date>-<slug>` with `src/content/news/<date>-<slug>.md` and `src/content/news/ar/<date>-<slug>.md`. The pull request has a review checklist and a LinkedIn version of the post.
5. **Record draft**, then **Telegram digest** (silent): the week's news and a link to the pull request.

To publish: open the pull request, check the `[CHECK]` notes, read the Arabic version, edit if needed, merge. Cloudflare Pages rebuilds the site. To skip a week, close the pull request. Its topic counts as used.

Example digest:

```
📰 Weekly news

10/10 · dotnet: Critical IIS and ASP.NET flaw lets attackers run code with one request
   Install the patch on every client PC running Ghalleh or AutoServicePro.

7/10 · windows · for clients: Windows 11 update makes some PCs restart repeatedly
   Hold the update on shop PCs until Microsoft's fix is out.

6/10 · n8n: n8n 2.47 changes how credentials are shared
   Check the workflows before upgrading the VM.

✍️ This week's post: Keeping your shop PC safe after this week's Windows update
1 fact(s) marked [CHECK] to verify. Review it, then merge to publish.
```

## Credentials needed

| n8n credential type | Used by node | Notes |
|---|---|---|
| Postgres | the 7 Postgres nodes | Same Supabase connection as the other workflows |
| Header Auth | Gemini: score, Gemini: write post | Name `x-goog-api-key`, value: a Gemini API key |
| Header Auth | the 5 GitHub nodes | Name `Authorization`, value `Bearer <token>`. Fine-grained token for the website repo only: Contents and Pull requests, read and write |
| Telegram | Telegram alert, Telegram digest | The monitoring bot |

## Setup

1. Run `setup.sql` in the Supabase SQL Editor.
2. Import `workflow.json` (see the root README).
3. **Settings**: Telegram chat ID; check the feeds, areas, scores and evergreen topics.
4. Select the credentials above in each node.
5. Workflow settings > Error workflow: **Error Alerts**. Time zone: the workflow settings.
6. Run **Test news check**. To test the Monday part, open **Monday 08:00 digest and post** and run it from there: it opens a real pull request (close it if you don't want the post).
7. Publish.

## Configuration

| Setting | Where | Default |
|---|---|---|
| Daily check | Daily 07:00 news check | 07:00, workflow time zone |
| Digest and post | Monday 08:00 digest and post | Monday 08:00 |
| Feeds, areas, scores, topics, repo, model | Settings | see the node |

## Notes

- Gemini sees the headline (and the first lines for RSS feeds like .NET and n8n releases), not the full article, so check the source before acting on an alert, and news posts always need a human check. Arabic headlines are scored too. Posts come in English and Arabic (`/news/` and `/ar/news/`).
- To follow something new (Laravel, Render, Cloudflare...), add a feed in Settings and its area in `areas`.
- The website's `/news/` section stays out of the footer and the sitemap until it has 3 posts (`src/news.ts` in the site).
- `news.items` grows by about 70 rows a day. Nothing deletes old rows yet. Add a cleanup if the table ever gets big.
