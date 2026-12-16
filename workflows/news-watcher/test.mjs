// Runs the Code nodes outside n8n with fake inputs: `node test.mjs` (add `--live` to also read the real feeds).
import assert from 'node:assert/strict';
import * as src from './build.mjs';

// Every Code node must at least compile (a stray line break inside a string once slipped through).
for (const [name, js] of Object.entries(src)) {
  if (typeof js !== 'string') continue;
  try { new Function('$', '$input', '$json', 'DateTime', 'Buffer', `return (async () => {${js}})();`); }
  catch (e) { throw new Error(`${name} does not compile: ${e.message}`); }
}

const run = (js, { nodes = {}, input = [], json = {} } = {}) => {
  const $ = (name) => ({ first: () => nodes[name][0], all: () => nodes[name], isExecuted: name in nodes });
  // n8n's Code node sandbox has no URL, fetch or process: the undefined parameters hide Node's, so using one fails here too.
  const fn = new Function('$', '$input', '$json', 'DateTime', 'Buffer', 'URL', 'URLSearchParams', 'fetch', 'process', `return (async () => {${js}})();`);
  const helpers = { httpRequest: async ({ url }) => (await fetch(url)).text() };
  const now = { toFormat: (f) => (f === 'yyyyMMdd' ? '20261214' : '2026-12-14') };
  return fn.call({ helpers }, $, { all: () => input }, json, { now: () => now }, Buffer);
};
const gem = (obj) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }], modelVersion: 'gemini-3.6-flash' });
const settings = (await run(src.SETTINGS))[0];
const S = { Settings: [settings] };
settings.json.telegram_owner_id = '42';

// Feeds: RSS and Atom; old items and repeats dropped.
const rss = (title, link, date) => `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate><source url="x">NNA</source></item>`;
const now = new Date().toUTCString();
const atom = `<feed><entry><title>n8n@2.47.1</title><link href="https://gh/r/1"/><updated>${new Date().toISOString()}</updated><content type="html">&lt;p&gt;Security fix&lt;/p&gt;</content></entry></feed>`;
const one = { json: { ...settings.json, feeds: [{ name: 'Fuel', q: 'x', lang: 'en' }, { name: 'Fuel', q: 'y', lang: 'ar' }, { name: 'n8n', url: 'https://gh/atom' }] } };
const fake = { helpers: { httpRequest: async ({ url }) => url === 'https://gh/atom' ? atom : `<rss>${rss('Fuel &amp; gas up - NNA', 'https://n/1', now)}${rss('Old', 'https://n/2', 'Mon, 01 Jan 2024 00:00:00 GMT')}</rss>` } };
const items = await new Function('$', `return (async () => {${src.FETCH_FEEDS}})();`).call(fake, () => ({ first: () => one }));
assert.deepEqual(items.map((i) => [i.json.title, i.json.source, i.json.feed, i.json.url, i.json.summary]),
  [['Fuel & gas up - NNA', 'NNA', 'Fuel', 'https://n/1', ''], ['n8n@2.47.1', 'n8n', 'n8n', 'https://gh/r/1', 'Security fix']]);

// Scores: Gemini and the OpenRouter fallback shape; unknown ids dropped, score clamped, unknown area -> clients.
const prompt = (await run(src.SCORE_PROMPT, { nodes: S, input: [{ json: { id: '5', title: 't', source: 's', feed: 'f' } }] }))[0].json;
assert.deepEqual(prompt.ids, [5]);
const scores = await run(src.PARSE_SCORES, { nodes: { ...S, 'Scoring prompt': [{ json: prompt }] },
  json: gem({ items: [{ id: 5, score: 14, area: 'aliens', why: 'w', for_clients: 'yes', idea: 'i' }, { id: 99, score: 3 }] }) });
assert.deepEqual(scores.map((s) => [s.json.id, s.json.score, s.json.area, s.json.for_clients]), [[5, 10, 'clients', false]]);
const orScores = await run(src.PARSE_SCORES, { nodes: { ...S, 'Scoring prompt': [{ json: prompt }] },
  json: { choices: [{ message: { content: '```json\n' + JSON.stringify({ items: [{ id: 5, score: 9, area: 'dotnet', why: 'w', for_clients: true }] }) + '\n```' } }] } });
assert.deepEqual(orScores.map((s) => [s.json.id, s.json.score, s.json.area, s.json.for_clients]), [[5, 9, 'dotnet', true]]);
const alert = await run(src.ALERT_TEXT, { nodes: { ...S, 'Unscored items': [{ json: { id: 5, url: 'https://n/1', title: 'A <b>' } }], 'Parse scores': scores } });
assert.match(alert[0].json.text, /10\/10.*A &lt;b&gt;/s);
assert.equal(alert[0].json.callback, 'w:5'); // the "Write this post" button
// Stories already received are listed for the model, so it scores their repeats low.
assert.doesNotMatch(prompt.prompt, /already received/);
const again = (await run(src.SCORE_PROMPT, { nodes: S, input: [{ json: { id: '6', title: 't2', source: 's', feed: 'f', already_sent: ['IIS worm'] } }] }))[0].json;
assert.match(again.prompt, /already received.*\["IIS worm"\]/s);

// Monday: digest text, then post ideas (for clients, unused) + the next evergreen topic, each with its callback.
const week = [
  { json: { id: 8, score: 10, title: 'IIS flaw', source: 's', url: 'https://n/8', area: 'dotnet', why: 'patch', for_clients: false, idea: '' } },
  { json: { id: 7, score: 7, title: 'Windows <update>', source: 's', url: 'https://n/7', area: 'windows', why: 'w', for_clients: true, idea: 'Hold the update', summary: 'sum' } },
];
const digest = (await run(src.DIGEST_TEXT, { nodes: { ...S, 'Digest news': week } }))[0].json;
assert.match(digest.text, /10\/10<\/b> · dotnet: .*IIS flaw.*7\/10<\/b> · windows · for clients/s);
// A long week: whole lines only, no tag left open, under Telegram's 4096 visible characters.
const many = Array.from({ length: 12 }, (_, i) => ({ json: { id: 100 + i, score: 6, title: 'A long headline about Windows updates & more '.repeat(4), source: 's',
  url: 'https://news.google.com/rss/articles/' + 'x'.repeat(400), area: 'windows', why: 'Why it matters for us. '.repeat(12), for_clients: false } }));
const long = (await run(src.DIGEST_TEXT, { nodes: { ...S, 'Digest news': many } }))[0].json.text;
const visible = (t) => t.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt);/g, '&').length;
assert.ok(visible(long) <= 4000, 'digest too long: ' + visible(long));
assert.equal((long.match(/<a /g) ?? []).length, (long.match(/<\/a>/g) ?? []).length);
assert.match(long, /\.\.\.and \d+ more\n\n💡 Post ideas below/);
const ideas = await run(src.POST_IDEAS, { nodes: { ...S, 'Digest news': week, 'Digest past topics': [{ json: { topic: settings.json.evergreen[0] } }] } });
assert.deepEqual(ideas.map((i) => i.json.callback), ['w:7', 'w:e']);
assert.match(ideas[0].json.text, /Windows &lt;update&gt;.*Hold the update/s);
assert.match(ideas[1].json.text, new RegExp(settings.json.evergreen[1]));

// Telegram: only the owner counts; buttons and messages become actions.
const tg = (u) => run(src.READ_TELEGRAM, { nodes: { ...S, 'Telegram (news bot)': [{ json: u }] } });
assert.deepEqual(await tg({ message: { from: { id: 99 }, text: 'hi' } }), []);
assert.deepEqual((await tg({ callback_query: { id: 'q1', from: { id: 42 }, data: 'w:7' } }))[0].json, { action: 'write', arg: '7', query_id: 'q1' });
assert.equal((await tg({ callback_query: { id: 'q2', from: { id: 42 }, data: 'p:3' } }))[0].json.action, 'publish');
assert.equal((await tg({ message: { from: { id: 42 }, text: '/start' } }))[0].json.action, 'help');
const chatAction = (await tg({ message: { from: { id: 42 }, text: 'Make it shorter', reply_to_message: { message_id: 555 } } }))[0].json;
assert.deepEqual([chatAction.action, chatAction.text, chatAction.reply_to], ['chat', 'Make it shorter', 555]);

// Topic: the tapped item, an item already written, the evergreen button, and the Wednesday auto pick.
const readW = (arg) => [{ json: { action: 'write', arg } }];
let pick = (await run(src.PICK_TOPIC, { nodes: { ...S, 'Read Telegram': readW('7'), 'Chosen item': [week[1]], 'Past topics': [{ json: {} }] } }))[0].json;
assert.deepEqual([pick.topic, pick.kind, pick.brief.summary], ['news:7', 'news', 'sum']);
pick = (await run(src.PICK_TOPIC, { nodes: { ...S, 'Read Telegram': readW('7'), 'Chosen item': [week[1]], 'Past topics': [{ json: { topic: 'news:7' } }] } }))[0].json;
assert.equal(pick.topic, null);
assert.match(pick.reason, /already written/);
pick = (await run(src.PICK_TOPIC, { nodes: { ...S, 'Read Telegram': readW('e'), 'Past topics': [{ json: { topic: settings.json.evergreen[0] } }] } }))[0].json;
assert.equal(pick.topic, settings.json.evergreen[1]);
pick = (await run(src.PICK_TOPIC, { nodes: { ...S, "Week's news": week, 'Past topics': [{ json: {} }] } }))[0].json;
assert.equal(pick.topic, 'news:7'); // the auto pick skips the 10/10 item: not for clients

// No topic, or the topic already reserved by another tap.
assert.match((await run(src.NO_TOPIC_TEXT, { json: { reason: 'Nothing left.' } }))[0].json.text, /^⚠️ Nothing left\./);
assert.match((await run(src.NO_TOPIC_TEXT, { json: {} }))[0].json.text, /already being written/);

// The draft: both files, a branch that works as a Cloudflare preview alias, the message with previews.
const body = '## What changed\n\nThe rate is [CHECK: 89,500] today — so prices move.\n\n' + 'More text. '.repeat(50);
const bodyAr = '## ما الذي تغيّر\n\n' + 'نص. '.repeat(80);
const draft = { slug: 'dollar-rate-and-your-prices', title: 'The dollar rate — and your prices', description: 'What it means.', body,
  title_ar: 'سعر الدولار وأسعارك', description_ar: 'ماذا يعني ذلك.', body_ar: bodyAr, linkedin: 'We wrote this.\nThe full post is in the first comment.', affects: ['shops', 'aliens', 'shops'] };
const postPrompt = (await run(src.POST_PROMPT, { nodes: { ...S, 'Pick topic': [{ json: pick }] }, json: { id: 3 } }))[0].json; // $json is the reservation row
assert.equal(postPrompt.topic, 'news:7');
assert.match(postPrompt.prompt, /Windows <update>.*sum.*Arabic version/s);
const file = (await run(src.POST_FILE, { nodes: { ...S, 'Pick topic': [{ json: pick }] }, json: gem(draft) }))[0].json;
assert.equal(file.path, 'src/content/news/2026-12-14-dollar-rate-and-your-prices.md');
assert.equal(file.path_ar, 'src/content/news/ar/2026-12-14-dollar-rate-and-your-prices.md');
assert.match(file.branch, /^news-20261214-[a-z0-9]{4}$/);
assert.ok(file.branch.length <= 28);
assert.match(Buffer.from(file.content, 'base64').toString(), /^---\ntitle: "The dollar rate, and your prices"\ndescription: "What it means."\ndate: 2026-12-14\nsource: "https:\/\/n\/7"\naffects: \["shops"\]\nmade_with: \["n8n", "ai"\]\n---\n\n## What changed/);
assert.deepEqual(file.models, ['gemini-3.6-flash']);
assert.ok(!/models/.test(file.md + file.md_ar)); // in the database only, never in the public files
assert.match(Buffer.from(file.content_ar, 'base64').toString(), /^---\ntitle: "سعر الدولار وأسعارك"\n.*---\n\n## ما الذي تغيّر/s);
assert.ok(!/[—–]/.test(file.md + file.md_ar));
assert.equal(file.checks, 1);
assert.equal(file.linkedin, 'We wrote this.\nThe full post is in the first comment.'); // the Worker adds the link as the first comment
const msg = (await run(src.DRAFT_MESSAGE, { nodes: { ...S, 'Post file': [{ json: file }], 'Record draft': [{ json: { id: '12' } }] }, json: { ok: true, result: { message_id: 9 } } }))[0].json;
assert.equal(msg.draft_id, 12); // even right after a Telegram node
await assert.rejects(run(src.DRAFT_MESSAGE, { nodes: { ...S, 'Post file': [{ json: file }], 'Record draft': [{ json: {} }] } }), /saved no row/);
assert.match(msg.text, new RegExp(`https://${file.branch}\\.nb-systems-site\\.pages\\.dev/news/2026-12-14-dollar-rate-and-your-prices/.*/ar/news/`));
assert.match(msg.text, /Source: n · <b>1 fact.*Written by: gemini-3\.6-flash/s);
assert.match(file.pr_body, /Written by: gemini-3\.6-flash/);

// Publish and skip: only open drafts.
const read = (action) => [{ json: { action, arg: '12' } }];
assert.equal((await run(src.CHECK_DRAFT, { nodes: { 'Read Telegram': read('publish') }, json: { id: 12, status: 'open', pr_number: 3 } }))[0].json.next, 'merge');
assert.equal((await run(src.CHECK_DRAFT, { nodes: { 'Read Telegram': read('skip') }, json: { id: 12, status: 'open' } }))[0].json.next, 'close');
assert.match((await run(src.CHECK_DRAFT, { nodes: { 'Read Telegram': read('publish') }, json: { id: 12, status: 'published' } }))[0].json.text, /already published/);
assert.match((await run(src.CHECK_DRAFT, { nodes: { 'Read Telegram': read('publish') }, json: {} }))[0].json.text, /not found/);
const published = { title: 'T', name: file.name, linkedin: 'L <x>' };
const li = JSON.parse((await run(src.LINKEDIN_POST, { nodes: { ...S, 'Check draft': [{ json: published }] } }))[0].json.post);
assert.deepEqual([li.id, li.type, li.platforms, li.caption, li.link], ['news-' + file.name, 'image', ['linkedin'], 'L <x>', `https://nb-systems.naja.live/news/${file.name}/`]);
assert.ok(Date.parse(li.scheduled_at) > Date.now() + 5 * 60 * 1000);
const longName = JSON.parse((await run(src.LINKEDIN_POST, { nodes: { ...S, 'Check draft': [{ json: { ...published, name: '2026-12-14-' + 'abcde-'.repeat(12) } }] } }))[0].json.post).id;
assert.match(longName, /^[a-z0-9][a-z0-9-]{2,63}$/);
assert.ok(!longName.endsWith('-'));
const pubNodes = (q) => ({ ...S, 'Check draft': [{ json: published }], 'Queue LinkedIn post': [{ json: q }] });
let pub = (await run(src.PUBLISHED_TEXT, { nodes: pubNodes({ ok: true, id: li.id }) }))[0].json;
assert.match(pub.text, /nb-systems\.naja\.live\/news\/2026-12-14-dollar.*\/ar\/news\/.*LinkedIn: queued/s);
assert.ok(!pub.text.includes('L &lt;x&gt;'));
pub = (await run(src.PUBLISHED_TEXT, { nodes: pubNodes({ error: { message: '401 - unauthorized' } }) }))[0].json;
assert.match(pub.text, /LinkedIn post failed: 401 - unauthorized.*L &lt;x&gt;/s);

// Chat: the prompt carries the draft, the news and the history; a change rewrites both files, same date and source.
const stored = { id: 12, models: ['gemini-3.6-flash'], name: file.name, branch: file.branch, md_en: file.md, md_ar: file.md_ar, sha_en: 'a', sha_ar: 'b',
  messages: [{ role: 'editor', text: 'Why guest Wi-Fi?' }, { role: 'writer', text: 'Because...' }], item_title: 'Windows <update>', item_url: 'https://n/7', item_why: 'w', item_summary: '' };
const chatPrompt = (await run(src.CHAT_PROMPT, { nodes: { 'Read Telegram': [{ json: chatAction }] }, json: stored }))[0].json;
assert.match(chatPrompt.prompt, /Windows <update>.*English file:\n---\ntitle.*Arabic file:.*Editor: Why guest Wi-Fi\?\nYou: Because.*The editor now says: Make it shorter/s);
const nodesChat = { ...S, 'Draft for chat': [{ json: stored }], 'Read Telegram': [{ json: chatAction }] };
const changed = (await run(src.CHAT_RESULT, { nodes: nodesChat, json: gem({ reply: 'Shortened it — and kept the tags.', changed: true, ...draft, title: 'Shorter title' }) }))[0].json;
assert.equal(changed.changed, true);
assert.equal(changed.reply, 'Shortened it, and kept the tags.');
assert.match(changed.md, /^---\ntitle: "Shorter title"\n.*date: 2026-12-14\nsource: "https:\/\/n\/7"\n/s);
assert.equal(changed.path, `src/content/news/${file.name}.md`);
assert.deepEqual(JSON.parse(changed.messages).map((m) => [m.role, m.model]), [['editor', undefined], ['writer', 'gemini-3.6-flash']]);
assert.equal(changed.models, '["gemini-3.6-flash"]');
// A rewrite by the OpenRouter fallback adds its model to the list.
const orChange = { choices: [{ message: { content: JSON.stringify({ reply: 'Ok.', changed: true, ...draft }) } }], model: 'nvidia/nemotron-3.5-super-vl:free' };
const byFallback = (await run(src.CHAT_RESULT, { nodes: nodesChat, json: orChange }))[0].json;
assert.deepEqual(JSON.parse(byFallback.models), ['gemini-3.6-flash', 'nvidia/nemotron-3.5-super-vl']);
assert.ok(!/models/.test(byFallback.md));
const answered = (await run(src.CHAT_RESULT, { nodes: nodesChat, json: gem({ reply: 'Because customers share the network.', changed: false }) }))[0].json;
assert.equal(answered.changed, false);
assert.equal(answered.md, undefined);
const broken = (await run(src.CHAT_RESULT, { nodes: nodesChat, json: gem({ reply: 'Done.', changed: true, title: 'Only a title' }) }))[0].json;
assert.equal(broken.changed, false);
assert.match(broken.reply, /could not apply the change/);
const reply = (await run(src.CHAT_REPLY, { nodes: { ...nodesChat, 'Chat result': [{ json: changed }] } }))[0].json;
assert.match(reply.text, /<i>gemini-3\.6-flash<\/i>.*Draft updated.*1 fact.*pages\.dev/s);
assert.equal(reply.draft_id, 12);
const plain = (await run(src.CHAT_REPLY, { nodes: { ...nodesChat, 'Chat result': [{ json: answered }] } }))[0].json;
assert.equal(plain.text, 'Because customers share the network.\n<i>gemini-3.6-flash</i>');

// The whole post in Telegram: both languages, no Markdown left, split under the limit, nothing sent when the chat changed nothing.
const full = await run(src.FULL_POST, { nodes: { 'Post file': [{ json: file }] } });
assert.equal(full.length, 2);
assert.match(full[0].json.text, /^🇬🇧 <b>The dollar rate, and your prices<\/b>\n<i>What it means\.<\/i>\n\n<b>What changed<\/b>\n\nThe rate is ⚠️ <b>\[CHECK: 89,500\]<\/b>/);
assert.match(full[1].json.text, /^🇱🇧 <b>سعر الدولار وأسعارك/);
const longMd = '---\ntitle: "T"\ndescription: "D"\n---\n\n## H\n\n* a **b** <c>\n* [l](https://x.y/z)\n\n' + ('Word '.repeat(60) + '\n\n').repeat(30);
const parts = await run(src.FULL_POST, { nodes: { 'Chat result': [{ json: { changed: true, md: longMd, md_ar: file.md_ar } }] } });
assert.ok(parts.length >= 4 && parts.every((x) => x.json.text.length <= 4096));
assert.match(parts[0].json.text, /• a <b>b<\/b> &lt;c&gt;\n• <a href="https:\/\/x\.y\/z">l<\/a>/);
assert.deepEqual(await run(src.FULL_POST, { nodes: { 'Chat result': [{ json: { changed: false } }] } }), []);

if (process.argv.includes('--live')) {
  const live = await run(src.FETCH_FEEDS, { nodes: S });
  console.log(`live: ${live.length} items, e.g.`, live.slice(0, 3).map((i) => `[${i.json.feed}] ${i.json.title}`));
}
console.log('ok');
