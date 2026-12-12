-- ============================================================================
-- 0025 — Agent tokens get a request limit: 60 MCP requests a minute per token.
--
-- Counted here because the MCP server keeps no memory between requests (a Cloudflare function).
-- agent_token_auth() counts every lookup in a one-minute window and says when the token is over.
-- The server then answers 429 and does nothing, so a confused agent can't flood a project.
-- ============================================================================

alter table public.agent_tokens
  add column rate_window_start timestamptz,
  add column rate_count        integer not null default 0;

-- the return type changes (over_limit), so the old function goes first
drop function public.agent_token_auth(text);

create function public.agent_token_auth(token_hash text)
returns table (token_id uuid, user_id uuid, scope text, name text, over_limit boolean)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  hit   public.agent_tokens;
  used  integer;
  per_minute constant integer := 60;
begin
  if token_hash is null or token_hash !~ '^[a-f0-9]{64}$' then
    return;
  end if;

  -- one atomic step: two requests at the same moment can't both slip under the limit
  update public.agent_tokens t set
    rate_count = case when t.rate_window_start is null or t.rate_window_start < now() - interval '1 minute'
                      then 1 else t.rate_count + 1 end,
    rate_window_start = case when t.rate_window_start is null or t.rate_window_start < now() - interval '1 minute'
                             then now() else t.rate_window_start end,
    last_used_at = now()
  where t.token_hash = agent_token_auth.token_hash
    and t.revoked_at is null
    and (t.expires_at is null or t.expires_at > now())
  returning * into hit;

  if not found then
    return;
  end if;

  used := hit.rate_count;
  return query select hit.id, hit.user_id, hit.scope, hit.name, used > per_minute;
end;
$$;

revoke execute on function public.agent_token_auth(text) from public;
grant execute on function public.agent_token_auth(text) to anon, authenticated;
