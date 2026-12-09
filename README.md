# n8n Workflows

Production automation workflows built with [n8n](https://n8n.io) and running on my own self-hosted instance. They capture leads, monitor live demo apps, publish social media posts for clients, turn discovery calls into intake documents, answer questions about the business from Slack, and send alerts to Telegram, with every event stored in Postgres for history and reporting. A self-hosted AI agent ([Hermes](https://github.com/NousResearch/hermes-agent)) reads the numbers and writes a weekly report, plus an alert on any day something needs attention, with one idea to improve.

Each workflow is importable as JSON and has its own README with setup steps, credentials and example messages.

## Workflows

| Workflow | What it does | Trigger |
|---|---|---|
| [Lead Capture](workflows/lead-capture/) | Public contact form that validates each submission, saves it to a Supabase leads table, sends genuine leads to Telegram instantly, and collects spam into one silent daily digest so no real lead is lost. Website demo signups and quote requests arrive here too (copied by the signup Worker after Brevo), so every lead is in one table | n8n Form + webhook + daily schedule |
| [Demo Monitor](workflows/demo-monitor/) v1.4 | Checks every morning that each demo app on Render wakes up and opens (a Cloudflare Worker's check stands by in case n8n misses a run), keeps uptime history, flags slow pages, wake-up refusals and failure streaks, alerts only when a demo is down, sends a weekly summary, and alerts if the check never ran | Webhook + daily and weekly schedules |
| [Demo Alerts](workflows/demo-alerts/) v1.3 | Real-time Telegram alerts when a visitor wakes a sleeping demo, when it opens, and when it fails to start, sent by a Cloudflare Worker proxy in front of the demos | Webhook |
| [Social Publisher](workflows/social-publisher/) | Multi-client Facebook and Instagram publishing: onboarding and scheduling forms, a publisher that retries and alerts per platform, a daily preview and results refresh, and a weekly report per client with an AI-written analysis | n8n Forms + 15-minute, daily and weekly schedules |
| [Daily Analyst](workflows/daily-analyst/) | Collects the day's numbers from every system (posts and results, leads, demo uptime, workflow failures) every morning. On Mondays, and on days something needs action, a self-hosted Hermes Agent with memory writes a report to Telegram: what needs attention, week-over-week trends, one improvement idea and today's top action. Free models with automatic fallback | Daily schedule |
| [Intake Agent](workflows/intake-agent/) | Turns a discovery call transcript (from GoHighLevel) into the client's architecture and access document: Gemini extracts a structured intake (free OpenRouter model as fallback), a FastAPI service on the VPS checks it and writes the document, and a Slack message with Approve and Reject buttons lets a person sign it off before it is saved and shared as a file | Webhook + Slack buttons + daily cleanup |
| [NB Assistant](workflows/nb-assistant/) | Ask about the business from Slack (`/ask which demo was down this week?`): a free OpenRouter model (with fallback) calls the dashboard's read-only queries as tools through a Python service on the VPS and answers from the real numbers | Slack slash command |
| [News Watcher](workflows/news-watcher/) | Reads tech feeds (.NET, Windows, Microsoft security, n8n, AI agents, automation) and Lebanese official news every morning, has Gemini score what affects the software we run or our clients, and sends anything critical to Telegram right away. On Mondays it offers post ideas in Telegram: tap one and it writes the website post in English and Arabic as a GitHub pull request with a preview, you chat with the model to change it, and one tap publishes it | Daily and weekly schedules + Telegram |
| [Error Alerts](workflows/error-alerts/) | Shared error workflow: any failing workflow sends a Telegram alert with the workflow, the failed step, the error and a link to the execution | n8n Error Trigger |

New workflows start from [`_template`](workflows/_template/).

## Architecture

```mermaid
flowchart LR
    visitor([Website visitor])
    ghl([GoHighLevel call transcript])
    subgraph cf [Cloudflare Workers]
        checker[Standby demo checker]
        proxy[demo-proxy]
    end
    subgraph n8n [n8n, self-hosted]
        lead[Lead Capture]
        monitor[Demo Monitor]
        alerts[Demo Alerts]
        social[Social Publisher]
        analyst[Daily Analyst]
        intake[Intake Agent]
        assistant[NB Assistant]
        errors[Error Alerts]
    end
    subgraph vps [Python services on the VPS]
        intakesvc[Intake service, FastAPI]
        asksvc[Dashboards API, ask]
    end
    hermes[Hermes Agent, self-hosted]
    llm[Gemini / OpenRouter]
    demos([Demo apps on Render])
    meta([Facebook and Instagram])
    db[(Supabase Postgres)]
    tg[Telegram]
    slack[Slack]
    email[Email]

    visitor -- contact form --> lead
    visitor -- opens a demo --> proxy
    monitor -- daily wake and check --> demos
    proxy --> demos
    checker -. only if n8n missed the run .-> monitor
    proxy -- alert webhook --> alerts
    social -- posts and results --> meta
    social -- previews, failures, weekly report --> email
    ghl --> intake
    intake --> llm
    intake --> intakesvc
    intake -- approve / reject --> slack
    slack -- "/ask" --> assistant
    assistant --> asksvc
    asksvc --> llm
    asksvc --> db
    lead --> db
    monitor --> db
    alerts --> db
    social --> db
    intake --> db
    lead --> tg
    monitor --> tg
    alerts --> tg
    lead & monitor & alerts & social & analyst & intake & assistant -. on failure .-> errors
    errors --> tg
    db -- daily totals --> analyst
    analyst -- summary --> hermes
    hermes -- report --> analyst
    analyst --> tg
```

- **Cloudflare Workers** sit in front of the demos (the demo-proxy sends visitor alerts) and stand by: n8n records each run, and if it misses one, the Worker does the job instead and emails about it. The daily demo check runs from n8n because Render refuses to wake a free service for requests from Cloudflare's shared addresses.
- **n8n** validates every payload, stores it, decides what is worth a notification, and formats the message.
- **Supabase Postgres** keeps the full history (leads, health checks, alerts) in separate schemas with row level security on.
- **Telegram** is the notification channel: loud for problems that need action, silent for reports and digests. Client-facing messages (post previews, failures, weekly reports) go by email.
- **Slack** is where a person approves an intake document and asks the NB Assistant questions.
- **Python services on the VPS** do the work that is easier in code than in nodes: the Intake service checks the extracted JSON and writes the document, and the Dashboards API runs the read-only queries the NB Assistant asks for.
- **Hermes Agent** runs next to n8n with every tool except memory turned off. Its API is reachable only from n8n; it also has its own Telegram bot that answers only my account. n8n does the data work with fixed queries; the agent only reads the totals and writes the report.

## Tech used

| Area | Tools |
|---|---|
| Automation | n8n (Form, Webhook, Schedule and Error triggers, Code nodes in JavaScript, Postgres, Telegram, Email) |
| Services | Python (FastAPI) on the VPS for the Intake Agent and the NB Assistant |
| Edge | Cloudflare Workers (TypeScript) |
| Database | Supabase Postgres, SQL views and indexes |
| AI | Hermes Agent (Nous Research), self-hosted in Docker, for the Daily Analyst; Gemini with free OpenRouter models as fallback for the Intake Agent, free OpenRouter models for the NB Assistant, Gemini for the Social Publisher's weekly analysis (the report goes out without it if Gemini is down) |
| Integrations | Meta Graph API (Facebook Pages, Instagram), Slack (slash command, interactive buttons), GoHighLevel webhooks |
| Notifications | Telegram Bot API, Slack, email |
| Hosting | Docker Compose on an Oracle Cloud Arm VM, Caddy for automatic HTTPS |

## How the workflows are built

- **Secure webhooks**: every webhook checks a shared secret header and validates the payload before anything is stored.
- **Fast replies**: webhooks answer `202` right away, then do the work, so the sender is never kept waiting.
- **Safe retries**: unique keys in Postgres mean a repeated delivery is ignored instead of duplicated.
- **Parameterized SQL**: no user input is ever pasted into a query.
- **Nothing fails silently**: a missed-run check catches a sender that stopped reporting, and Error Alerts covers every other failure.
- **No secrets in the repo**: workflows reference n8n credentials by name only.
- **Settings in one place**: each workflow keeps its chat ID, addresses and thresholds in one **Settings** node, and takes its time zone from the workflow settings, so it can be installed for another business without hunting through nodes.

## Use it for your business

The same patterns fit most small business automation needs:

- **Lead handling**: website or landing page forms straight into a database and your phone, with spam filtering and follow-up reminders.
- **Monitoring**: uptime, slow pages or failed jobs for your website, store or internal tools, with a daily report instead of manual checks.
- **Alerts and reports**: the right message to the right person on Telegram, Slack or email, plus daily and weekly summaries from your own data.
- **Connecting your tools**: forms, CRMs, spreadsheets, databases and APIs linked without copy and paste.

You can import any workflow here and adapt it yourself, or contact me to have it set up and customized for your business.

## Importing a workflow

1. Download `workflow.json` from the workflow's folder.
2. In n8n: **Workflows > Create workflow**, then the **⋯** menu > **Import from File**.
3. Run the workflow's `setup.sql` in Supabase, if it has one.
4. Create the credentials listed in that workflow's README and select them in the matching nodes.
5. Fill in the **Settings** node, and in the workflow's settings (the **⋯** menu > Settings) set the **Timezone** and **Error workflow** = Error Alerts.
6. Publish it, then run the tests in its README.

## Repository layout

```
workflows/
  <workflow-name>/
    workflow.json   importable n8n workflow
    README.md       what it does, setup, credentials needed
    setup.sql       database tables, if the workflow stores data
  _template/        starting point for new workflows
infra/              hosting config for the n8n instance
```

## Hosting

The instance runs n8n in Docker on an Oracle Cloud Always Free Arm VM, with Caddy for automatic HTTPS and a Supabase Postgres database for workflows and credentials. Config is in [`infra/`](infra/).

## Roadmap

Planned improvements. Done items are ticked, then moved into the sections above.

**Repository**

- [ ] One Settings node in Daily Analyst, Intake Agent and NB Assistant too (done in Lead Capture, Demo Monitor, Demo Alerts, Error Alerts and Social Publisher)
- [ ] Screenshots of each workflow canvas and example Telegram messages
- [ ] Contact link to [nb-systems.naja.live](https://nb-systems.naja.live)

**Lead Capture**

- [ ] Auto-reply email to the visitor
- [ ] Duplicate check: look up the email before saving a new lead
- [ ] Genuine leads included in the morning digest as a daily summary

**Monitoring**

- [ ] External watchdog for the n8n server itself, so an outage that stops Error Alerts is still reported

## Author

Naja Boughader · [GitHub](https://github.com/Naja-crtl) · [LinkedIn](https://www.linkedin.com/in/naja-bou-ghader-1a2822249)
