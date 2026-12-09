// Runs the Code nodes outside n8n with fake inputs: `node test.mjs` (add `--live` to also read the real Google News feeds).
import assert from 'node:assert/strict';
import * as src from './build.mjs';

const run = (js, { nodes = {}, input = [], json = {} } = {}) => {
  const $ = (name) => ({ first: () => nodes[name][0], all: () => nodes[name], isExecuted: name in nodes });
  const fn = new Function('$', '$input', '$json', 'DateTime', 'Buffer', `return (async () => {${js}})();`);
  const helpers = { httpRequest: async ({ url }) => (await fetch(url)).text() };
  return fn.call({ helpers }, $, { all: () => input }, json, { now: () => ({ toFormat: () => '2026-12-14' }) }, Buffer);
};
const gem = (obj) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });
const settings = (await run(src.SETTINGS))[0];

// Feeds: parse a canned RSS item; old items and repeats are dropped.
const rss = (title, link, date) => `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate><source url="x">NNA</source></item>`;
const now = new Date().toUTCString();
const atom = `<feed><entry><title>n8n@2.47.1</title><link href="https://gh/r/1"/><updated>${new Date().toISOString()}</updated><content type="html">&lt;p&gt;Security fix&lt;/p&gt;</content></entry></feed>`;
const one = { json: { ...settings.json, feeds: [{ name: 'Fuel', q: 'x', lang: 'en' }, { name: 'Fuel', q: 'y', lang: 'ar' }, { name: 'n8n', url: 'https://gh/atom' }] } };
const fake = { helpers: { httpRequest: async ({ url }) => url === 'https://gh/atom' ? atom : `<rss>${rss('Fuel &amp; gas up - NNA', 'https://n/1', now)}${rss('Old', 'https://n/2', 'Mon, 01 Jan 2024 00:00:00 GMT')}</rss>` } };
const fn = new Function('$', `return (async () => {${src.FETCH_FEEDS}})();`);
const items = await fn.call(fake, () => ({ first: () => one }));
assert.deepEqual(items.map((i) => [i.json.title, i.json.source, i.json.feed, i.json.url, i.json.summary]), [['Fuel & gas up - NNA', 'NNA', 'Fuel', 'https://n/1', ''], ['n8n@2.47.1', 'n8n', 'n8n', 'https://gh/r/1', 'Security fix']]);

// Scores: unknown ids dropped, score clamped, unknown area -> clients, for_clients only when true.
const prompt = (await run(src.SCORE_PROMPT, { nodes: { Settings: [settings] }, input: [{ json: { id: '5', title: 't', source: 's', feed: 'f' } }] }))[0].json;
assert.deepEqual(prompt.ids, [5]);
const scores = await run(src.PARSE_SCORES, {
  nodes: { Settings: [settings], 'Scoring prompt': [{ json: prompt }] },
  json: gem([{ id: 5, score: 14, area: 'aliens', why: 'w', for_clients: 'yes', idea: 'i' }, { id: 99, score: 3 }]),
});
assert.deepEqual(scores.map((s) => [s.json.id, s.json.score, s.json.area, s.json.for_clients]), [[5, 10, 'clients', false]]);

// Alert only from alert_score.
const alert = await run(src.ALERT_TEXT, { nodes: { Settings: [settings], 'Unscored items': [{ json: { id: 5, url: 'https://n/1', title: 'A <b>' } }], 'Parse scores': scores } });
assert.match(alert[0].json.text, /10\/10.*A &lt;b&gt;/s);

// Topic: best unused news item for clients, else the first evergreen topic not done yet.
const week = [
  { json: { id: 8, score: 10, title: 'IIS flaw', source: 's', url: 'https://n/8', area: 'dotnet', why: 'patch', for_clients: false, idea: '', used_in_post: null } },
  { json: { id: 7, score: 7, title: 'h', source: 's', url: 'https://n/7', area: 'clients', why: 'w', for_clients: true, idea: 'i', used_in_post: null } },
];
let pick = (await run(src.PICK_TOPIC, { nodes: { Settings: [settings], "Week's news": week, 'Past topics': [{ json: {} }] } }))[0].json;
assert.equal(pick.topic, 'news:7');
pick = (await run(src.PICK_TOPIC, { nodes: { Settings: [settings], "Week's news": week, 'Past topics': [{ json: { topic: 'news:7' } }, { json: { topic: settings.json.evergreen[0] } }] } }))[0].json;
assert.equal(pick.topic, settings.json.evergreen[1]);

// Post file: dashes removed, frontmatter valid, base64 round trip, [CHECK] counted.
const body = '## What changed\n\nThe rate is [CHECK: 89,500] today — so prices move.\n\n' + 'More text. '.repeat(50);
const file = (await run(src.POST_FILE, {
  nodes: { Settings: [settings], 'Pick topic': [{ json: { kind: 'news', topic: 'news:7', item_id: 7, brief: { headline: 'h', url: 'https://n/7', why: 'w' } } }] },
  json: gem({ slug: 'dollar-rate-and-your-prices', title: 'The dollar rate — and your prices', description: 'What it means.', body, title_ar: 'سعر الدولار وأسعارك', description_ar: 'ماذا يعني ذلك.', body_ar: '## ما الذي تغيّر\n\n' + 'نص. '.repeat(80), linkedin: 'We wrote this.\nRead more: LINK', affects: ['shops', 'aliens', 'shops'] }),
}))[0].json;
const md = Buffer.from(file.content, 'base64').toString('utf8');
assert.equal(file.path, 'src/content/news/2026-12-14-dollar-rate-and-your-prices.md');
assert.match(md, /^---\ntitle: "The dollar rate, and your prices"\ndescription: "What it means."\ndate: 2026-12-14\nsource: "https:\/\/n\/7"\naffects: \["shops"\]\nmade_with: \["n8n", "ai"\]\n---\n\n## What changed/);
assert.ok(!/[—–]/.test(md));
assert.equal(file.checks, 1);
const mdAr = Buffer.from(file.content_ar, 'base64').toString('utf8');
assert.equal(file.path_ar, 'src/content/news/ar/2026-12-14-dollar-rate-and-your-prices.md');
assert.match(mdAr, /^---\ntitle: "سعر الدولار وأسعارك"\n.*date: 2026-12-14\n.*---\n\n## ما الذي تغيّر/s);
assert.match(file.pr_body, /Read the Arabic version \(ar\/2026-12-14-dollar-rate-and-your-prices\.md\)/);
assert.match(file.pr_body, /news\/2026-12-14-dollar-rate-and-your-prices\/\?utm_source=linkedin/);

// Digest.
const digest = (await run(src.DIGEST_TEXT, { nodes: { Settings: [settings], "Week's news": week, 'Pick topic': [{ json: { topic: 'news:7' } }], 'Post file': [{ json: file }], 'Open pull request': [{ json: { html_url: 'https://github.com/pr/1' } }] } }))[0].json;
assert.match(digest.text, /10\/10<\/b> · dotnet: .*IIS flaw.*7\/10<\/b> · clients · for clients.*This week's post.*pr\/1.*1 fact/s);

if (process.argv.includes('--live')) {
  const live = await run(src.FETCH_FEEDS, { nodes: { Settings: [settings] } });
  console.log(`live: ${live.length} items, e.g.`, live.slice(0, 3).map((i) => `[${i.json.feed}] ${i.json.title}`));
}
console.log('ok');
