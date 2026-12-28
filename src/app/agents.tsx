import { MenuView } from '@react-native-menu/menu';
import { router, useIsFocused } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { agentLine, type Agent } from '../core/agents';
import { shortWhen } from '../core/dayGroups';
import { oneAtATime } from '../core/uiRules';
import { useGatewayContext } from '../platform/GatewayProvider';
import { haptic } from '../ui/haptics';
import { Loading, Notice, ServerPage, usePoll, useServerStyles } from '../ui/serverKit';
import { font, radius, themed, useTheme } from '../ui/theme';
import { useMenuGuard } from '../ui/useMenuGuard';

/** How often the list is read again while it is open; pull to refresh reads it at once. */
const POLL_MS = 30_000;

/**
 * Agents (1.4, D149 recommendation, D150): each Hermes profile on the gateway in use, with its own
 * ongoing chat. Tap opens that chat; its menu starts a new chat with the agent. Reached from the Chats menu.
 */
export default function AgentsScreen() {
  const { state } = useGatewayContext();
  const gateway = state.status === 'ready' ? state.gateway : null;
  const demo = state.status === 'ready' && state.profile.mode === 'demo';
  // Until the gateway is open, it is not known whether it has agents: say it is loading, not that it has none.
  if (!gateway) {
    return (
      <ServerPage>
        <Loading label="Loading agents" />
      </ServerPage>
    );
  }
  if (!gateway.agents) {
    return (
      <ServerPage>
        <Notice title="Not available with the API server" body="Agents come from the Hermes dashboard. Add this gateway again with its dashboard address to see them." />
      </ServerPage>
    );
  }
  return <AgentList demo={demo} />;
}

function AgentList({ demo }: { demo: boolean }) {
  const styles = useStyles();
  const server = useServerStyles();
  const { state } = useGatewayContext();
  const gateway = state.status === 'ready' ? state.gateway : null;
  const chats = state.status === 'ready' ? state.chats : null;
  const focused = useIsFocused();
  const [loaded, reload] = usePoll(() => gateway!.agents!(), POLL_MS, [gateway], focused);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A second tap before the first one's render lands must not open (or make) a second chat: state alone is too late.
  const [once] = useState(oneAtATime);

  const run = (agent: Agent, fresh: boolean) => once.run(() => go(agent, fresh));

  const go = async (agent: Agent, fresh: boolean) => {
    if (!gateway || !chats) return;
    setBusy(agent.name);
    setError(null);
    try {
      // New chat is the home agent's only, and goes through the chat store, so it gets the gateway's starting instruction (D148).
      const id = fresh && agent.isHome ? (await chats.createChat()).id : await gateway.openAgentChat!(agent);
      haptic.light();
      // Until the agent's reply names the chat, it shows as the agent.
      router.push({ pathname: '/chat/[id]', params: { id, title: agent.label } });
      if (!fresh && !agent.chat) void reload();
    } catch (e) {
      haptic.error();
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const agents = loaded.status === 'ok' ? loaded.value.agents : [];
  return (
    <ServerPage onRefresh={reload}>
      {demo ? <Text style={server.small}>Sample agents. Connect your own gateway to see yours.</Text> : null}
      {loaded.status === 'loading' ? <Loading label="Loading agents" /> : null}
      {loaded.status === 'error' ? <Notice title="Couldn’t load agents" body={loaded.message} /> : null}
      {loaded.status === 'ok' && loaded.staleError ? <Notice title="This list is out of date" body={loaded.staleError} /> : null}
      {error ? <Notice title="Couldn’t open that chat" body={error} /> : null}
      {loaded.status === 'ok' && agents.length === 0 ? <Notice title="No agents yet" body="This gateway’s Hermes listed no profiles." /> : null}
      {agents.length > 0 ? (
        <View style={styles.list}>
          {agents.map((agent, i) => (
            <AgentRow
              key={agent.name}
              agent={agent}
              first={i === 0}
              busy={busy === agent.name}
              onOpen={() => void run(agent, false)}
              onNew={() => void run(agent, true)}
            />
          ))}
        </View>
      ) : null}
      {agents.length > 0 ? (
        <Text style={server.small}>Each agent is a profile on your gateway, with one ongoing chat.</Text>
      ) : null}
    </ServerPage>
  );
}

function AgentRow({ agent, first, busy, onOpen, onNew }: { agent: Agent; first: boolean; busy: boolean; onOpen: () => void; onNew: () => void }) {
  const styles = useStyles();
  const t = useTheme();
  const when = agent.chat ? shortWhen(agent.chat.lastActive, new Date()) : '';
  const line = agentLine(agent);
  const guard = useMenuGuard(agent.reachable);
  // New chat only with the home agent: other agents' extra chats would not show in Chats yet (D150).
  const pick = (id: string) => (id === 'new' && agent.isHome ? onNew() : onOpen());
  const initial = (Array.from(agent.label)[0] ?? '?').toUpperCase();
  const row = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[agent.label, line, when].filter(Boolean).join(', ')}
      accessibilityHint={agent.reachable ? 'Opens this agent’s chat' : undefined}
      accessibilityState={{ disabled: !agent.reachable, busy }}
      accessibilityActions={agent.reachable && agent.isHome ? [{ name: 'new', label: 'New chat' }] : []}
      onAccessibilityAction={(e) => pick(e.nativeEvent.actionName)}
      disabled={!agent.reachable || busy}
      onPress={() => guard.press(onOpen)}
      style={({ pressed }) => [styles.row, !first && styles.rowDivided, pressed && { backgroundColor: t.raised }]}
    >
      <View style={[styles.avatar, !agent.reachable && styles.dim]}>
        <Text style={styles.avatarText} maxFontSizeMultiplier={1.4}>
          {initial}
        </Text>
      </View>
      <View style={styles.body}>
        <View style={styles.top}>
          <Text numberOfLines={1} style={[styles.name, !agent.reachable && styles.mutedText]}>
            {agent.label}
          </Text>
          {busy ? <ActivityIndicator size="small" color={t.muted} /> : <Text style={styles.when}>{when}</Text>}
        </View>
        <Text numberOfLines={2} style={styles.line}>
          {line}
        </Text>
      </View>
    </Pressable>
  );
  // An agent that can't be opened has no actions, so no long-press menu: an empty one would open blank.
  if (!agent.reachable) return row;
  return (
    <MenuView
      {...guard.menu}
      shouldOpenOnLongPress
      actions={
        agent.isHome
          ? [{ id: 'open', title: 'Open chat', image: 'bubble.left' }, { id: 'new', title: 'New chat', image: 'square.and.pencil' }]
          : [{ id: 'open', title: 'Open chat', image: 'bubble.left' }]
      }
      onPressAction={({ nativeEvent }) => pick(nativeEvent.event)}
    >
      {row}
    </MenuView>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    list: { backgroundColor: t.surface, borderRadius: radius.card, borderWidth: 1, borderColor: t.surfaceBorder, overflow: 'hidden' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 12, minHeight: 72 },
    rowDivided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider },
    avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: t.raised, alignItems: 'center', justifyContent: 'center' },
    avatarText: { fontFamily: font.bold, fontSize: 18, color: t.accent },
    dim: { opacity: 0.5 },
    body: { flex: 1, gap: 3 },
    top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    name: { flex: 1, fontFamily: font.semibold, fontSize: 17, color: t.text },
    mutedText: { color: t.muted },
    when: { fontSize: 13, color: t.muted },
    line: { fontSize: 14, lineHeight: 20, color: t.muted },
  }),
);
