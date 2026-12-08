#!/usr/bin/env bash
# Comments through PostgREST with real JWTs: an admin, a member, a guest and a stranger.
#   npm run db:verify      (requires: npm run db:start)
set -euo pipefail

ANON="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0"
API="${SUPABASE_API_URL:-http://127.0.0.1:54321}"
J="Content-Type: application/json"
PASS=0
FAIL=0

ok ()  { PASS=$((PASS+1)); printf '  \033[32m✓\033[0m %s\n' "$1"; }
bad () { FAIL=$((FAIL+1)); printf '  \033[31m✗\033[0m %s\n     expected: %s\n     actual:   %s\n' "$1" "$2" "$3"; }
is ()  { [ "$2" = "$3" ] && ok "$1" || bad "$1" "$2" "$3"; }
uuid () { python3 -c "import uuid;print(uuid.uuid4())"; }
py ()  { python3 -c "import sys,json;d=json.load(sys.stdin);print($1)"; }

RUN=$(date +%s)
# usage: account NAME — signs up NAME-$RUN and prints its token
account () {
  local cred="{\"email\":\"$1-$RUN@example.com\",\"password\":\"password123\"}"
  curl -s -X POST "$API/auth/v1/signup" -H "apikey: $ANON" -H "$J" -d "$cred" </dev/null > /dev/null
  curl -s -X POST "$API/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H "$J" -d "$cred" </dev/null | py "d['access_token']"
}
uid_of () { curl -s "$API/auth/v1/user" -H "apikey: $ANON" -H "Authorization: Bearer $1" </dev/null | py "d['id']"; }
name_of () { curl -s "$API/rest/v1/profiles?select=display_name&user_id=eq.$2" -H "apikey: $ANON" -H "Authorization: Bearer $1" </dev/null | py "d[0]['display_name']"; }
rpc_as () { curl -s -X POST "$API/rest/v1/rpc/$2" -H "apikey: $ANON" -H "Authorization: Bearer $1" -H "$J" -d "$3" </dev/null; }

ADMIN=$(account c-admin); MEMBER=$(account c-member); GUEST=$(account c-guest); STRANGER=$(account c-stranger)

WS=$(uuid); NOTE=$(uuid); BLK=$(uuid)
rpc_as "$ADMIN" sync_push "{\"device\":\"admin-laptop\",\"ops\":[
  {\"id\":\"c1\",\"entity\":\"workspace\",\"entityId\":\"$WS\",\"type\":\"CreateWorkspace\",\"version\":1,\"payload\":{\"name\":\"Comments\"}},
  {\"id\":\"c2\",\"entity\":\"note\",\"entityId\":\"$NOTE\",\"type\":\"CreateNote\",\"version\":1,\"payload\":{\"workspace_id\":\"$WS\",\"title\":\"Launch\",\"type\":\"single\"}},
  {\"id\":\"c3\",\"entity\":\"block\",\"entityId\":\"$BLK\",\"type\":\"CreateBlock\",\"version\":1,\"payload\":{\"note_id\":\"$NOTE\",\"type\":\"paragraph\",\"text\":\"Buy the domain\",\"position\":1}}]}" > /dev/null

# usage: join TOKEN ROLE — the admin shares the project and the invitee accepts
join () {
  local body
  body=$(python3 -c "import json,sys;print(json.dumps({'ws':sys.argv[1],'member_name':sys.argv[2],'member_role':sys.argv[3]}))" "$WS" "$(name_of "$1" "$(uid_of "$1")")" "$2")
  rpc_as "$ADMIN" share_workspace "$body" > /dev/null
  rpc_as "$1" respond_to_invitation "{\"ws\":\"$WS\",\"accept\":true}" > /dev/null
}
join "$MEMBER" member
join "$GUEST" guest

# usage: doc ID BODY [key=value…] — a comment as JSON; built in python because bash brace-expands inline JSON inside $( )
doc () {
  python3 -c "
import json,sys
d={'id':sys.argv[1],'note_id':sys.argv[2],'block_id':sys.argv[3],'body':sys.argv[4]}
for kv in sys.argv[5:]:
  k,v=kv.split('=',1); d[k]=None if v=='null' else v
print(json.dumps(d))" "$1" "$NOTE" "$BLK" "$2" "${@:3}"
}
# usage: send TOKEN JSON — upserts the way the app does, prints the HTTP status
send () {
  curl -s -o /dev/null -w "%{http_code}" -X POST "$API/rest/v1/comments?on_conflict=id" -H "apikey: $ANON" -H "Authorization: Bearer $1" -H "$J" \
    -H "Prefer: resolution=merge-duplicates,return=representation" -d "$2" </dev/null
}
patch () {
  curl -s -o /dev/null -w "%{http_code}" -X PATCH "$API/rest/v1/comments?id=eq.$2" -H "apikey: $ANON" -H "Authorization: Bearer $1" -H "$J" -d "$3" </dev/null
}
read_as () { curl -s "$API/rest/v1/comments?select=*&id=eq.$2" -H "apikey: $ANON" -H "Authorization: Bearer $1" </dev/null; }

echo "comments: anyone in the project comments, guests included"

C1=$(uuid)
is "a guest can add a comment" "201" "$(send "$GUEST" "$(doc "$C1" 'Is this .com or .io?')")"
ROW=$(read_as "$MEMBER" "$C1")
is "a member reads it" "Is this .com or .io?" "$(echo "$ROW" | py "d[0]['body'] if d else 'NOTHING'")"
is "the server names the author" "$(name_of "$GUEST" "$(uid_of "$GUEST")")" "$(echo "$ROW" | py "d[0]['author_name']")"
is "and stamps their role" "guest" "$(echo "$ROW" | py "d[0]['author_role']")"
is "and their id" "$(uid_of "$GUEST")" "$(echo "$ROW" | py "d[0]['author_id']")"
is "a stranger reads nothing" "0" "$(read_as "$STRANGER" "$C1" | py "len(d)")"
refused () { case "$1" in 401|403) echo True ;; *) echo "False ($1)" ;; esac; }
is "a stranger cannot comment" "True" "$(refused "$(send "$STRANGER" "$(doc "$(uuid)" hi)")")"
is "a forged author name is refused" "True" "$(refused "$(send "$GUEST" "$(doc "$(uuid)" hi 'author_name=The Admin')")")"
is "an empty comment is refused" "400" "$(send "$MEMBER" "$(doc "$(uuid)" '')")"

echo "only the author edits; an admin may delete"
is "the author edits through the same upsert" "200" "$(send "$GUEST" "$(doc "$C1" 'Is it .com?')")"
is "and the edit lands" "Is it .com?" "$(read_as "$ADMIN" "$C1" | py "d[0]['body']")"
is "the author is unchanged by the edit" "guest" "$(read_as "$ADMIN" "$C1" | py "d[0]['author_role']")"
patch "$MEMBER" "$C1" '{"body":"Member was here"}' > /dev/null
is "a member cannot edit someone else's comment" "Is it .com?" "$(read_as "$ADMIN" "$C1" | py "d[0]['body']")"
patch "$ADMIN" "$C1" '{"body":"Admin was here"}' > /dev/null
is "nor can an admin" "Is it .com?" "$(read_as "$ADMIN" "$C1" | py "d[0]['body']")"
patch "$MEMBER" "$C1" '{"deleted_at":"2026-01-01T00:00:00Z"}' > /dev/null
is "a member cannot delete someone else's comment" "None" "$(read_as "$ADMIN" "$C1" | py "d[0]['deleted_at']")"
patch "$ADMIN" "$C1" '{"deleted_at":"2026-01-01T00:00:00Z"}' > /dev/null
DEL=$(read_as "$ADMIN" "$C1" | py "d[0]['deleted_at']")
is "an admin can delete it" "True" "$(python3 -c "print('$DEL' != 'None')")"
is "stamped with the server's time, not the client's" "False" "$(python3 -c "print('$DEL'.startswith('2026-01-01'))")"
send "$GUEST" "$(doc "$C1" 'Back again' deleted_at=null)" > /dev/null
is "an offline edit cannot bring a deleted comment back" "Is it .com?|True" \
   "$(read_as "$ADMIN" "$C1" | py "d[0]['body'] + '|' + str(d[0]['deleted_at'] is not None)")"

C2=$(uuid)
send "$MEMBER" "$(doc "$C2" Mine)" > /dev/null
send "$MEMBER" "$(doc "$C2" Mine deleted_at=2026-01-01T00:00:00Z)" > /dev/null
is "the author can delete their own" "True" "$(read_as "$MEMBER" "$C2" | py "d[0]['deleted_at'] is not None")"

echo "a page's comments go with the page"
rpc_as "$ADMIN" sync_push "{\"device\":\"admin-laptop\",\"ops\":[{\"id\":\"c4\",\"entity\":\"note\",\"entityId\":\"$NOTE\",\"type\":\"PurgeNote\",\"version\":2,\"payload\":{}}]}" > /dev/null
is "deleting the page forever removes its comments" "0" "$(read_as "$ADMIN" "$C2" | py "len(d)")"

echo ""
printf '%s passed, %s failed\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ] || exit 1
