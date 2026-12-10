-- News Watcher: run once in the Supabase SQL Editor before importing the workflow.

create schema if not exists news;

-- One row per news link found. The unique url means a story seen again tomorrow is not stored twice.
create table if not exists news.items (
  id           bigint generated always as identity primary key,
  url          text not null unique,
  title        text not null,
  source       text,
  feed         text not null,           -- which feed in Settings found it
  summary      text,                    -- first lines of the item (RSS feeds; Google News gives only the title)
  published_at timestamptz,
  found_at     timestamptz not null default now(),
  score        smallint check (score between 0 and 10), -- null until the AI has scored it
  area         text,                    -- what it affects: a key of "areas" in Settings (dotnet, windows, n8n, ai, clients, ...)
  why          text,                    -- one sentence: what it affects and what to do
  for_clients  boolean,                 -- worth a website post for business owners
  idea         text,                    -- the post idea, if for_clients
  used_in_post timestamptz              -- set once a post draft was written about it
);
create index if not exists items_found_idx on news.items (found_at desc);
create index if not exists items_unscored_idx on news.items (found_at) where score is null;

-- One row per post draft (a pull request on the website repo), with its files and the chat about it.
-- topic: 'news:<item id>' or the evergreen topic text. A topic is written once, unless its draft was skipped.
create table if not exists news.drafts (
  id         bigint generated always as identity primary key,
  topic      text not null,
  item_id    bigint references news.items (id),
  title      text not null,
  pr_url     text,
  created_at timestamptz not null default now()
);

-- v2 (Telegram: choose, chat, publish). Safe to run again on an existing install.
alter table news.drafts
  add column if not exists pr_number     integer,
  add column if not exists branch        text,
  add column if not exists name          text,          -- file name without .md, also the post's address
  add column if not exists md_en         text,          -- the current files, as on the branch
  add column if not exists md_ar         text,
  add column if not exists sha_en        text,          -- their GitHub blob ids, needed to update them
  add column if not exists sha_ar        text,
  add column if not exists linkedin      text,
  add column if not exists status        text not null default 'open',
  add column if not exists messages      jsonb not null default '[]'::jsonb, -- the chat: [{role: editor|writer, text}]
  add column if not exists tg_message_id bigint,         -- the Telegram message replies are matched to
  add column if not exists models        jsonb not null default '[]'::jsonb; -- the AI models that wrote it (first draft, then chat rewrites); for us only
alter table news.drafts drop constraint if exists drafts_topic_key;
alter table news.drafts drop constraint if exists drafts_status_check;
alter table news.drafts add constraint drafts_status_check check (status in ('writing', 'open', 'published', 'skipped')); -- writing: topic reserved while the first draft is written
create unique index if not exists drafts_topic_once on news.drafts (topic) where status <> 'skipped';
create index if not exists drafts_open_idx on news.drafts (id desc) where status = 'open';

-- Data API is off for this project, but keep RLS on as a second layer.
alter table news.items enable row level security;
alter table news.drafts enable row level security;
