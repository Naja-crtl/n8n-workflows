# News Watcher: news that affects our software or our clients, and a weekly website post written with you in Telegram

Every morning it reads tech feeds (.NET, Windows release health, Microsoft security news, n8n releases and news, AI agents, automation) and Lebanese official news (taxes and VAT, BDL circulars, electronic payments, the minimum wage). Gemini scores each item 0 to 10 for how much it affects what NB-Systems runs (.NET apps on IIS on client PCs, Laravel, self-hosted n8n, AI features, Render and Cloudflare) or its clients. Anything at 8+ goes to Telegram right away.

Every Monday the news bot sends the week's digest and a few post ideas, each with a **✍️ Write this post** button. Tap one and it writes the post in English and Arabic, opens it as a pull request on the website repo, and sends you a preview. Reply to the draft to ask about it or change it, as often as you like. **✅ Publish** merges it (live on the website about a minute later) and posts it on your LinkedIn profile, **❌ Skip** closes it. If you pick nothing by Wednesday 20:00, it picks one itself and sends you the draft.

Edit `build.mjs`, then run `node build.mjs` to write `workflow.json`. `node test.mjs` compiles every Code node and runs them with fake inputs (`--live` also reads the real feeds).

## How it works

Every trigger goes through **Settings** (feeds, areas, scores, evergreen topics, repo) and **Which trigger?**.

**Daily check** (07:00, or **Test news check** by hand)

1. **Fetch news** (Code): reads each feed in Settings (RSS or Atom, or a Google News search) from the last 2 days, at most 15 items per feed. A failing feed is skipped; if all fail, the run stops and Error Alerts reports it.
2. **Save new items** (Postgres): one row per link in `news.items`. A link already stored is ignored.
3. **Unscored items**: everything from the last 3 days without a score (up to 150), so a run where the model failed is caught up the next day. A headline already scored in the last 30 days is left out, even under another link.
4. **Scoring prompt**, **Gemini: score** (if Gemini still fails after 3 tries, for example "high demand", **Fallback: score (OpenRouter)** takes over with the free models in Settings), **Parse scores**, **Save scores**: one call scores all items against the `areas` in Settings, with what it affects and what to do, and whether business owners should hear about it (`for_clients`). The prompt lists the stories of the last 14 days scored 5 or more, so the same story from another site scores 0 to 2 unless it brings something new to do.
5. **Alert text** and **Telegram alert**: only when something scored `alert_score` (8) or more, with sound: one message per story, each with a ✍️ **Write this post** button. Quiet days send nothing.

**Monday digest** (08:00)

1. **Digest news**: the last 7 days scored `digest_min_score` (5) up to 7, without a post yet. Alerts (8+) were already sent, so they are not repeated.
2. **Telegram digest** (silent), then **Post ideas** and **Telegram post idea**: one message per idea (up to `post_ideas` news items marked for clients, plus the next unused evergreen topic), each with a ✍️ button.

**Wednesday auto pick** (20:00): if no draft was made this week, **Pick topic** takes the best unused news item for clients scored `post_min_score` (7) or more, otherwise the next evergreen topic, and writes the draft as below.

**Telegram** (the news bot: your button taps and messages)

1. **Telegram (news bot)** trigger, restricted to your user ID; **Read Telegram** checks it again against `telegram_owner_id` and ignores anyone else. A button is acknowledged right away (**Answer button**).
2. **✍️ Write this post** (`w:<item id>`, or `w:e` for the evergreen topic): **Chosen item**, **Pick topic**, then **Post prompt**, **Gemini: write post** (or its OpenRouter fallback), **Post file**: a 350 to 600 word post in the site's voice and its Arabic version. Facts the model can't be sure of are marked `[CHECK: ...]`. Em dashes are removed. Then **Get main branch**, **Create branch**, **Add post file**, **Add Arabic file**, **Open pull request** (GitHub API: branch `news-<date>-<4 letters>`), **Record draft** (`news.drafts`, with both files) and **Telegram draft**: the title, tags, source, the `[CHECK]` count, preview links for both languages (Cloudflare Pages builds every branch) and the ✅ / ❌ buttons.
3. **A message** (a reply to a draft, or any text: it goes to the draft you replied to, else the latest open one): **Draft for chat**, **Chat prompt** (both files, the news item, the conversation so far and your message), **Gemini: chat** (or its fallback), **Chat result**. The model answers, and if you asked for a change it rewrites both languages: **Update post file**, **Update Arabic file** on the same branch, so the pull request and the preview update. **Save chat** keeps the conversation in `news.drafts.messages`; **Chat reply** answers with new preview links and the buttons.
4. **✅ Publish** (`p:<draft id>`): **Draft**, **Check draft** (open drafts only), **Merge pull request** (squash), **Mark published**, then **LinkedIn post**, **LinkedIn image**, **Queue LinkedIn post**: the LinkedIn text goes to the marketing Worker with the fixed `linkedin_image`, LinkedIn only. The Worker posts it on its next 15-minute run (at least 5 minutes later, so within about 20 minutes) and adds the link to the post as the first comment ("Read the full post: ..."). The reply has the live links and says whether LinkedIn accepted it; if not, it includes the text to post by hand.
5. **❌ Skip** (`s:<draft id>`): **Close pull request**, **Delete branch**, **Mark skipped** (the topic is free again).

The draft message comes after the **whole post in both languages** (**Full post**, **Telegram full post**); a change in the chat sends the new version in full again.

Example draft message:

```
✍️ New post draft: Windows update makes some PCs restart
Affects: all · Source: bleepingcomputer.com · 1 fact(s) marked [CHECK]

👀 Preview (ready about a minute after each change): English | العربية

💬 Reply to this message to ask about the post or to change it.
[✅ Publish] [❌ Skip]
```

## Credentials needed

| n8n credential type | Used by node | Notes |
|---|---|---|
| Postgres | the Postgres nodes | Same Supabase connection as the other workflows |
| Telegram API | Telegram (news bot), Answer button, and every Telegram send node | The news bot. Use its own bot: the trigger takes over the bot's webhook |
| Header Auth | Gemini: score, Gemini: write post, Gemini: chat | Name `x-goog-api-key`, value: a Gemini API key |
| Header Auth | the three Fallback (OpenRouter) nodes | Name `Authorization`, value `Bearer ` + an OpenRouter key (the same credential as the Intake Agent's fallback) |
| Header Auth | Queue LinkedIn post | Name `Authorization`, value `Bearer ` + the marketing Worker's `ADMIN_TOKEN` (the one in `Marketing/nb-marketing-worker/.env.local`) |
| Header Auth | the GitHub nodes (Get main branch, Create branch, Add post file, Add Arabic file, Open pull request, Merge pull request, Close pull request, Delete branch, Update post file, Update Arabic file) | Name `Authorization`, value `Bearer <token>`. Fine-grained token for the website repo only: Contents and Pull requests, read and write |

## Setup

1. Run `setup.sql` in the Supabase SQL Editor (safe to run again: it adds what an older install is missing).
2. Import `workflow.json` (see the root README).
3. **Settings**: `telegram_chat_id` (where the bot writes), `telegram_owner_id` (your Telegram user ID: in a private chat with the bot, the same number); check the feeds, areas, scores and evergreen topics.
4. **Telegram (news bot)** trigger: Additional Fields > **Restrict to User IDs**: your user ID.
5. Select the credentials above in each node.
6. Workflow settings: **Timezone** (Asia/Dubai), **Error workflow**: Error Alerts.
7. Cloudflare Pages > the site's project > Settings > Builds > Branch control: preview deployments for **all non-production branches** (the default), so every draft has a preview.
8. Run **Test news check**. Then **Publish**: the Telegram trigger only listens on a published workflow. To try the post flow, open **Monday 08:00 digest** and run it from there, then tap ✍️ under an idea.

Optional: on GitHub, the website repo > Settings > General > **Automatically delete head branches**, so a published draft's branch is deleted too.

## Configuration

| Setting | Where | Default |
|---|---|---|
| Daily check | Daily 07:00 news check | 07:00, workflow time zone |
| Digest and post ideas | Monday 08:00 digest | Monday 08:00 |
| Auto pick | Wednesday 20:00 auto pick | Wednesday 20:00, only if no draft this week |
| Feeds, areas, scores, ideas, topics, repo, model | Settings | see the node |

## Notes

- The model sees the headline (and the first lines for RSS feeds like .NET and n8n releases), not the full article, in the draft and in the chat. It says so when asked for details. Check the source before acting on an alert or publishing.
- LinkedIn needs the profile connected in the marketing dashboard (Settings, Connect LinkedIn). If the token has expired, the Worker emails you and the post waits there for a retry.
- Every draft records the AI models that wrote it in `news.drafts.models` (Gemini's `modelVersion`, or the OpenRouter model that answered); a chat rewrite by another model adds it to the list, and each chat answer in `news.drafts.messages` has its model. It is for you only: never in the post files or on the site. The Telegram draft and the pull request show it, and each chat answer ends with the model that gave it.
- Nothing is published without your ✅ (or a merge on GitHub). Every change is a commit on the pull request, so it can be reviewed or undone.
- To follow something new (Laravel, Render, Cloudflare...), add a feed in Settings and its area in `areas`.
- `gemini_model` is a fixed model on purpose: in December 2026 the `gemini-flash-latest` alias pointed to a model that answered 503 most of the time on the free tier. It is `gemini-3.6-flash` (Stable, free tier); `gemini-3.5-flash-lite` is the next choice.
- `news.items` grows by about 70 rows a day. Nothing deletes old rows yet. Add a cleanup if the table ever gets big.
