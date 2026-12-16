-- Chainline 4.0 Database Migration: Cross-device sync for Topic Notes & System Design Notes
-- Additive & idempotent: safe to run multiple times, preserves all existing data.
-- Run this in the Supabase SQL Editor.

-- =============================================================================
-- 1. Tables & Row Level Security
-- =============================================================================

create table if not exists topic_notes (
  user_id uuid references app_users(id) on delete cascade,
  id text not null,
  topic text not null,
  title text not null,
  content text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists sd_notes (
  user_id uuid references app_users(id) on delete cascade,
  slug text not null,
  content text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, slug)
);

alter table topic_notes enable row level security;
alter table sd_notes enable row level security;

revoke all on topic_notes, sd_notes from anon, authenticated;

-- =============================================================================
-- 2. RPC Functions
-- =============================================================================

create or replace function get_notes(p_username text, p_pin_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  v_id := _auth(p_username, p_pin_hash);
  return jsonb_build_object(
    'topic_notes', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', t.id,
          'topic', t.topic,
          'title', t.title,
          'content', t.content,
          'createdAt', t.created_at,
          'updatedAt', t.updated_at
        )
        order by t.updated_at desc
      )
      from topic_notes t where t.user_id = v_id
    ), '[]'::jsonb),
    'sd_notes', coalesce((
      select jsonb_object_agg(s.slug, s.content)
      from sd_notes s where s.user_id = v_id and length(s.content) > 0
    ), '{}'::jsonb)
  );
end $$;

create or replace function save_topic_note(
  p_username text,
  p_pin_hash text,
  p_id text,
  p_topic text,
  p_title text,
  p_content text,
  p_created_at timestamptz default null,
  p_updated_at timestamptz default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  v_id := _auth(p_username, p_pin_hash);
  insert into topic_notes(user_id, id, topic, title, content, created_at, updated_at)
  values (
    v_id,
    p_id,
    coalesce(nullif(trim(p_topic), ''), 'General'),
    coalesce(nullif(trim(p_title), ''), 'Untitled'),
    coalesce(p_content, ''),
    coalesce(p_created_at, now()),
    coalesce(p_updated_at, now())
  )
  on conflict (user_id, id) do update set
    topic = excluded.topic,
    title = excluded.title,
    content = excluded.content,
    updated_at = excluded.updated_at;
  return jsonb_build_object('ok', true);
end $$;

create or replace function delete_topic_note(p_username text, p_pin_hash text, p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  v_id := _auth(p_username, p_pin_hash);
  delete from topic_notes where user_id = v_id and id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function save_sd_note(p_username text, p_pin_hash text, p_slug text, p_content text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  v_id := _auth(p_username, p_pin_hash);
  if coalesce(p_content, '') = '' then
    delete from sd_notes where user_id = v_id and slug = p_slug;
  else
    insert into sd_notes(user_id, slug, content, updated_at)
    values (v_id, p_slug, p_content, now())
    on conflict (user_id, slug) do update set
      content = excluded.content,
      updated_at = now();
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Bulk upload for existing browser localStorage notes without overwriting newer cloud rows
create or replace function sync_local_notes(
  p_username text,
  p_pin_hash text,
  p_topic_notes jsonb,
  p_sd_notes jsonb
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_item jsonb;
  v_slug text;
  v_val text;
begin
  v_id := _auth(p_username, p_pin_hash);

  if p_topic_notes is not null and jsonb_typeof(p_topic_notes) = 'array' then
    for v_item in select * from jsonb_array_elements(p_topic_notes)
    loop
      if coalesce(v_item->>'id', '') <> '' and coalesce(trim(v_item->>'title'), '') <> '' then
        insert into topic_notes(user_id, id, topic, title, content, created_at, updated_at)
        values (
          v_id,
          v_item->>'id',
          coalesce(nullif(trim(v_item->>'topic'), ''), 'General'),
          trim(v_item->>'title'),
          coalesce(v_item->>'content', ''),
          coalesce((v_item->>'createdAt')::timestamptz, now()),
          coalesce((v_item->>'updatedAt')::timestamptz, now())
        )
        on conflict (user_id, id) do update set
          topic = excluded.topic,
          title = excluded.title,
          content = excluded.content,
          updated_at = excluded.updated_at
        where excluded.updated_at > topic_notes.updated_at;
      end if;
    end loop;
  end if;

  if p_sd_notes is not null and jsonb_typeof(p_sd_notes) = 'object' then
    for v_slug, v_val in select key, value from jsonb_each_text(p_sd_notes)
    loop
      if coalesce(v_slug, '') <> '' and coalesce(v_val, '') <> '' then
        insert into sd_notes(user_id, slug, content, updated_at)
        values (v_id, v_slug, v_val, now())
        on conflict (user_id, slug) do nothing;
      end if;
    end loop;
  end if;

  return get_notes(p_username, p_pin_hash);
end $$;

grant execute on function
  get_notes(text, text),
  save_topic_note(text, text, text, text, text, text, timestamptz, timestamptz),
  delete_topic_note(text, text, text),
  save_sd_note(text, text, text, text),
  sync_local_notes(text, text, jsonb, jsonb)
to anon;
