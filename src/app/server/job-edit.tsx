import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import {
  advancedSettings,
  BLANK_DRAFT,
  ControlUnavailable,
  describeChanges,
  draftOf,
  draftProblem,
  enabledChange,
  jobConfirm,
  jobControls,
  jobEdits,
  keptLine,
  repeatFollowsSchedule,
  saveFailure,
  savedBase,
  TERMINAL_SCHEDULE_LINE,
  type CronJobDetail,
  type CronJobsSource,
  type DeliveryTarget,
  type JobDraft,
} from '../../core/cronJobs';
import { Button } from '../../ui/Button';
import { haptic } from '../../ui/haptics';
import { Card, DemoNote, Loading, Notice, ServerPage, SettingsList, Stat, usePoll, useServerSource, useServerStyles } from '../../ui/serverKit';
import { font, radius, themed, useTheme } from '../../ui/theme';

/**
 * Create a scheduled job, or edit one (1.4). Edits name, schedule, prompt,
 * whether it runs, and where it delivers. Every other setting is shown and
 * kept: a save sends only what changed (jobEdits).
 */
export default function JobEditScreen() {
  const params = useLocalSearchParams<{ id?: string; profile?: string }>();
  const { server, demo, gatewayName } = useServerSource();
  const jobs = server?.jobs;
  if (!jobs) {
    return (
      <ServerPage>
        <Notice title="Not available" body="Scheduled jobs can be changed on a gateway added with its Hermes dashboard address." />
      </ServerPage>
    );
  }
  return params.id ? (
    <LoadThenEdit jobs={jobs} id={params.id} profile={params.profile ?? null} demo={demo} gatewayName={gatewayName} />
  ) : (
    <JobForm jobs={jobs} original={null} profile={params.profile ?? null} demo={demo} gatewayName={gatewayName} />
  );
}

function LoadThenEdit({ jobs, id, profile, demo, gatewayName }: { jobs: CronJobsSource; id: string; profile: string | null; demo: boolean; gatewayName: string }) {
  const [job] = usePoll(() => jobs.get({ id, profile }), null, [jobs, id, profile]);
  if (job.status === 'loading') return <ServerPage><Loading label="Loading job" /></ServerPage>;
  if (job.status === 'error') return <ServerPage><Notice title="Couldn’t load this job" body={job.message} /></ServerPage>;
  if (!job.value) return <ServerPage><Notice title="Job not found" body="It is no longer on the gateway." /></ServerPage>;
  return <JobForm jobs={jobs} original={job.value} profile={job.value.profile ?? profile} demo={demo} gatewayName={gatewayName} />;
}

function JobForm({ jobs, original: loaded, profile, demo, gatewayName }: { jobs: CronJobsSource; original: CronJobDetail | null; profile: string | null; demo: boolean; gatewayName: string }) {
  const t = useTheme();
  const styles = useStyles();
  const server = useServerStyles();
  // What the draft is compared with: the job as loaded, then as saved when a save went only partly through.
  const [original, setOriginal] = useState<CronJobDetail | null>(loaded);
  const [draft, setDraft] = useState<JobDraft>(loaded ? draftOf(loaded) : BLANK_DRAFT);
  // undefined while loading, null when the gateway has no such route, 'failed' when the read failed.
  const [targets, setTargets] = useState<DeliveryTarget[] | null | 'failed' | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ title: string; body: string } | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // A confirm on screen or a save in flight: a second tap on Save stacks nothing.
  const asking = useRef(false);

  useEffect(() => {
    let live = true;
    jobs.deliveryTargets(profile).then(
      (list) => live && setTargets(list),
      () => live && setTargets('failed'),
    );
    return () => {
      live = false;
    };
  }, [jobs, profile]);

  const set = (patch: Partial<JobDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setProblem(null);
  };
  const settings = original ? advancedSettings(original) : [];
  const list = Array.isArray(targets) ? targets : null;
  // The job's own target stays offered even when the gateway's list no longer names it (origin, a chat id),
  // so it can be picked again after trying another.
  const own = original ? (original.deliver ?? 'local') : BLANK_DRAFT.deliver;
  const choices = list ? [...(!list.some((x) => x.id === own) ? [{ id: own, name: own, ready: true }] : []), ...list] : null;
  // A finished job can't be paused or resumed, so it has no on/off switch, and Hermes refuses it a new schedule.
  const controls = original ? jobControls(original) : null;
  const showSwitch = controls ? controls.scheduleSwitch : true;
  const scheduleEditable = controls ? controls.schedule : true;
  const repeatFollows = original ? repeatFollowsSchedule(original, draft) : false;

  const save = () => {
    if (asking.current || saving) return;
    const stop = draftProblem(draft, original);
    if (stop) return setProblem(stop);
    const name = draft.name.trim() || draft.prompt.trim().slice(0, 50) || 'New job';
    let changes: string[];
    if (original) {
      changes = describeChanges(original, draft);
      if (changes.length === 0) return setProblem('Nothing changed.');
    } else {
      changes = [`Schedule: ${draft.schedule.trim()}`, `Delivers to: ${draft.deliver.trim() || 'local'}`, ...(draft.enabled ? [] : ['Starts paused'])];
    }
    const c = jobConfirm(original ? 'save' : 'create', { gateway: gatewayName, name: original?.name ?? name, changes, repeatFollows });
    asking.current = true;
    const done = () => {
      asking.current = false;
    };
    Alert.alert(
      c.title,
      c.body,
      [
        { text: 'Cancel', style: 'cancel', onPress: done },
        {
          text: c.button,
          onPress: () => {
            done();
            void commit();
          },
        },
      ],
      { cancelable: true, onDismiss: done },
    );
  };

  const committing = useRef(false);
  const commit = async () => {
    if (committing.current) return;
    committing.current = true;
    setSaving(true);
    setRefusal(null);
    let step = original ? 'save' : 'create';
    let fieldsSaved = false;
    try {
      if (!original) {
        await jobs.create(draft, profile);
      } else {
        const ref = { id: original.id, profile: original.profile ?? profile };
        const edits = jobEdits(original, draft);
        if (Object.keys(edits).length > 0) {
          const saved = await jobs.update(ref, edits);
          fieldsSaved = true;
          // A retry after a refused pause or resume must not send these again.
          setOriginal(savedBase(saved, edits));
        }
        const enable = enabledChange(original, draft);
        if (enable) {
          step = enable;
          await (enable === 'pause' ? jobs.pause(ref) : jobs.resume(ref));
        }
      }
      haptic.success();
      router.back();
    } catch (e) {
      haptic.error();
      if (e instanceof ControlUnavailable && (step === 'save' || step === 'create')) setUnavailable(e.message);
      else setRefusal(saveFailure(!original, fieldsSaved, (e as Error).message));
    } finally {
      committing.current = false;
      setSaving(false);
    }
  };

  return (
    <ServerPage>
      <Stack.Screen options={{ title: original ? 'Edit job' : 'New job' }} />
      {demo ? <DemoNote /> : null}
      {unavailable ? <Notice title="Not offered by this gateway" body={unavailable} /> : null}
      {refusal ? (
        <View accessibilityRole="alert" style={[server.notice, { borderWidth: 1, borderColor: t.error }]}>
          <Text style={server.noticeTitle}>{refusal.title}</Text>
          <Text selectable style={server.small}>
            {refusal.body}
          </Text>
        </View>
      ) : null}

      <Card>
        <Field label="Name">
          <TextInput value={draft.name} onChangeText={(v) => set({ name: v })} placeholder="Morning briefing" placeholderTextColor={t.muted} accessibilityLabel="Name" maxLength={200} style={styles.input} />
        </Field>
        {scheduleEditable ? (
          <Field label="Schedule" hint="Such as “every 2h”, “weekdays at 9am”, “0 9 * * *”, or “in 30m” for once. The gateway checks it.">
            <TextInput
              value={draft.schedule}
              onChangeText={(v) => set({ schedule: v })}
              placeholder="every day at 7am"
              placeholderTextColor={t.muted}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Schedule"
              maxLength={200}
              style={[styles.input, { fontFamily: font.mono }]}
            />
          </Field>
        ) : (
          <Stat label="Schedule" value={original?.scheduleDisplay ?? draft.schedule} />
        )}
        <Field label="Prompt" hint="What the agent is asked each time the job runs.">
          <TextInput
            value={draft.prompt}
            onChangeText={(v) => set({ prompt: v })}
            placeholder="Summarize my calendar for today."
            placeholderTextColor={t.muted}
            multiline
            accessibilityLabel="Prompt"
            maxLength={20000}
            style={[styles.input, styles.prompt]}
          />
        </Field>
        {showSwitch ? (
          <View style={styles.switchRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.label}>Runs on its schedule</Text>
              <Text style={server.small}>{draft.enabled ? 'On.' : 'Paused until you turn this on.'}</Text>
            </View>
            <Switch accessibilityLabel="Runs on its schedule" value={draft.enabled} onValueChange={(on) => set({ enabled: on })} trackColor={{ true: t.accent, false: t.border }} />
          </View>
        ) : (
          <Text style={server.small}>{TERMINAL_SCHEDULE_LINE}</Text>
        )}
      </Card>

      <Card title="Delivers to">
        {targets === undefined ? <Loading label="Loading where jobs can deliver" /> : null}
        {choices ? (
          <View style={styles.chips} accessibilityRole="radiogroup">
            {choices.map((c) => {
              const on = c.id === draft.deliver;
              return (
                <Pressable
                  key={c.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={c.ready ? c.name : `${c.name}, no home channel set`}
                  onPress={() => set({ deliver: c.id })}
                  style={[styles.chip, on && { backgroundColor: t.raised, borderColor: t.accent }]}
                >
                  <Text style={[styles.chipText, on && { color: t.text }]}>{c.name}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        {choices && choices.some((c) => c.id === draft.deliver && !c.ready) ? (
          <Text style={server.small}>This platform has no home channel set for scheduled jobs on the gateway, so delivery may fail.</Text>
        ) : null}
        {targets === null || targets === 'failed' ? (
          <>
            <Stat label="Delivery" value={draft.deliver || 'local'} />
            <Text style={server.small}>
              {targets === null
                ? 'This gateway doesn’t list where jobs can deliver, so delivery stays as it is.'
                : 'Couldn’t load where jobs can deliver, so delivery stays as it is. Open this screen again to retry.'}
            </Text>
          </>
        ) : null}
      </Card>

      {original ? (
        <Card title="Advanced">
          {settings.length > 0 ? <SettingsList rows={settings} /> : null}
          <Text style={server.small}>
            {repeatFollows
              ? keptLine(true)
              : settings.length > 0
                ? 'These are kept as they are when you save. Change them on the gateway.'
                : 'Every other setting uses the gateway’s defaults, and stays that way when you save.'}
          </Text>
        </Card>
      ) : (
        <Text style={server.small}>A new job uses the gateway’s defaults for model, skills and tools.</Text>
      )}

      {problem ? (
        <Text accessibilityRole="alert" style={[server.small, { color: t.error }]}>
          {problem}
        </Text>
      ) : null}
      {!unavailable ? <Button label={original ? 'Save' : 'Add job'} busy={saving} onPress={save} /> : null}
    </ServerPage>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const styles = useStyles();
  const server = useServerStyles();
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      {children}
      {hint ? <Text style={server.small}>{hint}</Text> : null}
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    label: { fontFamily: font.semibold, fontSize: 15, color: t.text },
    input: {
      minHeight: 48,
      borderRadius: radius.input,
      borderWidth: 1,
      borderColor: t.controlBorder,
      backgroundColor: t.fieldBg,
      color: t.text,
      fontFamily: font.medium,
      fontSize: 16,
      paddingHorizontal: 14,
    },
    prompt: { minHeight: 120, paddingTop: 12, paddingBottom: 12, textAlignVertical: 'top' },
    switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { minHeight: 44, paddingHorizontal: 14, borderRadius: radius.input, borderWidth: 1, borderColor: t.controlBorder, alignItems: 'center', justifyContent: 'center' },
    chipText: { fontFamily: font.semibold, fontSize: 15, color: t.muted },
  }),
);
