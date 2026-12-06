# Lead Capture: Form to Supabase + Telegram Alert + Daily Spam Digest

A public contact form that cleans and validates every submission, stores it in a Postgres (Supabase) `leads` table, and sends an instant Telegram alert for genuine leads. Spam-looking entries are saved too, and collected into one silent Telegram digest every morning, so real leads that were flagged by mistake are never missed.

## How it works

Every trigger first goes through **Settings** (the one place for the chat ID, spam rules and texts) and **Which trigger?**, which sends the run down the right branch.

1. **Contact form** (n8n Form Trigger): hosted form with Name, Email, Phone, Company and Message.
2. **Normalize & validate** (Code): trims and tidies the text, lowercases the email, checks the email format and message length, flags messages with too many links, and HTML-escapes everything for the alert.
3. **Save lead** (Postgres): inserts the row into `crm.leads` with a parameterized query (no SQL injection risk) and returns the new ID.
4. **Is genuine lead?** (If): status `new` goes on to the alert, status `spam` stops here (already saved).
5. **Telegram alert**: sends genuine leads to your chat instantly.
6. **Start intake** (off by default): hands genuine leads to the [Intake Agent](../intake-agent/). Turn it on and pick that workflow only if you use it.

**Daily spam digest** (second trigger in the same workflow):

1. **Every day at 9:00** (Schedule Trigger, in the workflow's time zone).
2. **Get last 24h spam** (Postgres): selects entries flagged as `spam` in the past 24 hours.
3. **Build digest** (Code): combines them into one message. If there were none, nothing is sent.
4. **Telegram spam digest**: sends the summary silently, with the SQL to restore any real lead.

**Website leads** (third trigger in the same workflow):

Any system can send leads here with a POST. On nb-systems.naja.live, the website's demo popups and quote wizard go through a Cloudflare Worker into Brevo, which sends the opt-in, demo and follow-up emails. After Brevo has the lead, the Worker also sends a copy here, so every lead lands in the same `crm.leads` table and the reports see them all.

1. **Website lead** (Webhook, `POST /webhook/website-leads`): protected by a secret header (Header Auth).
   It replies `202` as soon as the request arrives, so the sender is never kept waiting.
2. **Validate website lead** (Code): checks the payload and builds the row and the Telegram message. A bad payload stops the run, and Error Alerts reports it.
3. **Save website lead** (Postgres): `source` is `quote:<utm source>` or `demo-signup:<utm source>`. Quote requests are saved as `new` (they need a reply); demo signups as `contacted` (Brevo's demo emails answer them), so "waiting for a reply" stays honest.
4. **Telegram website lead**: quote requests with sound and the full answers, demo signups silently.

Payload sent by the Worker:

```json
{ "at": "2026-11-13T10:00:00Z", "kind": "quote", "name": "...", "email": "...", "phone": "", "company": "",
  "business": "Gas station", "message": "the wizard answers", "utm_source": "facebook", "utm_medium": "post", "utm_campaign": "..." }
```

For a demo signup, `kind` is `demo`, with `demo` (the demo name) and `returning` (already confirmed) instead of `business` and `message`.

## Credentials needed

| n8n credential type | Used by node | Notes |
|---|---|---|
| Postgres | Save lead, Get last 24h spam, Save website lead | Supabase **Session pooler** host, port 5432, database `postgres`, user `postgres.<project-ref>`, SSL **Require**, and turn on **Ignore SSL Issues** (Supabase's certificate chain isn't trusted by default; traffic stays encrypted) |
| Telegram API | Telegram alert, Telegram spam digest, Telegram website lead | Bot token from [@BotFather](https://t.me/BotFather) |
| Header Auth | Website lead | Name `X-Webhook-Secret`; the same value goes into the signup Worker as `N8N_WEBHOOK_SECRET` |

## Setup

1. **Create the table**: open the Supabase **SQL Editor**, paste [`setup.sql`](setup.sql) and run it.
2. **Create a Telegram bot**: message @BotFather, send `/newbot`, follow the prompts, and copy the token.
3. **Find your chat ID**: send any message to your new bot, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser and copy `message.chat.id`.
4. **Import** `workflow.json` into n8n (see the root README).
5. In **Settings**, replace `YOUR_TELEGRAM_CHAT_ID` with your chat ID. Change the spam rules and the quote note there too if you like.
6. Open the workflow's **Settings** (the **⋯** menu > Settings): set **Timezone** to yours (it sets the 9:00 digest and the alert times), and **Error workflow** to [Error Alerts](../error-alerts/) so a failing step is reported instead of failing silently.
7. In **Save lead**, **Get last 24h spam** and **Save website lead**, create/select the Postgres credential. In the three Telegram nodes, select the Telegram credential.
8. If you use the website webhook: in **Website lead**, create the Header Auth credential (see the table above).
9. **Publish** the workflow, then run the tests below. The production form URL is shown in the Contact form node (path `/form/contact`).

## Testing it

- **Contact form**: open `https://<your-n8n-host>/form/contact` and send a real-looking lead. Check the row in `crm.leads` and the alert on Telegram. Then send one with the message `hi`: it is saved as `spam` and no alert is sent.
- **Spam digest**: open the workflow, click **Execute workflow** on *Every day at 9:00*. If there was spam in the last 24 hours, the digest arrives silently.
- **Website lead**:

  ```bash
  curl -i -X POST https://<your-n8n-host>/webhook/website-leads \
    -H 'Content-Type: application/json' -H 'X-Webhook-Secret: <your secret>' \
    -d '{"kind":"quote","name":"Test Lead","email":"test@example.com","business":"Gas station","message":"Test from curl","utm_source":"test"}'
  ```

  Expect `202 {"received":true}`, a new row with source `quote:test`, and the quote alert on Telegram. Delete the test rows afterwards: `delete from crm.leads where email = 'test@example.com';`

## Configuration

| Setting | Where | Default |
|---|---|---|
| Telegram chat ID | Settings node | `YOUR_TELEGRAM_CHAT_ID` |
| Spam rules | Settings node | Name under 2 chars, message under 10 chars, more than 2 links (an invalid email is always spam) |
| Quote note | Settings node | "They were told you'd reply within 1 to 2 working days." |
| Time zone | Workflow settings | Asia/Dubai |
| Form fields and texts | Contact form node | Name, Email, Phone, Company, Message |
| Form URL path | Contact form > Options > Path | `contact` |
| Digest time | Every day at 9:00 node | 09:00 |
| Intake Agent hand-off | Start intake node | Off |

## Using it on a website

Link to the form URL directly, or embed it in your site with an iframe:

```html
<iframe src="https://<your-n8n-host>/form/contact" width="100%" height="720" style="border:0"></iframe>
```

## Ideas for extending it

- Auto-reply email to the visitor (Gmail or SMTP node).
- Duplicate check: look up the email in `crm.leads` before inserting.
- Include genuine leads in the morning digest as a daily summary.
- Reply buttons in the Telegram alert to mark a lead as contacted.
