-- ============================================================================
-- 0026 — Which agent uses a token. An MCP client names itself when it connects (clientInfo.name,
-- e.g. "claude-code"); the MCP server records it so Settings → Connected agents can show who is
-- connected. Together with last_used_at (touched on every request) that gives "Active now".
-- ============================================================================

alter table public.agent_tokens
  add column client_name text check (char_length(client_name) <= 80),
  add column client_seen_at timestamptz;

grant select (client_name, client_seen_at) on public.agent_tokens to authenticated;

-- Called by the MCP server, acting as the agent: it can only label the token it is using.
create or replace function public.set_agent_client(client text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  tid text := auth.jwt() ->> 'agent_token_id';
begin
  if tid is null or tid = '' then
    raise exception 'only an agent call can name its client' using errcode = '42501';
  end if;
  update public.agent_tokens t
  set client_name = left(btrim(coalesce(client, '')), 80), client_seen_at = now()
  where t.id = tid::uuid and t.user_id = auth.uid() and t.revoked_at is null;
end;
$$;

revoke execute on function public.set_agent_client(text) from public, anon;
grant execute on function public.set_agent_client(text) to authenticated;
