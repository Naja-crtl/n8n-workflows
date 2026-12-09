// Builds workflow.json from this file: edit here, then run `node build.mjs` and import workflow.json into n8n.
// The Code node sources are exported too, so `node test.mjs` can run them outside n8n.
import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

const OUT = new URL('./workflow.json', import.meta.url).pathname;
const node = (name, type, typeVersion, position, parameters, extra = {}) => ({ parameters, id: randomUUID(), name, type, typeVersion, position, ...extra });
const code = (name, position, js, extra = {}) => node(name, 'n8n-nodes-base.code', 2, position, { jsCode: js.trim() + '\n' }, extra);
const pg = (name, position, query, params, extra = {}) =>
  node(name, 'n8n-nodes-base.postgres', 2.5, position, { operation: 'executeQuery', query, options: params ? { queryReplacement: params } : {} }, extra);
const isRun = (trigger) => ({ id: randomUUID(), leftValue: `={{ $('${trigger}').isExecuted }}`, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } });
const rule = (key, ...triggers) => ({
  conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 }, conditions: triggers.map(isRun), combinator: 'or' },
  renameOutput: true,
  outputKey: key,
});
const gemini = (name, position) =>
  node(name, 'n8n-nodes-base.httpRequest', 4.2, position, {
    method: 'POST',
    url: "={{ 'https://generativelanguage.googleapis.com/v1beta/models/' + $('Settings').first().json.gemini_model + ':generateContent' }}",
    authentication: 'genericCredentialType',
    genericAuthType: 'httpHeaderAuth',
    sendBody: true,
    specifyBody: 'json',
    jsonBody: "={{ JSON.stringify({ contents: [{ parts: [{ text: $json.prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.4 } }) }}",
    options: { timeout: 120000 },
  }, { retryOnFail: true, maxTries: 3, waitBetweenTries: 5000 });
const GH = "'https://api.github.com/repos/' + $('Settings').first().json.github_repo";
const github = (name, position, method, path, body) =>
  node(name, 'n8n-nodes-base.httpRequest', 4.2, position, {
    method,
    url: `={{ ${GH} + ${path} }}`,
    authentication: 'genericCredentialType',
    genericAuthType: 'httpHeaderAuth',
    sendHeaders: true,
    headerParameters: { parameters: [{ name: 'Accept', value: 'application/vnd.github+json' }, { name: 'X-GitHub-Api-Version', value: '2022-11-28' }] },
    ...(body ? { sendBody: true, specifyBody: 'json', jsonBody: `={{ JSON.stringify(${body}) }}` } : {}),
    options: { timeout: 30000 },
  });
const telegram = (name, position, silent) =>
  node(name, 'n8n-nodes-base.telegram', 1.2, position, {
    chatId: "={{ $('Settings').first().json.telegram_chat_id }}",
    text: '={{ $json.text }}',
    additionalFields: { appendAttribution: false, parse_mode: 'HTML', disable_notification: silent, disable_web_page_preview: true },
  });

// ---------- Code node sources ----------

export const SETTINGS = `
// The one place to change settings for this workflow.
// Time zone: workflow Settings (the ... menu > Settings > Timezone). It sets the schedule times and the dates in posts.
return [{
  json: {
    telegram_chat_id: 'YOUR_TELEGRAM_CHAT_ID',

    // Feeds: url (any RSS or Atom feed) or q (a Google News search). name shows in the digest.
    // Google News: lang 'en' searches the US edition, 'ar' the Lebanon edition. Check a new search's results before adding it.
    feeds: [
      // Our software and servers
      { name: '.NET', url: 'https://devblogs.microsoft.com/dotnet/feed/' },
      { name: 'Windows', url: 'https://learn.microsoft.com/api/search/rss?search=windows+release+health&locale=en-us' },
      { name: 'Windows', q: '"Windows 11" OR "Windows 10" update issue', lang: 'en' },
      { name: 'Microsoft', q: 'Microsoft .NET OR "ASP.NET" OR IIS OR "SQL Server" vulnerability OR update', lang: 'en' },
      { name: 'n8n', url: 'https://github.com/n8n-io/n8n/releases.atom' },
      { name: 'n8n', q: 'n8n', lang: 'en' },
      { name: 'AI agents', q: '"AI agents" OR "agentic AI"', lang: 'en' },
      { name: 'Automation', q: '"workflow automation" OR "business automation"', lang: 'en' },
      // Our clients (Lebanon): official changes they must act on. Arabic finds far more than English here.
      { name: 'Taxes', q: 'وزارة المالية لبنان ضريبة', lang: 'ar' },
      { name: 'VAT', q: 'الضريبة على القيمة المضافة لبنان', lang: 'ar' },
      { name: 'BDL circulars', q: 'مصرف لبنان تعميم', lang: 'ar' },
      { name: 'Payments (Whish, OMT)', q: 'مؤسسات الدفع الإلكتروني لبنان', lang: 'ar' },
      { name: 'Minimum wage', q: '"الحد الأدنى للأجور" لبنان', lang: 'ar' },
    ],
    lookback_days: 2, // only news from the last 2 days (the check runs daily, so nothing is missed)
    max_per_feed: 15, // the first 15 of each feed (Google News: most relevant first). A feed can set its own max.

    // What the news is scored against. area: the key Gemini tags each item with.
    areas: {
      dotnet: 'Ghalleh, MarginTracker and AutoServicePro: .NET 10 (ASP.NET Core Razor Pages, EF Core, Identity), installed under IIS on the client\\'s own Windows PC; Ghalleh with SQLite, MarginTracker with MySQL',
      windows: 'the clients\\' shop and office PCs: Windows 10 and 11, IIS, running our software all day, often through power cuts',
      php: 'StockPOS: Laravel 12 on PHP 8.4, MySQL, on the client\\'s PC',
      n8n: 'our own automation: self-hosted n8n 2.x in Docker on an Oracle Cloud VM, with Postgres (Supabase), Telegram, Gemini and OpenRouter',
      ai: 'our AI features: Shater, the website assistant (Groq, Cloudflare Workers AI), the Hermes agent, Gemini and OpenRouter models in n8n',
      hosting: 'demos on Render (free plan), website and Workers on Cloudflare, email through Brevo',
      clients: 'our clients: small shops, gas stations, garages and distributors in Lebanon (taxes and VAT, invoices, pricing in dollars and lira, Whish and OMT, wages)',
    },
    alert_score: 8, // instant Telegram alert from this score
    digest_min_score: 5, // shown in the Monday digest from this score
    post_min_score: 7, // the weekly post is about the best news item from this score that clients should know about, else an evergreen topic

    // Weekly post topics when no news item is strong enough. Used in order, each once.
    evergreen: [
      'Tracking customer debts at a gas station without the notebook',
      'Paper vs Excel vs software for a small shop',
      'Selling through power cuts: keeping a shop running when the electricity goes',
      'How we built and run dangoo.org',
      'Pricing in dollars and lira at the same till without mistakes',
      'Knowing your real profit per item, not just your sales',
      'Stock counts that match: stopping losses from missing items',
      'What a garage should track on every car it services',
      'Whish or cash: keeping both in your end-of-day count',
      'Backups for a small business: what happens if the shop PC dies',
      'What small automations save a shop owner every week',
      'AI assistants for small businesses: what is useful today and what is not',
      'Software on your own PC or in the cloud: what fits a Lebanese business',
      'One system instead of five notebooks: sales, stock, debts and expenses together',
    ],

    // Drafts arrive as pull requests on the website repo. Merging one publishes the post.
    github_repo: 'N-B-Systems/NB-Systems-site',
    github_base: 'main',
    news_path: 'src/content/news',
    site_url: 'https://nb-systems.naja.live',

    gemini_model: 'gemini-flash-latest',
  },
}];
`;

export const FETCH_FEEDS = `
// Reads every feed in Settings (RSS or Atom; Google News searches are RSS) and returns one item per link
// from the last few days, with a short summary. One failing feed is skipped; if all fail the run stops,
// so Error Alerts reports it.
const s = $('Settings').first().json;
const since = Date.now() - s.lookback_days * 86400000;
const decode = (t) => t.replace(/<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#8217;/g, "'").replace(/&amp;/g, '&').trim();
const tag = (xml, name) => {
  const m = xml.match(new RegExp('<' + name + '(?:\\\\s[^>]*)?>([\\\\s\\\\S]*?)</' + name + '>'));
  return m ? decode(m[1]) : '';
};
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim();
const feedUrl = (f) => f.url ?? ('https://news.google.com/rss/search?q=' + encodeURIComponent(f.q + ' when:' + s.lookback_days + 'd') +
  (f.lang === 'ar' ? '&hl=ar&gl=LB&ceid=LB:ar' : '&hl=en-US&gl=US&ceid=US:en'));

const out = [];
const failed = [];
for (const f of s.feeds) {
  try {
    const xml = String(await this.helpers.httpRequest({ method: 'GET', url: feedUrl(f), timeout: 20000, json: false }));
    let kept = 0;
    for (const it of xml.split(/<item>|<entry>/).slice(1)) {
      if (kept >= (f.max ?? s.max_per_feed)) break;
      const link = tag(it, 'link') || (it.match(/<link[^>]*href="([^"]+)"/)?.[1] ?? '');
      const pub = Date.parse(tag(it, 'pubDate') || tag(it, 'updated') || tag(it, 'published'));
      if (!link || (pub && pub < since)) continue;
      kept++;
      const summary = f.q ? '' : text(decode(tag(it, 'description') || tag(it, 'content') || tag(it, 'summary')));
      out.push({ json: {
        url: link.replace(/&amp;/g, '&'),
        title: text(tag(it, 'title')).slice(0, 300),
        source: tag(it, 'source').slice(0, 100) || f.name,
        feed: f.name,
        summary: summary.slice(0, 500),
        published_at: new Date(pub || Date.now()).toISOString(),
      } });
    }
  } catch (e) {
    failed.push(f.name + ': ' + (e?.message ?? String(e)));
  }
}
if (failed.length === s.feeds.length) throw new Error('Every news feed failed: ' + failed.join('; '));
// Same link from two feeds: keep the first.
const seen = new Set();
return out.filter((i) => !seen.has(i.json.url) && seen.add(i.json.url));
`;

export const SCORE_PROMPT = `
// One prompt for all unscored items (up to 150 a day), so it is one Gemini call.
const s = $('Settings').first().json;
const items = $input.all().map((i) => i.json).filter((r) => r.id);
if (!items.length) return [];
const areas = Object.entries(s.areas).map(([k, v]) => '- ' + k + ': ' + v).join('\\n');
const list = items.map((r) => ({ id: Number(r.id), title: r.title, source: r.source, feed: r.feed, ...(r.summary ? { summary: r.summary } : {}) }));
const prompt = 'You watch the news for NB-Systems, a small Lebanese company that builds and runs business software. What we run, and who we serve:\\n' + areas +
  '\\n\\nFor each item, score 0 to 10 how much it affects us or our clients, so we act on it:\\n' +
  '10: a security flaw or breaking change in something above that we must patch or check now (for example a critical IIS, ASP.NET, Windows or n8n vulnerability), or an official Lebanese change clients must apply now (a new VAT rate, invoice rules, pricing rules).\\n' +
  '7-9: a change coming soon that we must plan for (end of support, a deprecation, a price or free-plan change, a new official decision), or a new feature we could clearly use.\\n' +
  '4-6: useful to know, or a good topic to explain to clients.\\n' +
  '0-3: everything else: general tech news, funding rounds, opinion pieces, other countries, politics, minor releases with nothing that affects us.\\n' +
  'Repeats of the same story: score only the clearest one high, the rest 0-2.\\n' +
  'Answer with a JSON array, one object per item: {"id": number, "score": number, "area": one of ' + JSON.stringify(Object.keys(s.areas)) +
  ', "why": one short sentence in English: what it affects and what we should do, ' +
  '"for_clients": true if business owners (not developers) should hear about it in a short post on our website, "idea": if for_clients, one sentence with the post idea, else ""}.\\n\\n' +
  JSON.stringify(list);
return [{ json: { prompt, ids: list.map((r) => r.id) } }];
`;

export const PARSE_SCORES = `
// Gemini's answer -> one item per scored headline. Unknown ids and bad scores are dropped.
const ids = new Set($('Scoring prompt').first().json.ids);
const text = $json.candidates?.[0]?.content?.parts?.[0]?.text;
if (!text) throw new Error('Gemini gave no scores: ' + JSON.stringify($json).slice(0, 300));
let rows;
try { rows = JSON.parse(text); } catch (e) { throw new Error('Gemini scores are not JSON: ' + text.slice(0, 300)); }
const s = $('Settings').first().json;
return (Array.isArray(rows) ? rows : [])
  .filter((r) => ids.has(Number(r.id)) && Number.isFinite(Number(r.score)))
  .map((r) => ({ json: {
    id: Number(r.id),
    score: Math.max(0, Math.min(10, Math.round(Number(r.score)))),
    area: r.area in s.areas ? r.area : 'clients',
    why: String(r.why ?? '').slice(0, 300),
    for_clients: r.for_clients === true,
    idea: String(r.idea ?? '').slice(0, 300),
  } }));
`;

export const ALERT_TEXT = `
// Instant alert only for high scores. Nothing to say: no message.
const s = $('Settings').first().json;
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const byId = new Map($('Unscored items').all().map((i) => [Number(i.json.id), i.json]));
const hot = $('Parse scores').all().map((i) => i.json).filter((r) => r.score >= s.alert_score).sort((a, b) => b.score - a.score);
if (!hot.length) return [];
const lines = hot.slice(0, 8).map((r) => {
  const n = byId.get(r.id) ?? {};
  return '<b>' + r.score + '/10</b> · ' + esc(r.area) + '\\n<a href="' + esc(n.url) + '">' + esc(n.title) + '</a>\\n' + esc(r.why);
});
return [{ json: { text: ('🔔 <b>News that needs action</b>\\n\\n' + lines.join('\\n\\n')).slice(0, 4000) } }];
`;

export const PICK_TOPIC = `
// The week's post: the best unused news item clients should know about (from post_min_score),
// else the next evergreen topic not written yet.
const s = $('Settings').first().json;
const news = $("Week's news").all().map((i) => i.json).filter((r) => r.id);
const done = new Set($('Past topics').all().map((i) => i.json.topic).filter(Boolean));
const item = news.find((r) => r.score >= s.post_min_score && r.for_clients && !r.used_in_post && !done.has('news:' + r.id));
if (item) {
  return [{ json: { topic: 'news:' + item.id, item_id: Number(item.id), kind: 'news', brief: {
    headline: item.title, source: item.source, url: item.url, why: item.why, idea: item.idea,
  } } }];
}
const topic = s.evergreen.find((t) => !done.has(t));
return [{ json: topic ? { topic, item_id: 0, kind: 'evergreen', brief: { topic } } : { topic: null } }];
`;

export const POST_PROMPT = `
const AFFECTS = ['shops', 'gas_stations', 'garages', 'distributors', 'all']; // the website's tags (content.config.ts)
const s = $('Settings').first().json;
const b = $json.brief;
const subject = $json.kind === 'news'
  ? 'Explain this news to our readers: "' + b.headline + '" (' + b.source + '). Why it matters: ' + b.why + ' Post idea: ' + b.idea + '\\n' +
    'You only know the headline. Do not invent numbers, dates, rates, versions or rules. Every fact you are not sure of goes in [CHECK: ...] so the editor verifies it against the source before publishing. ' +
    'Explain what it means in practice for a small business and what the owner should do. Never copy text from the article.'
  : 'Write a practical, evergreen post on this topic: "' + b.topic + '". Use real situations from small businesses in Lebanon (power cuts, dollars and lira, customers on credit). ' +
    'Do not invent statistics; anything that needs a real number goes in [CHECK: ...].';
const prompt = 'You write the news section of the website of NB-Systems, a Lebanese company that builds business software for ' + s.areas.clients + '.\\n\\n' + subject + '\\n\\n' +
  'Rules: team voice ("we"), never a personal name. Plain, friendly English for busy owners, not developers: no jargon, short sentences, 350 to 600 words. ' +
  'Use ## subheadings and short lists where they help. No title heading in the body. No em dashes, no hype words, no emojis. ' +
  'At the end, one or two sentences on how we or our software help with this, not salesy, and invite them to try the free demo on our website.\\n' +
  'Also write a LinkedIn version: 3 to 5 short lines in first person plural, ending with the line "Read more: LINK" (keep LINK as is), at most 3 hashtags.\\n' +
  'Then translate the post into Arabic for the Arabic version of the site: plain Modern Standard Arabic, the same meaning, headings and lists; ' +
  'product, company and software names stay in Latin letters (NB-Systems, Ghalleh, Windows, Wi-Fi, WhatsApp); keep any [CHECK: ...] notes, in English.\n' +
  'Answer with JSON: {"slug": lowercase English words joined by hyphens, at most 6 words, "title": at most 70 characters, "description": one sentence, at most 155 characters, ' +
  '"body": the post in Markdown, "title_ar", "description_ar", "body_ar": the Arabic translation of each, "linkedin": the LinkedIn text in English, ' +
  '"affects": the businesses it matters to, an array of ' + JSON.stringify(AFFECTS) + ' ("all" alone if it matters to every business)}.';
return [{ json: { ...$json, prompt } }];
`;

export const POST_FILE = `
// Gemini's draft -> the Markdown file, the branch and the pull request text.
const s = $('Settings').first().json;
const pick = $('Pick topic').first().json;
const text = $json.candidates?.[0]?.content?.parts?.[0]?.text;
if (!text) throw new Error('Gemini wrote no post: ' + JSON.stringify($json).slice(0, 300));
let d;
try { d = JSON.parse(text); } catch (e) { throw new Error('Gemini post is not JSON: ' + text.slice(0, 300)); }
// House style: no em or en dashes.
const clean = (t) => String(t ?? '').replace(/\\s*[\\u2014\\u2013]\\s*/g, ', ').trim();
const title = clean(d.title).slice(0, 90);
const description = clean(d.description).slice(0, 200);
const body = clean(d.body).replace(/^#\\s.*\\n+/, ''); // the page shows the title already
const titleAr = clean(d.title_ar).slice(0, 120);
const descriptionAr = clean(d.description_ar).slice(0, 200);
const bodyAr = clean(d.body_ar).replace(/^#\\s.*\\n+/, '');
if (!title || !description || body.length < 400) throw new Error('Gemini post is incomplete: ' + text.slice(0, 300));
if (!titleAr || !descriptionAr || bodyAr.length < 300) throw new Error('Gemini Arabic version is incomplete: ' + text.slice(0, 300));

const slugOf = (t) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').split('-').slice(0, 8).join('-');
const slug = /^[a-z0-9]+(-[a-z0-9]+){0,7}$/.test(d.slug ?? '') ? d.slug : slugOf(title);
const date = DateTime.now().toFormat('yyyy-MM-dd'); // workflow time zone
const name = date + '-' + (slug || 'post');
const url = s.site_url + '/news/' + name + '/';
const source = pick.kind === 'news' ? pick.brief.url : null;

const file = (t, desc, text) => '---\\n' +
  'title: ' + JSON.stringify(t) + '\\n' +
  'description: ' + JSON.stringify(desc) + '\\n' +
  'date: ' + date + '\\n' +
  (source ? 'source: ' + JSON.stringify(source) + '\\n' : '') +
  'affects: ' + JSON.stringify(affects) + '\\n' +
  'made_with: ["n8n", "ai"]\\n' +
  '---\\n\\n' + text + '\\n';
const b64 = (t) => Buffer.from(t, 'utf8').toString('base64');
// Tags on the website: who it affects (same list as the site's content.config.ts), and what worked on it.
const AFFECTS = ['shops', 'gas_stations', 'garages', 'distributors', 'all'];
let affects = (Array.isArray(d.affects) ? d.affects : []).filter((a) => AFFECTS.includes(a));
if (!affects.length || affects.includes('all')) affects = ['all'];
affects = [...new Set(affects)];

const checks = (body.match(/\\[CHECK:[^\\]]*\\]/g) ?? []).length;
const linkedin = clean(d.linkedin).replace('LINK', url + '?utm_source=linkedin&utm_medium=social&utm_campaign=news');
const pr_body = [
  '**This week\\'s news post**, in English and Arabic, drafted by the News Watcher (n8n). Merging publishes it on ' + url + ' and ' + s.site_url + '/ar/news/' + name + '/',
  '',
  pick.kind === 'news' ? 'About: [' + pick.brief.headline + '](' + source + ') · ' + pick.brief.why : 'Evergreen topic: ' + pick.topic,
  '',
  'Before merging:',
  '- [ ] ' + (checks ? 'Check the ' + checks + ' [CHECK: ...] notes against the source and remove the brackets' : 'No [CHECK] notes, still read it once for facts'),
  '- [ ] Read it as a business owner: clear, correct, nothing copied',
  '- [ ] Read the Arabic version (ar/' + name + '.md): same meaning, natural Arabic',
  '- [ ] Check the tags (affects: ' + affects.join(', ') + ') in both files',
  '- [ ] Edit freely in the "Files changed" tab, or close the pull request to skip this week',
  '',
  'LinkedIn version (share after it is live):',
  '',
  '\\u0060\\u0060\\u0060',
  linkedin,
  '\\u0060\\u0060\\u0060',
].join('\\n');

return [{ json: {
  name, title, url, branch: 'news/' + name,
  path: s.news_path + '/' + name + '.md',
  content: b64(file(title, description, body)),
  path_ar: s.news_path + '/ar/' + name + '.md',
  content_ar: b64(file(titleAr, descriptionAr, bodyAr)),
  pr_title: 'News: ' + title,
  pr_body,
  checks,
  topic: pick.topic,
  item_id: pick.item_id,
} }];
`;

export const DIGEST_TEXT = `
// Monday digest: the week's news that matters, and the post draft waiting for review.
const s = $('Settings').first().json;
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const news = $("Week's news").all().map((i) => i.json).filter((r) => r.id);
const lines = news.slice(0, 12).map((r) =>
  '<b>' + r.score + '/10</b> · ' + esc(r.area) + (r.for_clients ? ' · for clients' : '') + ': <a href="' + esc(r.url) + '">' + esc(r.title) + '</a>\\n   ' + esc(r.why));
const pick = $('Pick topic').first().json;
let post;
if (!pick.topic) {
  post = '⚠️ No post this week: no news scored ' + s.post_min_score + '+ and every evergreen topic is used. Add topics in Settings.';
} else {
  // A failed draft stops the run before this node, so Error Alerts reports it instead.
  const f = $('Post file').first().json;
  post = '✍️ <b>This week\\'s post</b>: <a href="' + esc($('Open pull request').first().json.html_url) + '">' + esc(f.title) + '</a>\\n' +
    (f.checks ? f.checks + ' fact(s) marked [CHECK] to verify. ' : '') + 'Review it, then merge to publish.';
}
const text = '📰 <b>Weekly news</b>\\n\\n' + (lines.length ? lines.join('\\n\\n') : 'No news this week that affects our software or clients.') + '\\n\\n' + post;
return [{ json: { text: text.slice(0, 4000) } }];
`;

// ---------- Nodes ----------

const nodes = [
  node('Setup note', 'n8n-nodes-base.stickyNote', 1, [-460, -380], {
    content:
      '## News Watcher\nDaily: tech feeds (.NET, Windows, n8n, AI agents, automation) + Lebanese official news → Gemini scores what affects our software or clients → instant Telegram alert for 8+.\nMonday: digest to Telegram + a post draft as a pull request on the website repo (merge = publish).\n' +
      '1. Run `setup.sql` in Supabase once\n2. **Settings**: Telegram chat ID, searches, topics, repo\n3. Select **Postgres** in the Postgres nodes, the **bot** in the Telegram nodes\n' +
      '4. Gemini nodes: **Header Auth** `x-goog-api-key`\n5. GitHub nodes: **Header Auth** `Authorization` = `Bearer <fine-grained token>` (this repo only: Contents + Pull requests read/write)\n6. Workflow settings > Error workflow: **Error Alerts**, then Publish',
    height: 360,
    width: 520,
  }),
  node('Daily 07:00 news check', 'n8n-nodes-base.scheduleTrigger', 1.2, [-440, 0], { rule: { interval: [{ triggerAtHour: 7 }] } }),
  node('Test news check', 'n8n-nodes-base.manualTrigger', 1, [-440, 160], {}),
  node('Monday 08:00 digest and post', 'n8n-nodes-base.scheduleTrigger', 1.2, [-440, 500], { rule: { interval: [{ field: 'weeks', triggerAtDay: [1], triggerAtHour: 8 }] } }),
  code('Settings', [-220, 200], SETTINGS),
  node('Which trigger?', 'n8n-nodes-base.switch', 3.2, [0, 200], {
    rules: { values: [rule('Daily check', 'Daily 07:00 news check', 'Test news check'), rule('Weekly', 'Monday 08:00 digest and post')] },
    options: {},
  }),

  // Daily check
  code('Fetch news', [220, 0], FETCH_FEEDS),
  pg('Save new items', [440, 0],
    'INSERT INTO news.items (url, title, source, feed, summary, published_at)\nVALUES ($1, $2, $3, $4, $5, $6::timestamptz)\nON CONFLICT (url) DO NOTHING;',
    '={{ [$json.url, $json.title, $json.source, $json.feed, $json.summary, $json.published_at] }}'),
  // Also picks up items a failed run left unscored (3-day window).
  pg('Unscored items', [660, 0],
    "SELECT id, url, title, source, feed, summary FROM news.items\nWHERE score IS NULL AND found_at > now() - interval '3 days'\nORDER BY id\nLIMIT 150;",
    null, { executeOnce: true }),
  code('Scoring prompt', [880, 0], SCORE_PROMPT),
  gemini('Gemini: score', [1100, 0]),
  code('Parse scores', [1320, 0], PARSE_SCORES),
  pg('Save scores', [1540, 0],
    'UPDATE news.items SET score = $2, area = $3, why = $4, for_clients = $5, idea = $6 WHERE id = $1;',
    '={{ [$json.id, $json.score, $json.area, $json.why, $json.for_clients, $json.idea] }}'),
  code('Alert text', [1760, 0], ALERT_TEXT, { executeOnce: true }),
  telegram('Telegram alert', [1980, 0], false),

  // Weekly digest and post
  pg("Week's news", [220, 500],
    "SELECT id, url, title, source, feed, score, area, why, for_clients, idea, used_in_post FROM news.items\nWHERE score >= $1 AND found_at > now() - interval '7 days'\nORDER BY score DESC, id DESC\nLIMIT 15;",
    "={{ [$('Settings').first().json.digest_min_score] }}", { alwaysOutputData: true }),
  pg('Past topics', [440, 500], 'SELECT topic FROM news.drafts;', null, { alwaysOutputData: true, executeOnce: true }),
  code('Pick topic', [660, 500], PICK_TOPIC, { executeOnce: true }),
  node('Has a topic?', 'n8n-nodes-base.if', 2.2, [880, 500], {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
      conditions: [{ id: randomUUID(), leftValue: '={{ $json.topic }}', rightValue: '', operator: { type: 'string', operation: 'notEmpty', singleValue: true } }],
      combinator: 'and',
    },
    options: {},
  }),
  code('Post prompt', [1100, 400], POST_PROMPT),
  gemini('Gemini: write post', [1320, 400]),
  code('Post file', [1540, 400], POST_FILE),
  github('Get main branch', [1760, 400], 'GET', "'/git/ref/heads/' + $('Settings').first().json.github_base"),
  github('Create branch', [1980, 400], 'POST', "'/git/refs'", "{ ref: 'refs/heads/' + $('Post file').first().json.branch, sha: $json.object.sha }"),
  github('Add post file', [2200, 400], 'PUT', "'/contents/' + $('Post file').first().json.path",
    "{ message: 'News draft: ' + $('Post file').first().json.title, content: $('Post file').first().json.content, branch: $('Post file').first().json.branch }"),
  github('Add Arabic file', [2310, 400], 'PUT', "'/contents/' + $('Post file').first().json.path_ar",
    "{ message: 'News draft (Arabic): ' + $('Post file').first().json.title, content: $('Post file').first().json.content_ar, branch: $('Post file').first().json.branch }"),
  github('Open pull request', [2420, 400], 'POST', "'/pulls'",
    "{ title: $('Post file').first().json.pr_title, body: $('Post file').first().json.pr_body, head: $('Post file').first().json.branch, base: $('Settings').first().json.github_base }"),
  pg('Record draft', [2640, 400],
    'WITH d AS (\n  INSERT INTO news.drafts (topic, item_id, title, pr_url)\n  VALUES ($1, NULLIF($2::bigint, 0), $3, $4)\n  RETURNING item_id\n)\nUPDATE news.items SET used_in_post = now() WHERE id = (SELECT item_id FROM d);',
    "={{ [$('Post file').first().json.topic, $('Post file').first().json.item_id, $('Post file').first().json.title, $json.html_url] }}",
    { alwaysOutputData: true }),
  code('Digest text', [2860, 500], DIGEST_TEXT, { executeOnce: true }),
  telegram('Telegram digest', [3080, 500], true),
];

const to = (...names) => ({ main: [names.map((n) => ({ node: n, type: 'main', index: 0 }))] });
const connections = {
  'Daily 07:00 news check': to('Settings'),
  'Test news check': to('Settings'),
  'Monday 08:00 digest and post': to('Settings'),
  Settings: to('Which trigger?'),
  'Which trigger?': { main: [[{ node: 'Fetch news', type: 'main', index: 0 }], [{ node: "Week's news", type: 'main', index: 0 }]] },
  'Fetch news': to('Save new items'),
  'Save new items': to('Unscored items'),
  'Unscored items': to('Scoring prompt'),
  'Scoring prompt': to('Gemini: score'),
  'Gemini: score': to('Parse scores'),
  'Parse scores': to('Save scores'),
  'Save scores': to('Alert text'),
  'Alert text': to('Telegram alert'),
  "Week's news": to('Past topics'),
  'Past topics': to('Pick topic'),
  'Pick topic': to('Has a topic?'),
  'Has a topic?': { main: [[{ node: 'Post prompt', type: 'main', index: 0 }], [{ node: 'Digest text', type: 'main', index: 0 }]] },
  'Post prompt': to('Gemini: write post'),
  'Gemini: write post': to('Post file'),
  'Post file': to('Get main branch'),
  'Get main branch': to('Create branch'),
  'Create branch': to('Add post file'),
  'Add post file': to('Add Arabic file'),
  'Add Arabic file': to('Open pull request'),
  'Open pull request': to('Record draft'),
  'Record draft': to('Digest text'),
  'Digest text': to('Telegram digest'),
};

if (process.argv[1] === new URL(import.meta.url).pathname) {
  writeFileSync(OUT, JSON.stringify({ name: 'News Watcher', nodes, connections, settings: { executionOrder: 'v1', timezone: 'Asia/Dubai' }, pinData: {} }, null, 2) + '\n');
  console.log(`wrote ${OUT} (${nodes.length} nodes)`);
}
