-- ============================================================================
-- 0024 — Agent tokens: a key a person makes in Settings so an AI agent can act for them over MCP.
--
-- The token is shown once and only its SHA-256 is kept. The MCP server looks a token up with
-- agent_token_auth(), then talks to the database as that person with a short-lived JWT that carries
-- an agent_token_id claim, so every RLS rule and role check applies to the agent exactly as to them.
-- A call carrying that claim can't make, list or revoke tokens: only the person, signed in, can.
-- ============================================================================

create table public.agent_tokens (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 60),
  token_hash    text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  prefix        text not null,
  scope         text not null check (scope in ('read', 'write')),
  expires_at    timestamptz,
  last_used_at  timestamptz,
  revoked_at    timestamptz,
  created_at    timestamptz not null default now()
);

create index agent_tokens_user_idx on public.agent_tokens (user_id) where revoked_at is null;

-- True when the request comes from an agent token, not from the person signed in to the app.
create or replace function public.is_agent_call()
returns boolean
language sql
stable
as $$
  select coalesce(auth.jwt() ->> 'agent_token_id', '') <> '';
$$;

alter table public.agent_tokens enable row level security;

-- You see your own tokens, from the app only. Writes go through the functions below.
create policy agent_tokens_select on public.agent_tokens
  for select to authenticated
  using (user_id = auth.uid() and not public.is_agent_call());

revoke all on public.agent_tokens from public, anon, authenticated;
-- token_hash is left out: not even its owner can read it back
grant select (id, name, prefix, scope, expires_at, last_used_at, revoked_at, created_at)
  on public.agent_tokens to authenticated;

-- Make a token. Returns {id, token, prefix, scope, expires_at}; the token is never shown again.
create or replace function public.create_agent_token(
  token_name      text,
  token_scope     text default 'read',
  expires_in_days integer default 90
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  me       uuid := auth.uid();
  clean    text := btrim(coalesce(token_name, ''));
  secret   text;
  made     public.agent_tokens;
begin
  if me is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'sign in to create an agent token' using errcode = '42501';
  end if;
  if public.is_agent_call() then
    raise exception 'an agent can''t create agent tokens' using errcode = '42501';
  end if;
  if char_length(clean) not between 1 and 60 then
    raise exception 'give the token a name of 1 to 60 characters' using errcode = '22023';
  end if;
  if token_scope not in ('read', 'write') then
    raise exception 'scope must be read or write' using errcode = '22023';
  end if;
  if expires_in_days is not null and expires_in_days not between 1 and 365 then
    raise exception 'a token lasts 1 to 365 days, or never expires' using errcode = '22023';
  end if;
  if (select count(*) from public.agent_tokens t
      where t.user_id = me and t.revoked_at is null
        and (t.expires_at is null or t.expires_at > now())) >= 20 then
    raise exception 'you have 20 active agent tokens: revoke one first' using errcode = '54000';
  end if;

  -- two v4 UUIDs: 244 random bits
  secret := 'nvt_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');

  insert into public.agent_tokens (user_id, name, token_hash, prefix, scope, expires_at)
  values (
    me,
    clean,
    encode(sha256(convert_to(secret, 'UTF8')), 'hex'),
    left(secret, 12),
    token_scope,
    case when expires_in_days is null then null else now() + make_interval(days => expires_in_days) end)
  returning * into made;

  return jsonb_build_object(
    'id', made.id,
    'token', secret,
    'prefix', made.prefix,
    'scope', made.scope,
    'expires_at', made.expires_at);
end;
$$;

-- Revoke one of your tokens. It stops working on the agent's next call. Returns false if not yours.
create or replace function public.revoke_agent_token(token_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or public.is_agent_call() then
    raise exception 'sign in to revoke an agent token' using errcode = '42501';
  end if;
  update public.agent_tokens t set revoked_at = now()
  where t.id = token_id and t.user_id = auth.uid() and t.revoked_at is null;
  return found;
end;
$$;

-- For the MCP server: who does this token belong to? Takes the SHA-256 (hex) of the token, never the
-- token itself. Returns no row when it is unknown, revoked or expired. Open to anon because the
-- server has no session yet; a hash of 244 random bits can't be guessed.
create or replace function public.agent_token_auth(token_hash text)
returns table (token_id uuid, user_id uuid, scope text, name text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  hit public.agent_tokens;
begin
  if token_hash is null or token_hash !~ '^[a-f0-9]{64}$' then
    return;
  end if;

  select * into hit from public.agent_tokens t
  where t.token_hash = agent_token_auth.token_hash
    and t.revoked_at is null
    and (t.expires_at is null or t.expires_at > now());
  if not found then
    return;
  end if;

  -- at most one write a minute per token, so a busy agent doesn't rewrite the row on every call
  if hit.last_used_at is null or hit.last_used_at < now() - interval '1 minute' then
    update public.agent_tokens t set last_used_at = now() where t.id = hit.id;
  end if;

  return query select hit.id, hit.user_id, hit.scope, hit.name;
end;
$$;

revoke execute on function public.create_agent_token(text, text, integer) from public, anon;
grant execute on function public.create_agent_token(text, text, integer) to authenticated;
revoke execute on function public.revoke_agent_token(uuid) from public, anon;
grant execute on function public.revoke_agent_token(uuid) to authenticated;
revoke execute on function public.agent_token_auth(text) from public;
grant execute on function public.agent_token_auth(text) to anon, authenticated;
grant execute on function public.is_agent_call() to anon, authenticated;
