# Demo Monitor: daily demo check to Supabase + Telegram

Checks every morning that each demo app hosted on Render's free tier wakes up and opens, keeps a full history in Postgres (Supabase), and writes to Telegram only when a demo is down or refused. It shows which demos were already awake or had to be woken, flags slow pages, Render wake-up refusals and repeated failures, sends a weekly summary, and alerts you if no check ran at all.

The check runs here in n8n because Render wakes a sleeping free service for a request from a normal address (a visitor's browser, this server) but refuses one from Cloudflare's shared addresses. A Cloudflare Worker's check stands by: n8n records each run in the Worker's D1 database, and the Worker only runs its own check (and posts its results to this workflow's webhook) if n8n missed one. Free Render services share a monthly hours budget, so there is still only one wake-up per demo per day.

**Version:** v1.5 (all settings in one node, the standby Worker part is optional)

## How it works

Every trigger first goes through **Settings** (the one place for the demo list, Telegram chat ID, timeouts and thresholds) and **Which trigger?**, which sends the run down the right branch.

**Daily check** (main trigger)

1. **Daily 07:50 demo check** (in the workflow's time zone), or **Test demo check** when run by hand.
2. **Check demos** (Code): for every demo at once: one wake request to `/health` on its Render address (Render holds it while the app boots, up to 100 s), one more look 30 s later if the first answer wasn't the app, the start page timed (redirects kept on the Render address), and the public address checked through the demo-proxy (`/robots.txt`, answered by the proxy, so no visitor alert is sent). A demo that took over 5 s to answer counts as woken. The result has the same shape as the Worker's payload, so it continues at **Validate & flatten** below.
3. **D1: record run** (HTTP Request, off by default): writes the run to the Worker's `cron_runs` table, so the Worker's 08:00 standby check knows it doesn't need to run. Turn it on only if you use the standby Worker.

**Results** (shared by the daily check and the Worker's webhook)

1. **Worker results** (Webhook): receives the standby Worker's POST, protected by a secret header (Header Auth). Used only on days n8n missed its run.
2. **Validate & flatten** (Code): checks the payload (from the webhook or from **Check demos**) and turns it into one item per demo. Bad payloads are rejected.
3. **Acknowledge**: replies `202` to the Worker right away (does nothing on n8n's own check).
4. **Store results** (Postgres): one row per demo in `ops.demo_checks`. A retried delivery of the same run is ignored.
5. **Get stats & baselines** (Postgres): for each demo, the 7-day uptime, its usual start-page load time from earlier runs (last 14 days), and how many runs in a row it has failed.
6. **Build report** (Code) and **Telegram report**: a message only when at least one demo is down or refused (with sound). On a quiet day nothing is sent: uptime and page times are in the Monday summary. A manual **Test demo check** always reports, silently. The message shows every demo:
   - ✅ up: **already awake** or **woke up**, with the start page load time
   - 🐢 **slow page**: at least twice as slow and 2 seconds slower than usual (needs 3 earlier runs as a baseline), or over 10 seconds (all set in **Settings**)
   - ⛔ **Render refused to wake it**: Render's free-tier wake-up limit, not a broken app (visitors still can't open it)
   - ❌ **down**: any other failure, with a shortened reason (full details stay in `ops.demo_checks`)
   - Failure streaks are shown once a demo has failed 2 runs in a row

**Missed-run check** (second trigger)

1. **Daily 08:30 missed-run check** (40 minutes after n8n's 07:50 check and 30 minutes after the Worker's 08:00 standby).
2. **Count today's results**: rows received in the last 3 hours.
3. If none arrived, **Telegram missed-run alert**. This catches a check that neither n8n nor the Worker ran, a wrong secret, or an unpublished workflow.

**Weekly summary** (third trigger)

1. **Monday 08:45 weekly summary** (after that morning's check).
2. **Get weekly stats**: per demo, the last 7 days compared with the 7 days before.
3. **Telegram weekly summary**: overall uptime, each demo's uptime, how often it was woken or refused by Render, average and slowest page load, and notable changes from last week. Sent silently.

Example alert:

```
🚨 Demo check: 2 of 5 down
09 Nov, 07:50

✅ AutoServicePro: already awake, page 0.8s · 7d 100%
🐢 FuelStationPro: woke up, slow page 7.4s (usually 0.9s) · 7d 100%
✅ Ghalleh: woke up, page 1.1s · 7d 100%
❌ MarginTracker: DOWN · 7d 86%
     did not wake up within 5 minutes (health check answered 502, ...)
⛔ StockPOS: Render refused to wake it (2 runs in a row) · 7d 71%

⛔ = Render's wake-up limit. The app isn't broken, but visitors can't open it
until Render allows it to start again. Full details are in ops.demo_checks.
```

Example weekly summary:

```
📅 Weekly demo summary
03 Nov to 09 Nov

Overall: 91% (32/35 checks passed)
⛔ 2 failed checks were Render refusing to wake a demo

✅ AutoServicePro: 100% up (7/7)
     page avg 0.8s, slowest 0.9s
✅ FuelStationPro: 100% up (7/7)
     woken 1× · page avg 1.8s, slowest 7.4s
✅ Ghalleh: 100% up (7/7)
     woken 3× · page avg 1.1s, slowest 1.4s
🟡 MarginTracker: 86% up (6/7), was 100%
     woken 1× · page avg 1.0s, slowest 1.0s
❌ StockPOS: 71% up (5/7), was 100%
     2× refused by Render · page avg 0.7s, slowest 0.7s
```

## Credentials needed

| n8n credential type | Used by node | Notes |
|---|---|---|
| Header Auth | Worker results | Name `X-Webhook-Secret`, value: a long random secret (`openssl rand -hex 32`). The same value goes into the Worker as a secret. |
| Header Auth | D1: record run | Name `Authorization`, value `Bearer <Cloudflare API token>`. The token needs only **D1: Edit** on the account. |
| Postgres | Store results, Get stats & baselines, Count today's results, Get weekly stats | Same Supabase Session pooler credential as the other workflows (SSL Require, Ignore SSL Issues on). |
| Telegram API | Telegram report, Telegram missed-run alert, Telegram weekly summary | A dedicated monitoring bot from @BotFather, separate from the leads bot. Send it `/start` once so it can message you. |

## Setup

1. Run [`setup.sql`](setup.sql) in the Supabase **SQL Editor**. It creates `ops.demo_checks` and the `ops.demo_uptime_30d` view. Upgrading from v1.0 or v1.1, run just this line: `alter table ops.demo_checks add column if not exists was_asleep boolean;`
2. Generate the shared secret: `openssl rand -hex 32`. Save it in your password manager.
3. Import `workflow.json` into n8n.
4. In **Worker results**, create a **Header Auth** credential: Name `X-Webhook-Secret`, Value: the secret.
5. Select your Postgres credential in the four Postgres nodes, and the monitoring bot's Telegram credential in the three Telegram nodes.
6. In **Settings**, list your demos and replace `YOUR_TELEGRAM_CHAT_ID` with your chat ID.
7. Open the workflow's **Settings** (the **⋯** menu > Settings): set **Timezone** to yours (it sets the check times and the times in messages), and **Error workflow** to [Error Alerts](../error-alerts/) so a failing step is reported instead of failing silently.
8. With the standby Worker only: turn on **D1: record run**, create its Cloudflare **Header Auth** credential, and fill in `cf_account` and `d1_database` in **Settings**.
9. **Publish**, then run the tests below. With the standby Worker, add the production URL and the secret to it (see [`worker-integration.md`](worker-integration.md)).

## Testing it

- **Daily check**: run **Test demo check**. It always reports, silently, with a line per demo. Check the rows in `ops.demo_checks`.
- **Webhook** (the Worker's results):

  ```bash
  curl -i -X POST https://<your-n8n-host>/webhook/demo-checks \
    -H 'Content-Type: application/json' -H 'X-Webhook-Secret: <your secret>' \
    -d '{"ran_at":"2026-01-01T06:00:00Z","source":"curl-test","demos":[{"name":"Test Demo","ok":false,"problem":"test from curl"}]}'
  ```

  Expect `202 {"received":1}` and a "1 of 1 down" alert on Telegram.
- **Missed-run check and weekly summary**: click **Execute workflow** on *Daily 08:30 missed-run check* or *Monday 08:45 weekly summary*.
- Delete the test rows afterwards: `delete from ops.demo_checks where source = 'curl-test';`

## Configuration

| Setting | Where | Default |
|---|---|---|
| Demos to check | Settings node | 5 demos, Render address + public address each |
| Telegram chat ID | Settings node | `YOUR_TELEGRAM_CHAT_ID` |
| Time zone | Workflow settings | Asia/Dubai |
| Daily check time | Daily 07:50 demo check node | 07:50 |
| Wake timeout, retry, "woken" threshold | Settings node | 100 s, one retry after 30 s, over 5 s counts as woken |
| Webhook path | Worker results node | `demo-checks` |
| Slow page rule | Settings node | 2× and 2s slower than usual, or over 10 seconds; needs 3 earlier runs |
| Baseline window | Get stats & baselines query | Last 14 days |
| Uptime window in daily report | Get stats & baselines query | 7 days |
| Missed-run check time | Daily 08:30 missed-run check node | 08:30 (n8n checks at 07:50, the Worker stands by at 08:00) |
| Missed-run window | Count today's results query | Last 3 hours |
| Weekly summary time | Monday 08:45 weekly summary node | Monday 08:45 |
| Standby Worker record | D1: record run node | Off |

## Useful queries

```sql
-- 30-day uptime and wake-up time per demo
select * from ops.demo_uptime_30d;

-- recent failures with reasons
select run_at, demo, status_code, problem
from ops.demo_checks
where not ok
order by run_at desc
limit 20;

-- page load and wake-up history for one demo
select date_trunc('day', run_at) as day, was_asleep, page_ms, ok
from ops.demo_checks
where demo = 'StockPOS'
order by day;
```

## Changelog

- **v1.5**: one **Settings** node for everything (Telegram chat ID and the slow page rule moved there), times follow the workflow's time zone, **D1: record run** off by default (only for the standby Worker), test steps in this README.
- **v1.4**: no daily "all up" message. The report is sent only when a demo is down or refused, and it rings; slow pages are left to the Monday summary. A manual test run still reports.
- **v1.3**: the daily check runs from n8n (07:50 Dubai): one wake request per demo to its Render address, wake time measured, start page timed (redirects kept on the Render address), public address checked. The run is recorded in D1 so the Worker's check stands by. The Worker's webhook stays as its fallback.

- **v1.2**: follows the Worker's new check (one wake request, a 5-minute wait only if asleep, no polling): shows already awake vs woke up, slow-page warning based on page load time, Render wake-up refusals as their own status, shorter failure reasons; new `was_asleep` column.
- **v1.1.1**: removed leftover v1.0 nodes.
- **v1.1**: slow wake-up detection, failure streaks, Monday weekly summary, error workflow support.
- **v1.0**: Worker results stored in Supabase, Telegram report per run, missed-run alert.

## Ideas for extending it

- Phone call alerts for failures (Telegram voice call via CallMeBot).
- Public read-only status endpoint for a portfolio website.
