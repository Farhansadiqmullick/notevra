#!/usr/bin/env bash
# Agent tokens through PostgREST with real JWTs: an owner, a stranger, and an agent acting for the owner.
#   npm run db:verify      (requires: npm run db:start)
set -euo pipefail

# the Supabase CLI's fixed local publishable key
ANON="${SUPABASE_ANON_KEY:-sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH}"
# the local signing key the stack runs with (supabase/signing_keys.json)
KEYS="${SUPABASE_SIGNING_KEYS:-$(dirname "$0")/../signing_keys.json}"
API="${SUPABASE_API_URL:-http://127.0.0.1:54321}"
J="Content-Type: application/json"
PASS=0
FAIL=0

ok ()  { PASS=$((PASS+1)); printf '  \033[32m✓\033[0m %s\n' "$1"; }
bad () { FAIL=$((FAIL+1)); printf '  \033[31m✗\033[0m %s\n     expected: %s\n     actual:   %s\n' "$1" "$2" "$3"; }
is ()  { [ "$2" = "$3" ] && ok "$1" || bad "$1" "$2" "$3"; }
has () { case "$3" in *"$2"*) ok "$1" ;; *) bad "$1" "…$2…" "$3" ;; esac; }
py ()  { python3 -c "import sys,json;d=json.load(sys.stdin);print($1)"; }
sha () { python3 -c "import hashlib,sys;print(hashlib.sha256(sys.argv[1].encode()).hexdigest())" "$1"; }

RUN=$(date +%s)
account () {
  local cred="{\"email\":\"$1-$RUN@example.com\",\"password\":\"password123\"}"
  curl -s -X POST "$API/auth/v1/signup" -H "apikey: $ANON" -H "$J" -d "$cred" </dev/null > /dev/null
  curl -s -X POST "$API/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H "$J" -d "$cred" </dev/null | py "d['access_token']"
}
uid_of () { curl -s "$API/auth/v1/user" -H "apikey: $ANON" -H "Authorization: Bearer $1" </dev/null | py "d['id']"; }
rpc_as () { curl -s -X POST "$API/rest/v1/rpc/$2" -H "apikey: $ANON" -H "Authorization: Bearer $1" -H "$J" -d "$3" </dev/null; }
get_as () { curl -s "$API/rest/v1/$2" -H "apikey: $ANON" -H "Authorization: Bearer $1" </dev/null; }

# usage: agent_jwt USER_ID TOKEN_ID — the short-lived JWT the MCP server signs to act for USER_ID
agent_jwt () {
  node - "$KEYS" "$1" "$2" <<'JS'
const crypto = require('node:crypto');
const [file, sub, tid] = process.argv.slice(2);
const keys = JSON.parse(require('node:fs').readFileSync(file, 'utf8'));
const jwk = Array.isArray(keys) ? keys[0] : keys;
const b = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const head = b({ alg: 'ES256', typ: 'JWT', kid: jwk.kid });
const body = b({ sub, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 300, agent_token_id: tid, agent_scope: 'write' });
const key = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
console.log(`${head}.${body}.${sig}`);
JS
}

OWNER=$(account t-owner); STRANGER=$(account t-stranger)
OWNER_ID=$(uid_of "$OWNER")

echo "Making a token"
MADE=$(rpc_as "$OWNER" create_agent_token '{"token_name":"My Claude","token_scope":"write","expires_in_days":30}')
TOKEN=$(echo "$MADE" | py "d['token']")
TOKEN_ID=$(echo "$MADE" | py "d['id']")
has "the token starts with nvt_" "nvt_" "$TOKEN"
is  "the token is 68 characters" "68" "${#TOKEN}"
is  "scope is write" "write" "$(echo "$MADE" | py "d['scope']")"
has "a bad scope is refused" "scope must be read or write" "$(rpc_as "$OWNER" create_agent_token '{"token_name":"x","token_scope":"admin"}')"
has "an empty name is refused" "1 to 60 characters" "$(rpc_as "$OWNER" create_agent_token '{"token_name":"  "}')"
has "a 1000-day token is refused" "1 to 365 days" "$(rpc_as "$OWNER" create_agent_token '{"token_name":"x","expires_in_days":1000}')"
has "anon can't make a token" "permission denied" "$(rpc_as "$ANON" create_agent_token '{"token_name":"x"}')"

echo "Looking a token up (what the MCP server does)"
HIT=$(rpc_as "$ANON" agent_token_auth "{\"token_hash\":\"$(sha "$TOKEN")\"}")
is "the hash finds the owner" "$OWNER_ID" "$(echo "$HIT" | py "d[0]['user_id']")"
is "and the scope" "write" "$(echo "$HIT" | py "d[0]['scope']")"
is "a wrong token finds nothing" "[]" "$(rpc_as "$ANON" agent_token_auth "{\"token_hash\":\"$(sha nvt_wrong)\"}")"
is "the raw token is not accepted" "[]" "$(rpc_as "$ANON" agent_token_auth "{\"token_hash\":\"$TOKEN\"}")"
LAST=$(get_as "$OWNER" "agent_tokens?select=last_used_at&id=eq.$TOKEN_ID" | py "d[0]['last_used_at'] is not None")
is "last used is recorded" "True" "$LAST"

echo "Who can see tokens"
is  "the owner sees it" "My Claude" "$(get_as "$OWNER" "agent_tokens?select=name&id=eq.$TOKEN_ID" | py "d[0]['name']")"
is  "a stranger doesn't" "[]" "$(get_as "$STRANGER" "agent_tokens?select=name&id=eq.$TOKEN_ID")"
has "nobody can read the hash back" "permission denied" "$(get_as "$OWNER" "agent_tokens?select=token_hash")"

echo "An agent can't manage tokens"
AGENT=$(agent_jwt "$OWNER_ID" "$TOKEN_ID")
has "an agent can't make a token" "can't create agent tokens" "$(rpc_as "$AGENT" create_agent_token '{"token_name":"sneaky"}')"
is  "an agent can't list tokens" "[]" "$(get_as "$AGENT" "agent_tokens?select=name")"
has "an agent can't revoke a token" "sign in to revoke" "$(rpc_as "$AGENT" revoke_agent_token "{\"token_id\":\"$TOKEN_ID\"}")"

echo "Revoking"
is "a stranger can't revoke it" "false" "$(rpc_as "$STRANGER" revoke_agent_token "{\"token_id\":\"$TOKEN_ID\"}")"
is "the owner can" "true" "$(rpc_as "$OWNER" revoke_agent_token "{\"token_id\":\"$TOKEN_ID\"}")"
is "a revoked token finds nothing" "[]" "$(rpc_as "$ANON" agent_token_auth "{\"token_hash\":\"$(sha "$TOKEN")\"}")"

echo
printf '%d passed, %d failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
