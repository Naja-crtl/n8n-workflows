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
  }, { retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, onError: 'continueErrorOutput' });
// Fallback when Gemini still fails after its retries ("high demand", rate limit): one OpenRouter request with the
// free models in Settings; OpenRouter moves to the next model when one is busy. Same pattern as the Intake Agent.
const openrouter = (name, position, promptNode) =>
  node(name, 'n8n-nodes-base.httpRequest', 4.2, position, {
    method: 'POST',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    authentication: 'genericCredentialType',
    genericAuthType: 'httpHeaderAuth',
    sendBody: true,
    specifyBody: 'json',
    jsonBody: `={{ JSON.stringify({ models: $('Settings').first().json.openrouter_models, provider: { require_parameters: true }, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: $('${promptNode}').first().json.prompt }] }) }}`,
    options: { timeout: 180000 },
  }, { retryOnFail: true, maxTries: 2, waitBetweenTries: 5000 });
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
    telegram_chat_id: 'YOUR_TELEGRAM_CHAT_ID', // where the news bot writes (your private chat with it, or a group)
    // Only this Telegram user can choose, discuss and publish posts. In a private chat it is the same number as the chat ID.
    // Put it in the "Telegram (news bot)" trigger too (Restrict to User IDs).
    telegram_owner_id: 'YOUR_TELEGRAM_USER_ID',
    post_ideas: 3, // Monday: up to this many news items offered as post topics, plus the next evergreen topic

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
    // On ✅ Publish the LinkedIn text goes to the marketing Worker, which posts it on your LinkedIn profile with this image
    // (the next 15-minute run, at least 5 minutes later) and puts the link to the post in the first comment.
    marketing_worker_url: 'https://nb-marketing-worker.naja-dev.workers.dev',
    linkedin_image: 'https://nb-systems.naja.live/og-news.jpg', // 1200x630, JPEG or PNG
    pages_project: 'nb-systems-site', // Cloudflare Pages project: draft previews at https://<branch>.<project>.pages.dev

    // A fixed model, not the 'gemini-flash-latest' alias: in Dec 2026 the alias pointed to Gemini 3.8 Flash, which
    // answered 503 "high demand" most of the time on the free tier. 3.6 Flash is Stable with a free tier;
    // if it gets busy too, 'gemini-3.5-flash-lite' has a higher daily limit (writes a little less well).
    gemini_model: 'gemini-3.6-flash',
    // Used only when Gemini still fails after 3 tries. Free models that support JSON output, tried in order.
    openrouter_models: ['nvidia/nemotron-3.5-super-vl:free', 'inclusionai/ling-3.2-flash:free', 'baidu/ernie-5.5-flash-preview:free'],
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
const sent = items[0].already_sent ?? []; // headlines of the last 14 days' alerts and digest news (Unscored items)
const prompt = 'You watch the news for NB-Systems, a small Lebanese company that builds and runs business software. What we run, and who we serve:\\n' + areas +
  '\\n\\nFor each item, score 0 to 10 how much it affects us or our clients, so we act on it:\\n' +
  '10: a security flaw or breaking change in something above that we must patch or check now (for example a critical IIS, ASP.NET, Windows or n8n vulnerability), or an official Lebanese change clients must apply now (a new VAT rate, invoice rules, pricing rules).\\n' +
  '7-9: a change coming soon that we must plan for (end of support, a deprecation, a price or free-plan change, a new official decision), or a new feature we could clearly use.\\n' +
  '4-6: useful to know, or a good topic to explain to clients.\\n' +
  '0-3: everything else: general tech news, funding rounds, opinion pieces, other countries, politics, minor releases with nothing that affects us.\\n' +
  'Repeats of the same story: score only the clearest one high, the rest 0-2.\\n' +
  (sent.length ? 'We already received the stories below. Score an item about one of them 0-2, even from another site or with another headline, unless it brings a new action for us (for example a new patch or a new deadline):\\n' +
    JSON.stringify(sent) + '\\n' : '') +
  'Answer with a JSON object {"items": [...]}, one entry per item: {"id": number, "score": number, "area": one of ' + JSON.stringify(Object.keys(s.areas)) +
  ', "why": one short sentence in English: what it affects and what we should do, ' +
  '"for_clients": true if business owners (not developers) should hear about it in a short post on our website, "idea": if for_clients, one sentence with the post idea, else ""}.\\n\\n' +
  JSON.stringify(list);
return [{ json: { prompt, ids: list.map((r) => r.id) } }];
`;

export const PARSE_SCORES = `
// Gemini's answer -> one item per scored headline. Unknown ids and bad scores are dropped.
const ids = new Set($('Scoring prompt').first().json.ids);
// Gemini puts the answer in candidates, OpenRouter (the fallback) in choices.
const raw = $json.candidates ? ($json.candidates[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('')
  : $json.choices?.[0]?.message?.content ?? '';
const text = String(raw).replace(/^\\s*\u0060\u0060\u0060(json)?|\u0060\u0060\u0060\\s*$/g, '').trim();
if (!text) throw new Error('No scores from the model: ' + JSON.stringify($json).slice(0, 300));
let parsed;
try { parsed = JSON.parse(text); } catch (e) { throw new Error('Scores are not JSON: ' + text.slice(0, 300)); }
const rows = Array.isArray(parsed) ? parsed : parsed.items;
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

// Telegram allows 4096 characters of visible text (tags and link addresses do not count). Cutting the HTML anywhere
// can leave a tag open, which Telegram refuses, so whole lines are added while they fit.
const FIT = `
const fit = (head, lines, tail = '') => {
  const visible = (t) => t.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt);/g, '&').length;
  const kept = [];
  for (const l of lines) {
    const more = lines.length - kept.length - 1;
    const next = head + [...kept, l].join('\\n\\n') + (more ? '\\n\\n...and ' + more + ' more' : '') + tail;
    if (visible(next) > 4000) break;
    kept.push(l);
  }
  const left = lines.length - kept.length;
  return head + kept.join('\\n\\n') + (left ? '\\n\\n...and ' + left + ' more' : '') + tail;
};
`;

export const ALERT_TEXT = `
// Instant alert only for high scores, one message per story with a "Write this post" button (callback w:<news id>).
// Nothing to say: no message.
const s = $('Settings').first().json;
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const byId = new Map($('Unscored items').all().map((i) => [Number(i.json.id), i.json]));
const hot = $('Parse scores').all().map((i) => i.json).filter((r) => r.score >= s.alert_score).sort((a, b) => b.score - a.score);
return hot.map((r) => {
  const n = byId.get(r.id) ?? {};
  return { json: { text: '🔔 <b>News that needs action</b>\\n\\n<b>' + r.score + '/10</b> · ' + esc(r.area) +
    '\\n<a href="' + esc(n.url) + '">' + esc(n.title) + '</a>\\n' + esc(r.why), callback: 'w:' + r.id } };
});
`;

export const PICK_TOPIC = `
// The post topic. From Telegram: the news item you tapped (w:<id>) or the next evergreen topic (w:e).
// From the Wednesday auto pick: the best unused news item for clients from post_min_score, else the next evergreen topic.
const s = $('Settings').first().json;
const done = new Set($('Past topics').all().map((i) => i.json.topic).filter(Boolean));
const fromTelegram = $('Read Telegram').isExecuted;
const arg = fromTelegram ? $('Read Telegram').first().json.arg : '';
let item = null;
if (fromTelegram && arg !== 'e') {
  item = $('Chosen item').all().map((i) => i.json).find((r) => r.id) ?? null;
  if (!item) return [{ json: { topic: null, reason: 'That news item was not found.' } }];
  if (done.has('news:' + item.id)) return [{ json: { topic: null, reason: 'A post about this one was already written. Reply to its draft to change it.' } }];
} else if (!fromTelegram) {
  const news = $("Week's news").all().map((i) => i.json).filter((r) => r.id);
  item = news.find((r) => r.score >= s.post_min_score && r.for_clients && !done.has('news:' + r.id)) ?? null;
}
if (item) {
  return [{ json: { topic: 'news:' + item.id, item_id: Number(item.id), kind: 'news', brief: {
    headline: item.title, source: item.source, url: item.url, why: item.why, idea: item.idea, summary: item.summary ?? '',
  } } }];
}
const topic = s.evergreen.find((t) => !done.has(t));
return [{ json: topic ? { topic, item_id: 0, kind: 'evergreen', brief: { topic } }
  : { topic: null, reason: 'No post: every evergreen topic is used. Add topics in Settings.' } }];
`;

// The post's rules, shared by the first draft and every change from the chat.
const POST_RULES = `
const AFFECTS = ['shops', 'gas_stations', 'garages', 'distributors', 'all']; // the website's tags (content.config.ts)
const RULES = 'Rules: team voice ("we"), never a personal name. Plain, friendly English for busy owners, not developers: no jargon, short sentences, 350 to 600 words. ' +
  'Use ## subheadings and short lists where they help. No title heading in the body. No em dashes, no hype words, no emojis. ' +
  'At the end, one or two sentences on how we or our software help with this, not salesy, and invite them to try the free demo on our website. ' +
  'The Arabic version: plain Modern Standard Arabic, the same meaning, headings and lists; product, company and software names stay in Latin letters ' +
  '(NB-Systems, Ghalleh, Windows, Wi-Fi, WhatsApp); keep any [CHECK: ...] notes, in English.';
const POST_JSON = '"title": at most 70 characters, "description": one sentence, at most 155 characters, "body": the post in Markdown, ' +
  '"title_ar", "description_ar", "body_ar": the Arabic version of each, ' +
  '"affects": the businesses it matters to, an array of ' + JSON.stringify(AFFECTS) + ' ("all" alone if it matters to every business)';
`;

// Reading the model's answer and turning a post into the website's two Markdown files.
const POST_LIB = `
// Gemini puts the answer in candidates, OpenRouter (the fallback) in choices.
const answerJson = (r, what) => {
  const raw = r.candidates ? (r.candidates[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('')
    : r.choices?.[0]?.message?.content ?? '';
  const text = String(raw).replace(/^\\s*\\u0060\\u0060\\u0060(json)?|\\u0060\\u0060\\u0060\\s*$/g, '').trim();
  if (!text) throw new Error('The model gave no ' + what + ': ' + JSON.stringify(r).slice(0, 300));
  try { return JSON.parse(text); } catch (e) { throw new Error('The ' + what + ' is not JSON: ' + text.slice(0, 300)); }
};
// The model that answered: Gemini says it in modelVersion, OpenRouter in model (without the ":free" suffix).
const modelOf = (r) => String(r.modelVersion ?? r.model ?? 'unknown').replace(/:free$/, '');
// House style: no em or en dashes.
const clean = (t) => String(t ?? '').replace(/\\s*[\\u2014\\u2013]\\s*/g, ', ').trim();
/** The post's fields, checked. Throws if a part is missing, so a broken draft never reaches GitHub. */
const postParts = (d) => {
  const AFFECTS = ['shops', 'gas_stations', 'garages', 'distributors', 'all'];
  let affects = (Array.isArray(d.affects) ? d.affects : []).filter((a) => AFFECTS.includes(a));
  if (!affects.length || affects.includes('all')) affects = ['all'];
  const p = {
    title: clean(d.title).slice(0, 90),
    description: clean(d.description).slice(0, 200),
    body: clean(d.body).replace(/^#\\s.*\\n+/, ''), // the page shows the title already
    title_ar: clean(d.title_ar).slice(0, 120),
    description_ar: clean(d.description_ar).slice(0, 200),
    body_ar: clean(d.body_ar).replace(/^#\\s.*\\n+/, ''),
    affects: [...new Set(affects)],
  };
  if (!p.title || !p.description || p.body.length < 400) throw new Error('The post is incomplete: ' + JSON.stringify(d).slice(0, 300));
  if (!p.title_ar || !p.description_ar || p.body_ar.length < 300) throw new Error('The Arabic version is incomplete: ' + JSON.stringify(d).slice(0, 300));
  return p;
};
/** One language's Markdown file, as src/content/news/ expects it. */
const postFile = (p, lang, date, source) => '---\\n' +
  'title: ' + JSON.stringify(lang === 'ar' ? p.title_ar : p.title) + '\\n' +
  'description: ' + JSON.stringify(lang === 'ar' ? p.description_ar : p.description) + '\\n' +
  'date: ' + date + '\\n' +
  (source ? 'source: ' + JSON.stringify(source) + '\\n' : '') +
  'affects: ' + JSON.stringify(p.affects) + '\\n' +
  'made_with: ["n8n", "ai"]\\n' +
  '---\\n\\n' + (lang === 'ar' ? p.body_ar : p.body) + '\\n';
/** The front matter and body of a stored file, back into the post's fields. */
const readFile = (md) => {
  const m = String(md ?? '').match(/^---\\n([\\s\\S]*?)\\n---\\n\\n?([\\s\\S]*)$/);
  const fm = Object.fromEntries((m?.[1] ?? '').split('\\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
  const val = (k) => { try { return JSON.parse(fm[k]); } catch (e) { return fm[k]; } };
  return { title: val('title'), description: val('description'), date: fm.date, source: val('source') ?? null, affects: val('affects'), body: (m?.[2] ?? '').trim() };
};
const b64 = (t) => Buffer.from(t, 'utf8').toString('base64');
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const checksIn = (t) => (String(t).match(/\\[CHECK:[^\\]]*\\]/g) ?? []).length;
/** The preview of a branch on Cloudflare Pages (branch names here are already valid preview aliases). */
const previews = (s, branch, name) => {
  const base = 'https://' + branch + '.' + s.pages_project + '.pages.dev';
  return '👀 Preview (ready about a minute after each change): <a href="' + base + '/news/' + name + '/">English</a> | <a href="' + base + '/ar/news/' + name + '/">العربية</a>';
};
`;

export const POST_PROMPT = `
${POST_RULES}
const s = $('Settings').first().json;
const pick = $('Pick topic').first().json;
const b = pick.brief;
const subject = pick.kind === 'news'
  ? 'Explain this news to our readers: "' + b.headline + '" (' + b.source + '). Why it matters: ' + b.why + ' Post idea: ' + b.idea + '\\n' +
    (b.summary ? 'What the source says (first lines only): ' + b.summary + '\\n' : '') +
    'You only know the headline' + (b.summary ? ' and these lines' : '') + '. Do not invent numbers, dates, rates, versions or rules. Every fact you are not sure of goes in [CHECK: ...] so the editor verifies it against the source before publishing. ' +
    'Explain what it means in practice for a small business and what the owner should do. Never copy text from the article.'
  : 'Write a practical, evergreen post on this topic: "' + b.topic + '". Use real situations from small businesses in Lebanon (power cuts, dollars and lira, customers on credit). ' +
    'Do not invent statistics; anything that needs a real number goes in [CHECK: ...].';
const prompt = 'You write the news section of the website of NB-Systems, a Lebanese company that builds business software for ' + s.areas.clients + '.\\n\\n' + subject + '\\n\\n' +
  RULES + '\\n' +
  'Also write a LinkedIn version: 3 to 5 short lines in first person plural, ending with a line saying the full post is in the first comment (the link goes there, not in the text), at most 3 hashtags.\\n' +
  'Answer with JSON: {"slug": lowercase English words joined by hyphens, at most 6 words, ' + POST_JSON + ', "linkedin": the LinkedIn text in English}.';
return [{ json: { ...pick, prompt } }];
`;

export const POST_FILE = `
// The model's first draft -> both Markdown files, the branch and the pull request text.
${POST_LIB}
const s = $('Settings').first().json;
const pick = $('Pick topic').first().json;
const d = answerJson($json, 'post');
const p = postParts(d);
const slugOf = (t) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').split('-').slice(0, 8).join('-');
const slug = /^[a-z0-9]+(-[a-z0-9]+){0,7}$/.test(d.slug ?? '') ? d.slug : slugOf(p.title);
const now = DateTime.now(); // workflow time zone
const date = now.toFormat('yyyy-MM-dd');
const name = date + '-' + (slug || 'post');
// Lowercase letters, digits and hyphens, under 28 characters: Cloudflare Pages uses it as is for the preview address.
const branch = 'news-' + now.toFormat('yyyyMMdd') + '-' + Math.random().toString(36).slice(2, 6);
const url = s.site_url + '/news/' + name + '/';
const source = pick.kind === 'news' ? pick.brief.url : null;
const models = [modelOf($json)];
const md = postFile(p, 'en', date, source);
const md_ar = postFile(p, 'ar', date, source);
const checks = checksIn(p.body);
const linkedin = clean(d.linkedin);
const pr_body = [
  '**News post draft**, in English and Arabic, from the News Watcher (n8n). Review and publish it from Telegram (✅ Publish), or merge here.',
  '',
  pick.kind === 'news' ? 'About: [' + pick.brief.headline + '](' + source + ') · ' + pick.brief.why : 'Evergreen topic: ' + pick.topic,
  '',
  '- ' + (checks ? checks + ' fact(s) marked [CHECK: ...] to verify against the source' : 'No [CHECK] notes, still read it once for facts'),
  '- Tags: ' + p.affects.join(', '),
  '- Written by: ' + models.join(', '),
  '- Live after publishing: ' + url + ' and ' + s.site_url + '/ar/news/' + name + '/',
  '',
  'LinkedIn post (goes out on your profile when you publish, with the link as the first comment):',
  '',
  '\\u0060\\u0060\\u0060',
  linkedin,
  '\\u0060\\u0060\\u0060',
].join('\\n');
return [{ json: {
  name, title: p.title, url, branch, affects: p.affects, source, checks, linkedin, md, md_ar, models,
  path: s.news_path + '/' + name + '.md',
  content: b64(md),
  path_ar: s.news_path + '/ar/' + name + '.md',
  content_ar: b64(md_ar),
  pr_title: 'News: ' + p.title,
  pr_body,
  topic: pick.topic,
  item_id: pick.item_id,
} }];
`;

export const DRAFT_MESSAGE = `
// The new draft in Telegram: what it is, the previews, and the buttons (in the Telegram node).
${POST_LIB}
const s = $('Settings').first().json;
const f = $('Post file').first().json;
const host = f.source ? f.source.replace(/^https?:\\/\\/(www\\.)?/, '').split('/')[0] : 'NB-Systems'; // no URL in n8n's Code node
const text = '✍️ <b>New post draft</b>: ' + esc(f.title) + '\\n' +
  'Affects: ' + esc(f.affects.join(', ')) + ' · Source: ' + esc(host) + (f.checks ? ' · <b>' + f.checks + ' fact(s) marked [CHECK]</b>' : '') + '\\n\\n' +
  'Written by: ' + esc(f.models.join(', ')) + '\\n\\n' +
  previews(s, f.branch, f.name) + '\\n\\n' +
  '💬 Reply to this message to ask about the post or to change it.';
// By name, not $json: whatever node comes just before, the buttons must carry the draft's id.
const draft_id = Number($('Record draft').first().json.id);
if (!draft_id) throw new Error('Record draft saved no row, so the buttons would not work.');
return [{ json: { text, draft_id } }];
`;

export const DIGEST_TEXT = `
// Monday digest: the week's news that affects our software or clients. Post ideas follow as separate messages with a button.
${FIT}
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const news = $('Digest news').all().map((i) => i.json).filter((r) => r.id);
const lines = news.slice(0, 12).map((r) =>
  '<b>' + r.score + '/10</b> · ' + esc(r.area) + (r.for_clients ? ' · for clients' : '') + ': <a href="' + esc(r.url) + '">' + esc(r.title) + '</a>\\n   ' + esc(r.why));
const tail = '\\n\\n💡 Post ideas below: tap ✍️ under one to get a draft. If you pick none, one is chosen on Wednesday evening.';
const text = lines.length ? fit('📰 <b>Weekly news</b>\\n\\n', lines, tail) : '📰 <b>Weekly news</b>\\n\\nNo news this week that affects our software or clients.' + tail;
return [{ json: { text } }];
`;

export const POST_IDEAS = `
// One message per post idea, each with a "Write this post" button (callback w:<news id>, or w:e for the next evergreen topic).
const s = $('Settings').first().json;
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const done = new Set($('Digest past topics').all().map((i) => i.json.topic).filter(Boolean));
const ideas = $('Digest news').all().map((i) => i.json)
  .filter((r) => r.id && r.for_clients && !done.has('news:' + r.id))
  .slice(0, s.post_ideas)
  .map((r) => ({ json: { text: '💡 <b>' + esc(r.title) + '</b>\\n' + esc(r.idea || r.why), callback: 'w:' + r.id } }));
const topic = s.evergreen.find((t) => !done.has(t));
if (topic) ideas.push({ json: { text: '💡 Or a general topic: <b>' + esc(topic) + '</b>', callback: 'w:e' } });
return ideas;
`;

export const READ_TELEGRAM = `
// A button tap or a message from the news bot. Only telegram_owner_id counts (the trigger also restricts it).
const s = $('Settings').first().json;
const u = $('Telegram (news bot)').first().json;
const cb = u.callback_query;
const msg = u.message;
if (String((cb ?? msg)?.from?.id ?? '') !== String(s.telegram_owner_id)) return [];
if (cb) {
  const [kind, arg = ''] = String(cb.data ?? '').split(':');
  return [{ json: { action: { w: 'write', p: 'publish', s: 'skip' }[kind] ?? 'help', arg, query_id: cb.id } }];
}
const text = String(msg?.text ?? '').trim();
if (!text || text.startsWith('/')) return [{ json: { action: 'help', arg: '', query_id: '' } }];
return [{ json: { action: 'chat', arg: '', query_id: '', text: text.slice(0, 2000), reply_to: Number(msg.reply_to_message?.message_id ?? 0) } }];
`;

export const HELP_TEXT = `
return [{ json: { text: 'I write the news posts for the website.\\n\\n' +
  '1. On Mondays I send post ideas: tap ✍️ under one and I write a draft.\\n' +
  '2. Reply to the draft to ask about it or change it, as often as you like.\\n' +
  '3. Tap ✅ Publish when it is right, or ❌ Skip.' } }];
`;

export const NO_TOPIC_TEXT = `
// No topic left, or (no reason) the topic is already reserved by another tap that is writing it.
return [{ json: { text: $json.reason ? '⚠️ ' + $json.reason
  : '⏳ This post is already being written: the draft is on its way. If nothing arrives within 15 minutes, tap ✍️ again.' } }];
`;

export const CHECK_DRAFT = `
// Publish or skip: only an open draft can be changed. next: merge, close or reply.
const r = $json;
const action = $('Read Telegram').first().json.action;
if (!r.id) return [{ json: { next: 'reply', text: 'That draft was not found.' } }];
if (r.status !== 'open') return [{ json: { next: 'reply', text: 'This draft is already ' + r.status + '.' } }];
return [{ json: { ...r, next: action === 'publish' ? 'merge' : 'close' } }];
`;

export const PUBLISHED_TEXT = `
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const s = $('Settings').first().json;
const d = $('Check draft').first().json;
const q = $('Queue LinkedIn post').isExecuted ? $('Queue LinkedIn post').first().json : {};
const linkedin = !d.linkedin ? ''
  : q.ok ? '\\n\\n📣 LinkedIn: queued, on your profile within about 20 minutes, link in the first comment.'
  : '\\n\\n⚠️ LinkedIn post failed: ' + esc(q.error?.message ?? q.error ?? 'no answer from the marketing Worker') + '\\nPost it by hand:\\n<code>' + esc(d.linkedin) + '</code>';
return [{ json: { text: '✅ <b>Published</b>: ' + esc(d.title) + '\\n' +
  'Live in about a minute: <a href="' + s.site_url + '/news/' + d.name + '/">English</a> | <a href="' + s.site_url + '/ar/news/' + d.name + '/">العربية</a>' +
  linkedin } }];
`;

export const LINKEDIN_POST = `
// The marketing Worker's post (see Marketing/nb-marketing-worker): LinkedIn only, the fixed image, the link as the first comment.
const s = $('Settings').first().json;
const d = $('Check draft').first().json;
const post = {
  id: ('news-' + d.name).slice(0, 64).replace(/-+$/, ''),
  type: 'image',
  platforms: ['linkedin'],
  caption: d.linkedin || d.title,
  hashtags: [],
  link: s.site_url + '/news/' + d.name + '/',
  scheduled_at: new Date(Date.now() + 6 * 60 * 1000).toISOString(), // the Worker wants at least 5 minutes ahead
};
return [{ json: { post: JSON.stringify(post) } }];
`;

export const SKIPPED_TEXT = `
return [{ json: { text: '❌ Skipped: ' + $('Check draft').first().json.title + '. The topic is free again.' } }];
`;

export const CHAT_PROMPT = `
// Your message, the draft, the news it is about and the conversation so far, for the model that wrote the post.
${POST_RULES}
const d = $json;
const msg = $('Read Telegram').first().json.text;
const history = (Array.isArray(d.messages) ? d.messages : []).slice(-20)
  .map((m) => (m.role === 'editor' ? 'Editor: ' : 'You: ') + m.text).join('\\n');
const about = d.item_title
  ? 'The news it is about: "' + d.item_title + '" (' + (d.item_url ?? '') + '). Why it matters: ' + (d.item_why ?? '') + (d.item_summary ? ' First lines of the source: ' + d.item_summary : '') +
    '\\nYou only know the headline' + (d.item_summary ? ' and these lines' : '') + ', not the full article: say so if asked about details, and never make them up.'
  : 'It is an evergreen post, not about a news item.';
const prompt = 'You wrote this draft for the news section of the NB-Systems website (a Lebanese company that builds business software for small businesses). ' +
  'The editor, the owner of NB-Systems, talks to you about it in Telegram.\\n\\n' + about + '\\n\\n' +
  'English file:\\n' + d.md_en + '\\n\\nArabic file:\\n' + d.md_ar + '\\n\\n' +
  (history ? 'The conversation so far:\\n' + history + '\\n\\n' : '') +
  'The editor now says: ' + msg + '\\n\\n' +
  'If it is a question, answer it briefly and honestly. If they ask for a change (or agree to one you suggested), make it in both languages and keep everything else as it is. ' +
  RULES + '\\n' +
  'Answer with JSON: {"reply": your answer to the editor in their language, short, plain text, "changed": true or false' +
  ', and only if changed the whole updated post: ' + POST_JSON + '}.';
return [{ json: { prompt, draft_id: Number(d.id) } }];
`;

export const CHAT_RESULT = `
// The model's answer: a reply, and if it changed the post, both files again (same names, so the pull request just updates).
${POST_LIB}
const s = $('Settings').first().json;
const d = $('Draft for chat').first().json;
const a = answerJson($json, 'answer');
const reply = clean(a.reply).slice(0, 3000) || 'Done.';
const msg = $('Read Telegram').first().json.text;
const model = modelOf($json);
const out = { draft_id: Number(d.id), reply, model, changed: a.changed === true, messages: JSON.stringify([{ role: 'editor', text: msg }, { role: 'writer', text: reply, model }]) };
let p = null;
if (out.changed) {
  try { p = postParts(a); } catch (e) {
    out.changed = false;
    out.reply += ' (I could not apply the change: my new version was incomplete. Please ask again.)';
  }
}
if (out.changed) {
  const old = readFile(d.md_en);
  out.models = JSON.stringify([...new Set([...(d.models ?? []), model])]); // every model that wrote a version (news.drafts.models)
  out.md = postFile(p, 'en', old.date, old.source);
  out.md_ar = postFile(p, 'ar', old.date, old.source);
  out.content = b64(out.md);
  out.content_ar = b64(out.md_ar);
  out.title = p.title;
  out.checks = checksIn(p.body);
}
out.path = s.news_path + '/' + d.name + '.md';
out.path_ar = s.news_path + '/ar/' + d.name + '.md';
return [{ json: out }];
`;

export const FULL_POST = `
// The whole post in Telegram, English then Arabic, before the message with the buttons: the new draft, or the new version after a change.
${POST_LIB}
const chat = $('Chat result').isExecuted;
const f = chat ? $('Chat result').first().json : $('Post file').first().json;
if (chat && !f.changed) return [];
const inline = (t) => esc(t)
  .replace(/\\[CHECK:[^\\]]*\\]/g, (c) => '⚠️ <b>' + c + '</b>')
  .replace(/\\*\\*([^*]+)\\*\\*/g, '<b>$1</b>')
  .replace(/\\[([^\\]]+)\\]\\((https?:[^\\s)"]+)\\)/g, '<a href="$2">$1</a>');
const line = (l) => {
  const h = l.match(/^#+\\s+(.*)$/);
  return h ? '<b>' + esc(h[1].replace(/\\*\\*/g, '')) + '</b>' : inline(l.replace(/^\\s*[*-]\\s+/, '• '));
};
// Telegram takes 4096 visible characters a message: split between paragraphs, so no tag is ever cut.
const chunks = (flag, p) => {
  const out = [];
  let cur = flag + ' <b>' + esc(p.title) + '</b>\\n<i>' + esc(p.description) + '</i>';
  for (const para of p.body.split(/\\n\\s*\\n/)) {
    const html = para.split('\\n').map(line).join('\\n');
    if (cur.length + html.length > 3800) { out.push(cur); cur = html; } else cur += '\\n\\n' + html;
  }
  return [...out, cur];
};
return [...chunks('🇬🇧', readFile(f.md)), ...chunks('🇱🇧', readFile(f.md_ar))].map((text) => ({ json: { text } }));
`;

export const CHAT_REPLY = `
// The model's reply in Telegram, with the previews when the post changed, and the buttons (in the Telegram node).
${POST_LIB}
const s = $('Settings').first().json;
const d = $('Draft for chat').first().json;
const r = $('Chat result').first().json;
const text = esc(String(r.reply).slice(0, 3500)) + '\\n<i>' + esc(r.model) + '</i>' + (r.changed
  ? '\\n\\n✏️ <b>Draft updated</b>' + (r.checks ? ' · ' + r.checks + ' fact(s) marked [CHECK]' : '') + '\\n' + previews(s, d.branch, d.name)
  : '');
return [{ json: { text, draft_id: r.draft_id } }];
`;

export const NO_DRAFT_TEXT = `
return [{ json: { text: 'No draft is open. Tap ✍️ under a post idea first (they come with the Monday digest).' } }];
`;

// ---------- Nodes ----------

const tgSend = (name, position, extra = {}) =>
  node(name, 'n8n-nodes-base.telegram', 1.2, position, {
    chatId: "={{ $('Settings').first().json.telegram_chat_id }}",
    text: '={{ $json.text }}',
    additionalFields: { appendAttribution: false, parse_mode: 'HTML', disable_web_page_preview: true },
    ...extra,
  });
const buttons = (list) => ({ replyMarkup: 'inlineKeyboard', inlineKeyboard: { rows: [{ row: { buttons: list.map(([text, data]) => ({ text, additionalFields: { callback_data: data } })) } }] } });
const draftButtons = buttons([['✅ Publish', "={{ 'p:' + $json.draft_id }}"], ['❌ Skip', "={{ 's:' + $json.draft_id }}"]]);
const ifSet = (name, position, left) =>
  node(name, 'n8n-nodes-base.if', 2.2, position, {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
      conditions: [{ id: randomUUID(), leftValue: left, rightValue: '', operator: { type: 'string', operation: 'notEmpty', singleValue: true } }],
      combinator: 'and',
    },
    options: {},
  });
const ifTrue = (name, position, left) =>
  node(name, 'n8n-nodes-base.if', 2.2, position, {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
      conditions: [{ id: randomUUID(), leftValue: left, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
      combinator: 'and',
    },
    options: {},
  });
const switchOn = (name, position, value, keys) =>
  node(name, 'n8n-nodes-base.switch', 3.2, position, {
    rules: {
      values: keys.map((k) => ({
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
          conditions: [{ id: randomUUID(), leftValue: value, rightValue: k, operator: { type: 'string', operation: 'equals' } }],
          combinator: 'and',
        },
        renameOutput: true,
        outputKey: k,
      })),
    },
    options: {},
  });
const DRAFT_COLS = 'd.id, d.topic, d.item_id, d.title, d.pr_number, d.branch, d.name, d.md_en, d.md_ar, d.sha_en, d.sha_ar, d.linkedin, d.status, d.messages, d.tg_message_id, d.models';

const nodes = [
  node('Setup note', 'n8n-nodes-base.stickyNote', 1, [-460, -420], {
    content:
      '## News Watcher\nDaily: tech feeds + Lebanese official news → Gemini scores what affects our software or clients → Telegram alert for 8+.\n' +
      'Monday: digest + post ideas with a ✍️ button. Tap one → draft (EN + AR) as a pull request → chat about it in Telegram → ✅ Publish merges it. Nothing picked by Wednesday 20:00 → one is chosen.\n' +
      '1. Run `setup.sql` in Supabase\n2. **Settings**: chat ID, your user ID, feeds, topics\n3. **Telegram (news bot)**: news bot credential, your user ID in Restrict to User IDs\n' +
      '4. Credentials: Postgres, news bot (Telegram nodes), Gemini and OpenRouter Header Auth, GitHub Header Auth\n5. Workflow settings > Error workflow: **Error Alerts**, then Publish (the Telegram trigger needs it)',
    height: 400,
    width: 560,
  }),
  node('Daily 07:00 news check', 'n8n-nodes-base.scheduleTrigger', 1.2, [-440, 0], { rule: { interval: [{ triggerAtHour: 7 }] } }),
  node('Test news check', 'n8n-nodes-base.manualTrigger', 1, [-440, 160], {}),
  node('Monday 08:00 digest', 'n8n-nodes-base.scheduleTrigger', 1.2, [-440, 500], { rule: { interval: [{ field: 'weeks', triggerAtDay: [1], triggerAtHour: 8 }] } }),
  node('Wednesday 20:00 auto pick', 'n8n-nodes-base.scheduleTrigger', 1.2, [-440, 800], { rule: { interval: [{ field: 'weeks', triggerAtDay: [3], triggerAtHour: 20 }] } }),
  node('Telegram (news bot)', 'n8n-nodes-base.telegramTrigger', 1.5, [-440, 1200], {
    updates: ['message', 'callback_query'],
    additionalFields: { userIds: 'YOUR_TELEGRAM_USER_ID' },
  }),
  code('Settings', [-220, 400], SETTINGS),
  node('Which trigger?', 'n8n-nodes-base.switch', 3.2, [0, 400], {
    rules: { values: [
      rule('Daily check', 'Daily 07:00 news check', 'Test news check'),
      rule('Monday digest', 'Monday 08:00 digest'),
      rule('Auto pick', 'Wednesday 20:00 auto pick'),
      rule('Telegram', 'Telegram (news bot)'),
    ] },
    options: {},
  }),

  // Daily check
  code('Fetch news', [220, 0], FETCH_FEEDS),
  pg('Save new items', [440, 0],
    'INSERT INTO news.items (url, title, source, feed, summary, published_at)\nVALUES ($1, $2, $3, $4, $5, $6::timestamptz)\nON CONFLICT (url) DO NOTHING;',
    '={{ [$json.url, $json.title, $json.source, $json.feed, $json.summary, $json.published_at] }}'),
  // Also picks up items a failed run left unscored (3-day window). The same headline under another link is left out;
  // already_sent lets the model spot the same story under another headline.
  pg('Unscored items', [660, 0],
    "SELECT id, url, title, source, feed, summary,\n  (SELECT json_agg(o.title) FROM news.items o WHERE o.score >= $1 AND o.found_at > now() - interval '14 days') AS already_sent\n" +
    "FROM news.items i\nWHERE score IS NULL AND found_at > now() - interval '3 days'\n" +
    "  AND NOT EXISTS (SELECT 1 FROM news.items o WHERE o.score IS NOT NULL AND lower(o.title) = lower(i.title) AND o.found_at > now() - interval '30 days')\nORDER BY id\nLIMIT 150;",
    "={{ [$('Settings').first().json.digest_min_score] }}", { executeOnce: true }),
  code('Scoring prompt', [880, 0], SCORE_PROMPT),
  gemini('Gemini: score', [1100, 0]),
  openrouter('Fallback: score (OpenRouter)', [1100, 180], 'Scoring prompt'),
  code('Parse scores', [1320, 0], PARSE_SCORES),
  pg('Save scores', [1540, 0],
    'UPDATE news.items SET score = $2, area = $3, why = $4, for_clients = $5, idea = $6 WHERE id = $1;',
    '={{ [$json.id, $json.score, $json.area, $json.why, $json.for_clients, $json.idea] }}'),
  code('Alert text', [1760, 0], ALERT_TEXT, { executeOnce: true }),
  tgSend('Telegram alert', [1980, 0], buttons([['✍️ Write this post', '={{ $json.callback }}']])),

  // Monday: digest, then one message per post idea with a button. Stories already sent as an alert are left out.
  pg('Digest news', [220, 500],
    "SELECT id, url, title, source, feed, score, area, why, for_clients, idea FROM news.items\nWHERE score >= $1 AND score < $2 AND found_at > now() - interval '7 days' AND used_in_post IS NULL\nORDER BY score DESC, id DESC\nLIMIT 15;",
    "={{ [$('Settings').first().json.digest_min_score, $('Settings').first().json.alert_score] }}", { alwaysOutputData: true }),
  pg('Digest past topics', [440, 500], "SELECT topic FROM news.drafts WHERE status <> 'skipped'\n  AND NOT (status = 'writing' AND created_at < now() - interval '15 minutes');", null, { alwaysOutputData: true, executeOnce: true }),
  code('Digest text', [660, 500], DIGEST_TEXT, { executeOnce: true }),
  telegram('Telegram digest', [880, 500], true),
  code('Post ideas', [1100, 500], POST_IDEAS, { executeOnce: true }),
  tgSend('Telegram post idea', [1320, 500], buttons([['✍️ Write this post', '={{ $json.callback }}']])),

  // Wednesday: if no draft was made this week, pick one
  pg('Drafts this week', [220, 800], "SELECT count(*)::int AS n FROM news.drafts WHERE created_at >= date_trunc('week', now());"),
  node('None yet?', 'n8n-nodes-base.if', 2.2, [440, 800], {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
      conditions: [{ id: randomUUID(), leftValue: '={{ $json.n }}', rightValue: 0, operator: { type: 'number', operation: 'equals' } }],
      combinator: 'and',
    },
    options: {},
  }),
  pg("Week's news", [660, 800],
    "SELECT id, url, title, source, feed, summary, score, area, why, for_clients, idea, used_in_post FROM news.items\nWHERE score >= $1 AND found_at > now() - interval '7 days'\nORDER BY score DESC, id DESC\nLIMIT 15;",
    "={{ [$('Settings').first().json.digest_min_score] }}", { alwaysOutputData: true }),

  // Telegram: a button or a message
  code('Read Telegram', [220, 1200], READ_TELEGRAM),
  ifSet('From a button?', [440, 1200], '={{ $json.query_id }}'),
  node('Answer button', 'n8n-nodes-base.telegram', 1.2, [660, 1100], {
    resource: 'callback',
    operation: 'answerQuery',
    queryId: "={{ $('Read Telegram').first().json.query_id }}",
    additionalFields: { text: 'On it…' },
  }),
  switchOn('What to do?', [880, 1200], "={{ $('Read Telegram').first().json.action }}", ['write', 'publish', 'skip', 'chat', 'help']),

  // Write: the chosen topic (also the Wednesday pick) -> draft -> pull request -> Telegram
  pg('Chosen item', [1100, 900],
    "SELECT id, url, title, source, summary, score, area, why, for_clients, idea FROM news.items WHERE id = NULLIF($1, 'e')::bigint;",
    "={{ [$('Read Telegram').first().json.arg] }}", { alwaysOutputData: true }),
  pg('Past topics', [1320, 800], "-- First releases reservations whose run failed (older than 15 minutes), so their topic can be written again.\n" +
    "WITH stale AS (\n  UPDATE news.drafts SET status = 'skipped'\n  WHERE status = 'writing' AND created_at < now() - interval '15 minutes'\n  RETURNING id\n)\n" +
    "SELECT topic FROM news.drafts WHERE status <> 'skipped' AND id NOT IN (SELECT id FROM stale);", null, { alwaysOutputData: true, executeOnce: true }),
  code('Pick topic', [1540, 800], PICK_TOPIC, { executeOnce: true }),
  ifSet('Has a topic?', [1760, 800], '={{ $json.topic }}'),
  code('No topic text', [1980, 980], NO_TOPIC_TEXT),
  // Reserve the topic before writing, so a second tap (or the Wednesday pick at the same moment) does not write it twice.
  // A reservation whose run failed is released after 15 minutes (by Past topics, just before).
  pg('Reserve topic', [1980, 640],
    "INSERT INTO news.drafts (topic, item_id, title, status)\nVALUES ($1, NULLIF($2::bigint, 0), 'Writing...', 'writing')\nON CONFLICT DO NOTHING\nRETURNING id;",
    "={{ [$json.topic, $json.item_id ?? 0] }}", { alwaysOutputData: true }),
  ifSet('Reserved?', [2200, 640], '={{ $json.id }}'),
  code('Post prompt', [1980, 800], POST_PROMPT),
  gemini('Gemini: write post', [2200, 800]),
  openrouter('Fallback: write post (OpenRouter)', [2200, 980], 'Post prompt'),
  code('Post file', [2420, 800], POST_FILE),
  github('Get main branch', [2640, 800], 'GET', "'/git/ref/heads/' + $('Settings').first().json.github_base"),
  github('Create branch', [2860, 800], 'POST', "'/git/refs'", "{ ref: 'refs/heads/' + $('Post file').first().json.branch, sha: $json.object.sha }"),
  github('Add post file', [3080, 800], 'PUT', "'/contents/' + $('Post file').first().json.path",
    "{ message: 'News draft: ' + $('Post file').first().json.title, content: $('Post file').first().json.content, branch: $('Post file').first().json.branch }"),
  github('Add Arabic file', [3300, 800], 'PUT', "'/contents/' + $('Post file').first().json.path_ar",
    "{ message: 'News draft (Arabic): ' + $('Post file').first().json.title, content: $('Post file').first().json.content_ar, branch: $('Post file').first().json.branch }"),
  github('Open pull request', [3520, 800], 'POST', "'/pulls'",
    "{ title: $('Post file').first().json.pr_title, body: $('Post file').first().json.pr_body, head: $('Post file').first().json.branch, base: $('Settings').first().json.github_base }"),
  pg('Record draft', [3740, 800],
    'WITH d AS (\n  UPDATE news.drafts SET status = \'open\', title = $3, pr_url = $4, pr_number = $5, branch = $6, name = $7, md_en = $8, md_ar = $9,\n' +
    '    sha_en = $10, sha_ar = $11, linkedin = $12, models = $13::jsonb, created_at = now()\n' +
    '  WHERE id = $14 AND topic = $1 AND item_id IS NOT DISTINCT FROM NULLIF($2::bigint, 0)\n  RETURNING id, item_id\n),\n' +
    'u AS (UPDATE news.items SET used_in_post = now() WHERE id = (SELECT item_id FROM d))\nSELECT id FROM d;',
    "={{ [$('Post file').first().json.topic, $('Post file').first().json.item_id, $('Post file').first().json.title, $json.html_url, $json.number, $('Post file').first().json.branch, $('Post file').first().json.name, $('Post file').first().json.md, $('Post file').first().json.md_ar, $('Add post file').first().json.content.sha, $('Add Arabic file').first().json.content.sha, $('Post file').first().json.linkedin, JSON.stringify($('Post file').first().json.models), $('Reserve topic').first().json.id] }}"),
  // Above the buttons' branch on the canvas, so n8n runs it first. If it fails, the message with the buttons still goes out.
  code('Full post', [3960, 620], FULL_POST, { onError: 'continueRegularOutput' }),
  { ...tgSend('Telegram full post', [4180, 620]), onError: 'continueRegularOutput' },
  code('Draft message', [3960, 800], DRAFT_MESSAGE),
  tgSend('Telegram draft', [4180, 1000], draftButtons),
  // Replies to this message go to this draft.
  pg('Save message id', [4400, 1000], 'UPDATE news.drafts SET tg_message_id = $2 WHERE id = $1;',
    "={{ [$('Draft message').isExecuted ? $('Draft message').first().json.draft_id : $('Chat reply').first().json.draft_id, $json.result.message_id] }}"),

  // Publish or skip
  pg('Draft', [1100, 1200], 'SELECT ' + DRAFT_COLS + ' FROM news.drafts d WHERE d.id = NULLIF($1, \'\')::bigint;',
    "={{ [$('Read Telegram').first().json.arg] }}", { alwaysOutputData: true }),
  code('Check draft', [1320, 1200], CHECK_DRAFT),
  switchOn('Merge or close?', [1540, 1200], '={{ $json.next }}', ['merge', 'close', 'reply']),
  github('Merge pull request', [1760, 1120], 'PUT', "'/pulls/' + $json.pr_number + '/merge'", "{ merge_method: 'squash', commit_title: 'News: ' + $json.title }"),
  pg('Mark published', [1980, 1120], "UPDATE news.drafts SET status = 'published' WHERE id = $1;", "={{ [$('Check draft').first().json.id] }}"),
  code('LinkedIn post', [2200, 1120], LINKEDIN_POST),
  { ...node('LinkedIn image', 'n8n-nodes-base.httpRequest', 4.2, [2420, 1120], {
    url: "={{ $('Settings').first().json.linkedin_image }}",
    options: { response: { response: { responseFormat: 'file' } }, timeout: 30000 },
  }), onError: 'continueRegularOutput' },
  { ...node('Queue LinkedIn post', 'n8n-nodes-base.httpRequest', 4.2, [2640, 1120], {
    method: 'POST',
    url: "={{ $('Settings').first().json.marketing_worker_url + '/admin/posts' }}",
    authentication: 'genericCredentialType',
    genericAuthType: 'httpHeaderAuth',
    sendBody: true,
    contentType: 'multipart-form-data',
    bodyParameters: { parameters: [
      { parameterType: 'formData', name: 'post', value: "={{ $('LinkedIn post').first().json.post }}" },
      { parameterType: 'formBinaryData', name: 'media', inputDataFieldName: 'data' },
    ] },
    options: { timeout: 30000 },
  }), onError: 'continueRegularOutput' },
  code('Published text', [2860, 1120], PUBLISHED_TEXT),
  github('Close pull request', [1760, 1280], 'PATCH', "'/pulls/' + $json.pr_number", "{ state: 'closed' }"),
  // A published draft's branch is deleted by GitHub (repo setting). A branch already gone must not stop the skip.
  { ...github('Delete branch', [1870, 1400], 'DELETE', "'/git/refs/heads/' + $('Check draft').first().json.branch"), onError: 'continueRegularOutput', alwaysOutputData: true },
  pg('Mark skipped', [1980, 1280],
    "WITH d AS (UPDATE news.drafts SET status = 'skipped' WHERE id = $1 RETURNING item_id)\nUPDATE news.items SET used_in_post = NULL WHERE id = (SELECT item_id FROM d);",
    "={{ [$('Check draft').first().json.id] }}", { alwaysOutputData: true }),
  code('Skipped text', [2200, 1280], SKIPPED_TEXT),

  // Chat about the draft: the draft replied to, or the latest open one
  pg('Draft for chat', [1100, 1500],
    'SELECT ' + DRAFT_COLS + ', i.title AS item_title, i.url AS item_url, i.why AS item_why, i.summary AS item_summary\nFROM news.drafts d LEFT JOIN news.items i ON i.id = d.item_id\n' +
    "WHERE d.status = 'open'\nORDER BY COALESCE(d.tg_message_id = $1, false) DESC, d.id DESC\nLIMIT 1;",
    "={{ [$('Read Telegram').first().json.reply_to] }}", { alwaysOutputData: true }),
  ifSet('Open draft?', [1320, 1500], '={{ $json.id }}'),
  code('No draft text', [1540, 1660], NO_DRAFT_TEXT),
  code('Chat prompt', [1540, 1500], CHAT_PROMPT),
  gemini('Gemini: chat', [1760, 1500]),
  openrouter('Fallback: chat (OpenRouter)', [1760, 1660], 'Chat prompt'),
  code('Chat result', [1980, 1500], CHAT_RESULT),
  ifTrue('Changed?', [2200, 1500], '={{ $json.changed }}'),
  github('Update post file', [2420, 1420], 'PUT', "'/contents/' + $('Chat result').first().json.path",
    "{ message: 'News draft: changes from the chat', content: $('Chat result').first().json.content, sha: $('Draft for chat').first().json.sha_en, branch: $('Draft for chat').first().json.branch }"),
  github('Update Arabic file', [2640, 1420], 'PUT', "'/contents/' + $('Chat result').first().json.path_ar",
    "{ message: 'News draft (Arabic): changes from the chat', content: $('Chat result').first().json.content_ar, sha: $('Draft for chat').first().json.sha_ar, branch: $('Draft for chat').first().json.branch }"),
  pg('Save chat', [2860, 1500],
    'UPDATE news.drafts SET messages = messages || $2::jsonb,\n  title = COALESCE($3, title), md_en = COALESCE($4, md_en), md_ar = COALESCE($5, md_ar), sha_en = COALESCE($6, sha_en), sha_ar = COALESCE($7, sha_ar), models = COALESCE($8::jsonb, models)\nWHERE id = $1;',
    "={{ [$('Chat result').first().json.draft_id, $('Chat result').first().json.messages, $('Chat result').first().json.changed ? $('Chat result').first().json.title : null, $('Chat result').first().json.changed ? $('Chat result').first().json.md : null, $('Chat result').first().json.changed ? $('Chat result').first().json.md_ar : null, $('Update post file').isExecuted ? $('Update post file').first().json.content.sha : null, $('Update Arabic file').isExecuted ? $('Update Arabic file').first().json.content.sha : null, $('Chat result').first().json.changed ? $('Chat result').first().json.models : null] }}",
    { alwaysOutputData: true }),
  code('Chat reply', [3080, 1500], CHAT_REPLY),

  // Plain replies (help, errors, published, skipped, no topic, no draft)
  code('Help text', [1100, 1800], HELP_TEXT),
  tgSend('Telegram reply', [2420, 1900]),
];

const to = (...names) => ({ main: [names.map((n) => ({ node: n, type: 'main', index: 0 }))] });
const outs = (...lists) => ({ main: lists.map((l) => l.map((n) => ({ node: n, type: 'main', index: 0 }))) });
const connections = {
  'Daily 07:00 news check': to('Settings'),
  'Test news check': to('Settings'),
  'Monday 08:00 digest': to('Settings'),
  'Wednesday 20:00 auto pick': to('Settings'),
  'Telegram (news bot)': to('Settings'),
  Settings: to('Which trigger?'),
  'Which trigger?': outs(['Fetch news'], ['Digest news'], ['Drafts this week'], ['Read Telegram']),

  'Fetch news': to('Save new items'),
  'Save new items': to('Unscored items'),
  'Unscored items': to('Scoring prompt'),
  'Scoring prompt': to('Gemini: score'),
  'Gemini: score': outs(['Parse scores'], ['Fallback: score (OpenRouter)']),
  'Fallback: score (OpenRouter)': to('Parse scores'),
  'Parse scores': to('Save scores'),
  'Save scores': to('Alert text'),
  'Alert text': to('Telegram alert'),

  'Digest news': to('Digest past topics'),
  'Digest past topics': to('Digest text'),
  'Digest text': to('Telegram digest'),
  'Telegram digest': to('Post ideas'),
  'Post ideas': to('Telegram post idea'),

  'Drafts this week': to('None yet?'),
  'None yet?': outs(["Week's news"], []),
  "Week's news": to('Past topics'),

  'Read Telegram': to('From a button?'),
  'From a button?': outs(['Answer button'], ['What to do?']),
  'Answer button': to('What to do?'),
  'What to do?': outs(['Chosen item'], ['Draft'], ['Draft'], ['Draft for chat'], ['Help text']),

  'Chosen item': to('Past topics'),
  'Past topics': to('Pick topic'),
  'Pick topic': to('Has a topic?'),
  'Has a topic?': outs(['Reserve topic'], ['No topic text']),
  'Reserve topic': to('Reserved?'),
  'Reserved?': outs(['Post prompt'], ['No topic text']),
  'No topic text': to('Telegram reply'),
  'Post prompt': to('Gemini: write post'),
  'Gemini: write post': outs(['Post file'], ['Fallback: write post (OpenRouter)']),
  'Fallback: write post (OpenRouter)': to('Post file'),
  'Post file': to('Get main branch'),
  'Get main branch': to('Create branch'),
  'Create branch': to('Add post file'),
  'Add post file': to('Add Arabic file'),
  'Add Arabic file': to('Open pull request'),
  'Open pull request': to('Record draft'),
  'Record draft': to('Full post', 'Draft message'),
  'Full post': to('Telegram full post'),
  'Draft message': to('Telegram draft'),
  'Telegram draft': to('Save message id'),

  Draft: to('Check draft'),
  'Check draft': to('Merge or close?'),
  'Merge or close?': outs(['Merge pull request'], ['Close pull request'], ['Telegram reply']),
  'Merge pull request': to('Mark published'),
  'Mark published': to('LinkedIn post'),
  'LinkedIn post': to('LinkedIn image'),
  'LinkedIn image': to('Queue LinkedIn post'),
  'Queue LinkedIn post': to('Published text'),
  'Published text': to('Telegram reply'),
  'Close pull request': to('Delete branch'),
  'Delete branch': to('Mark skipped'),
  'Mark skipped': to('Skipped text'),
  'Skipped text': to('Telegram reply'),

  'Draft for chat': to('Open draft?'),
  'Open draft?': outs(['Chat prompt'], ['No draft text']),
  'No draft text': to('Telegram reply'),
  'Chat prompt': to('Gemini: chat'),
  'Gemini: chat': outs(['Chat result'], ['Fallback: chat (OpenRouter)']),
  'Fallback: chat (OpenRouter)': to('Chat result'),
  'Chat result': to('Changed?'),
  'Changed?': outs(['Update post file'], ['Save chat']),
  'Update post file': to('Update Arabic file'),
  'Update Arabic file': to('Save chat'),
  'Save chat': to('Full post', 'Chat reply'),
  'Chat reply': to('Telegram draft'),

  'Help text': to('Telegram reply'),
};

if (process.argv[1] === new URL(import.meta.url).pathname) {
  // Every connection must point at a node that exists.
  const names = new Set(nodes.map((n) => n.name));
  for (const [from, c] of Object.entries(connections)) {
    if (!names.has(from)) throw new Error('connection from unknown node: ' + from);
    for (const out of c.main) for (const t of out) if (!names.has(t.node)) throw new Error('connection to unknown node: ' + t.node);
  }
  writeFileSync(OUT, JSON.stringify({ name: 'News Watcher', nodes, connections, settings: { executionOrder: 'v1', timezone: 'Asia/Dubai' }, pinData: {} }, null, 2) + '\n');
  console.log(`wrote ${OUT} (${nodes.length} nodes)`);
}
