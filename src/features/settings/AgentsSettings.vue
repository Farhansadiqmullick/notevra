<script setup lang="ts">
// Connected agents: make, copy and revoke the tokens an AI agent uses to work in Notevra over MCP.
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { useAuthStore } from '@/stores/auth.store';
import { useUiStore } from '@/stores/ui.store';
import { useNoticeStore } from '@/stores/notice.store';
import BaseButton from '@/components/primitives/BaseButton.vue';
import { ago } from '@/utils/relativeTime';
import {
  listAgentTokens, createAgentToken, revokeAgentToken, tokenStatus, listAgentChanges, isActiveNow, agentLabel,
  type AgentToken, type AgentScope, type NewAgentToken, type AgentChange,
} from '@/services/agentToken.service';
import { AGENTS, agentSetup, mcpServerUrl, type AgentKind } from '@/services/agentSetup';

const auth = useAuthStore();
const ui = useUiStore();
const notice = useNoticeStore();

const tokens = ref<AgentToken[]>([]);
const loading = ref(false);
const loadError = ref('');

const name = ref('');
const scope = ref<AgentScope>('read');
const days = ref<string>('90'); // a <select> value; 'never' means no expiry
const creating = ref(false);
const createError = ref('');

/** the token just made: shown once, until the person dismisses it */
const fresh = ref<NewAgentToken | null>(null);
const copied = ref(false);

/** which agent's setup is showing for the fresh token */
const agent = ref<AgentKind>('claude');
const setup = computed(() => (fresh.value ? agentSetup(agent.value, mcpServerUrl(), fresh.value.token) : null));
const setupCopied = ref(false);
watch(agent, () => { setupCopied.value = false; });

/** the token whose recent changes are open */
const openChanges = ref<string | null>(null);
const changes = ref<AgentChange[]>([]);
const changesLoading = ref(false);
const changesError = ref('');

async function toggleChanges(id: string) {
  if (openChanges.value === id) {
    openChanges.value = null;
    return;
  }
  openChanges.value = id;
  changes.value = [];
  changesError.value = '';
  changesLoading.value = true;
  try {
    changes.value = await listAgentChanges(id);
  } catch (e) {
    changesError.value = e instanceof Error ? e.message : 'Couldn’t load what this agent changed.';
  } finally {
    changesLoading.value = false;
  }
}

/** the token waiting on a second click to revoke */
const confirming = ref<string | null>(null);

const active = computed(() => tokens.value.filter((t) => tokenStatus(t) === 'active'));
const inactive = computed(() => tokens.value.filter((t) => tokenStatus(t) !== 'active'));

async function load() {
  if (!auth.signedIn) return;
  loading.value = true;
  loadError.value = '';
  try {
    tokens.value = await listAgentTokens();
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : 'Couldn’t load your agent tokens.';
  } finally {
    loading.value = false;
  }
}

watch(() => auth.signedIn, (on) => { if (on) void load(); else tokens.value = []; }, { immediate: true });

// keep Active now current while the page is open
const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  timer = setInterval(() => {
    now.value = Date.now();
    if (auth.signedIn && !creating.value) void load();
  }, 30_000);
});
onBeforeUnmount(() => clearInterval(timer));

async function create() {
  createError.value = '';
  if (!name.value.trim()) {
    createError.value = 'Give the token a name, for example “Claude on my laptop”.';
    return;
  }
  creating.value = true;
  try {
    fresh.value = await createAgentToken(name.value.trim(), scope.value, days.value === 'never' ? null : Number(days.value));
    copied.value = false;
    name.value = '';
    await load();
  } catch (e) {
    createError.value = e instanceof Error ? e.message : 'Couldn’t create the token.';
  } finally {
    creating.value = false;
  }
}

async function copy() {
  if (!fresh.value) return;
  try {
    await navigator.clipboard.writeText(fresh.value.token);
    copied.value = true;
  } catch {
    notice.danger('Couldn’t copy. Select the token and copy it by hand.', 0);
  }
}

async function copySetup() {
  if (!setup.value) return;
  try {
    await navigator.clipboard.writeText(setup.value.text);
    setupCopied.value = true;
  } catch {
    notice.danger('Couldn’t copy. Select the setup and copy it by hand.', 0);
  }
}

async function revoke(t: AgentToken) {
  if (confirming.value !== t.id) {
    confirming.value = t.id;
    return;
  }
  confirming.value = null;
  try {
    await revokeAgentToken(t.id);
    notice.info(`“${t.name}” is revoked. Its agent can’t reach Notevra any more.`);
    await load();
  } catch (e) {
    notice.danger(e instanceof Error ? e.message : 'Couldn’t revoke the token.', 0);
  }
}

const access = (s: AgentScope) => (s === 'write' ? 'Read and change' : 'Read only');

function detail(t: AgentToken): string {
  const used = t.lastUsedAt ? `used ${ago(t.lastUsedAt)}` : 'never used';
  const status = tokenStatus(t);
  if (status === 'revoked') return `${access(t.scope)} · revoked ${ago(t.revokedAt!)}`;
  if (status === 'expired') return `${access(t.scope)} · expired`;
  const ends = t.expiresAt ? `expires ${new Date(t.expiresAt).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}` : 'never expires';
  return `${access(t.scope)} · ${used} · ${ends}`;
}
</script>

<template>
  <template v-if="!auth.signedIn">
    <div class="card">
      <div class="row">
        <span class="lbl">
          Connected agents
          <span class="sublbl">let Claude, Copilot, Gemini or Codex work on your tasks. Needs an account.</span>
        </span>
        <BaseButton v-if="auth.configured" size="sm" @click="ui.openAuth('signin')">Sign in</BaseButton>
        <span v-else class="val">Local only</span>
      </div>
    </div>
  </template>

  <template v-else>
    <!-- the new token, shown once -->
    <div v-if="fresh" class="card fresh">
      <div class="sec-title">Your new token</div>
      <p class="warn">Copy it now. You won’t be able to see it again.</p>
      <div class="token-row">
        <code class="token" data-testid="agent-token-value">{{ fresh.token }}</code>
        <BaseButton size="sm" variant="primary" @click="copy">{{ copied ? 'Copied ✓' : 'Copy' }}</BaseButton>
      </div>

      <!-- the easy way: a ready setup for the person's agent, with the address and token filled in -->
      <div class="sec-title">Connect your agent</div>
      <div class="agents" role="tablist">
        <button
          v-for="a in AGENTS" :key="a.id" class="agent" :class="{ on: agent === a.id }"
          role="tab" :aria-selected="agent === a.id" @click="agent = a.id"
        >{{ a.label }}</button>
      </div>
      <template v-if="setup">
        <p class="where">{{ setup.where }}</p>
        <pre class="setup" data-testid="agent-setup">{{ setup.text }}</pre>
        <div class="row">
          <span class="lbl"><span class="sublbl">Then ask your agent: “Check my Notevra connection.”</span></span>
          <BaseButton size="sm" variant="primary" @click="copySetup">{{ setupCopied ? 'Copied ✓' : 'Copy setup' }}</BaseButton>
          <BaseButton size="sm" variant="bordered" @click="fresh = null">Done</BaseButton>
        </div>
      </template>
    </div>

    <!-- make a token -->
    <div class="card">
      <div class="sec-title">Connect a new agent</div>
      <div class="row">
        <span class="lbl">Name<span class="sublbl">so you can tell your tokens apart</span></span>
        <input v-model="name" class="inp" maxlength="60" placeholder="Claude on my laptop" @keydown.enter="create" />
      </div>
      <div class="row">
        <span class="lbl">Access<span class="sublbl">read only can look but never change anything</span></span>
        <select v-model="scope" class="inp">
          <option value="read">Read only</option>
          <option value="write">Read and change</option>
        </select>
      </div>
      <div class="row">
        <span class="lbl">Expires</span>
        <select v-model="days" class="inp">
          <option value="30">In 30 days</option>
          <option value="90">In 90 days</option>
          <option value="365">In a year</option>
          <option value="never">Never</option>
        </select>
      </div>
      <div class="row">
        <span class="lbl"><span v-if="createError" class="err">{{ createError }}</span></span>
        <BaseButton size="sm" variant="primary" :disabled="creating" @click="create">
          {{ creating ? 'Creating…' : 'Create token' }}
        </BaseButton>
      </div>
    </div>

    <!-- your tokens -->
    <div class="card">
      <div class="sec-title">Your agents</div>
      <div v-if="loading && !tokens.length" class="row"><span class="lbl val">Loading…</span></div>
      <div v-else-if="loadError" class="row">
        <span class="lbl"><span class="err">{{ loadError }}</span></span>
        <BaseButton size="sm" variant="bordered" @click="load">Try again</BaseButton>
      </div>
      <div v-else-if="!tokens.length" class="row"><span class="lbl val">No agents yet. Create a token above to connect one.</span></div>

      <template v-for="t in [...active, ...inactive]" :key="t.id">
        <div class="row" :class="{ off: tokenStatus(t) !== 'active' }" data-testid="agent-token-row">
          <span class="lbl">
            <span v-if="isActiveNow(t, now)" class="live" title="Used in the last 5 minutes"><span class="dot" />Active now</span>
            {{ t.name }} <code class="prefix">{{ t.prefix }}…</code>
            <span class="sublbl">{{ agentLabel(t.clientName) ? `${agentLabel(t.clientName)} · ` : '' }}{{ detail(t) }}</span>
          </span>
          <button v-if="t.lastUsedAt" class="link" @click="toggleChanges(t.id)">
            {{ openChanges === t.id ? 'Hide changes' : 'Recent changes' }}
          </button>
          <button v-if="tokenStatus(t) === 'active'" class="link danger" @click="revoke(t)" @blur="confirming = null">
            {{ confirming === t.id ? 'Click again to revoke' : 'Revoke' }}
          </button>
        </div>
        <!-- what this agent changed, from the server's log of every saved change -->
        <ul v-if="openChanges === t.id" class="changes" data-testid="agent-changes">
          <li v-if="changesLoading" class="muted">Loading…</li>
          <li v-else-if="changesError" class="err">{{ changesError }}</li>
          <li v-else-if="!changes.length" class="muted">No changes yet. This agent has only read.</li>
          <template v-else>
            <li v-for="(c, i) in changes" :key="i">{{ c.text }} <span class="muted">· {{ ago(c.at) }}</span></li>
          </template>
        </ul>
      </template>
    </div>

    <p class="note">
      An agent with a token works as you: it sees and changes only what you can, and it can never delete
      anything forever, only move it to Trash. Revoke a token and its agent is shut out on its next request.
    </p>
  </template>
</template>

<style scoped src="./settings.css"></style>
<style scoped>
.fresh { border-color: var(--accent); }
.warn { font: 600 12px var(--font-ui); color: var(--danger-deep); margin: 0 0 10px; }
.token-row { display: flex; gap: 10px; align-items: center; padding-bottom: 6px; }
.token {
  flex: 1; min-width: 0; overflow-wrap: anywhere; user-select: all;
  font: 500 12px 'JetBrains Mono', ui-monospace, monospace; color: var(--ink-body);
  background: var(--surface-sunken); border: 1px solid var(--border); border-radius: var(--r-control); padding: 8px 10px;
}
.prefix { font: 500 11px 'JetBrains Mono', ui-monospace, monospace; color: var(--ink-faint); margin-left: 6px; }
.off { opacity: 0.55; }
.live { display: inline-flex; align-items: center; gap: 5px; margin-right: 8px; font: 700 10.5px var(--font-ui); color: var(--success-deep); }
.dot { inline-size: 7px; block-size: 7px; border-radius: 50%; background: var(--success-deep); }
.changes { list-style: none; margin: 0 0 10px; padding: 8px 12px; background: var(--surface-sunken); border-radius: var(--r-control); }
.changes li { font: 500 12px/1.7 var(--font-ui); color: var(--ink-body); }
.changes .muted { color: var(--ink-faint); }
.agents { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.agent {
  border: 1px solid var(--border); background: var(--surface); border-radius: var(--r-control);
  padding: 5px 10px; cursor: pointer; font: 600 11.5px var(--font-ui); color: var(--ink-secondary);
}
.agent.on { background: var(--accent-tint); border-color: var(--accent); color: var(--accent-deep); }
.where { font: 500 12px var(--font-ui); color: var(--ink-muted); margin: 0 0 8px; }
.setup {
  margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; user-select: all;
  font: 500 11.5px/1.5 'JetBrains Mono', ui-monospace, monospace; color: var(--ink-body);
  background: var(--surface-sunken); border: 1px solid var(--border); border-radius: var(--r-control); padding: 10px 12px;
}
</style>
