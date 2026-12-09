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

-- One row per weekly post draft (a pull request on the website repo).
-- topic: 'news:<item id>' or the evergreen topic text, so no topic is written twice.
create table if not exists news.drafts (
  id         bigint generated always as identity primary key,
  topic      text not null unique,
  item_id    bigint references news.items (id),
  title      text not null,
  pr_url     text,
  created_at timestamptz not null default now()
);

-- Data API is off for this project, but keep RLS on as a second layer.
alter table news.items enable row level security;
alter table news.drafts enable row level security;
