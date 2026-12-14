import { StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { MAX_PROXY_HEADERS, type AccessForm, type GatewayAccess } from '../core/gatewayAccess';
import { Button } from './Button';
import { font, radius, themed, useTheme } from './theme';

/**
 * A gateway's proxy sign-in (D103): a Cloudflare Access service token and up
 * to four custom headers. Saved values are never shown again; an empty field
 * on a saved row keeps what was saved.
 */
export function AccessEditor({ form, onChange, saved }: { form: AccessForm; onChange(next: AccessForm): void; saved: GatewayAccess | undefined }) {
  const styles = useStyles();
  const t = useTheme();
  const cf = form.cloudflare;
  const savedCf = saved?.cloudflare;
  const setCf = (patch: Partial<AccessForm['cloudflare']>) => onChange({ ...form, cloudflare: { ...cf, ...patch } });
  const setRow = (i: number, patch: Partial<AccessForm['headers'][number]>) =>
    onChange({ ...form, headers: form.headers.map((h, j) => (j === i ? { ...h, ...patch } : h)) });
  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <View style={styles.rowText}>
          <Text style={styles.value}>Cloudflare Access service token</Text>
          <Text style={styles.small}>Sent as CF-Access-Client-Id and CF-Access-Client-Secret, to this gateway only.</Text>
        </View>
        <Switch
          accessibilityLabel="Cloudflare Access service token"
          value={cf.on}
          onValueChange={(on) => setCf({ on })}
          trackColor={{ true: t.accent, false: t.border }}
        />
      </View>
      {cf.on ? (
        <>
          <Field
            label={savedCf ? 'Client ID (saved; type to replace)' : 'Client ID'}
            value={cf.clientId}
            onChangeText={(clientId) => setCf({ clientId })}
            secure={false}
          />
          <Field
            label={savedCf ? 'Client secret (saved; type to replace)' : 'Client secret'}
            value={cf.clientSecret}
            onChangeText={(clientSecret) => setCf({ clientSecret })}
            secure
          />
        </>
      ) : null}

      <Text style={[styles.value, styles.gap]}>Proxy headers</Text>
      <Text style={styles.small}>
        For a sign-in proxy in front of your gateway. Sent on every request to this gateway, and never anywhere else.
      </Text>
      {form.headers.map((h, i) => (
        <View key={i} style={styles.header}>
          <Field label="Header name" value={h.name} onChangeText={(name) => setRow(i, { name })} secure={false} />
          <Field
            label={saved?.headers && h.saved !== undefined ? 'Value (saved; type to replace)' : 'Value'}
            value={h.value}
            onChangeText={(value) => setRow(i, { value })}
            secure
          />
          <Button
            label="Remove header"
            variant="quiet"
            compact
            accessibilityLabel={`Remove header ${h.name || i + 1}`}
            onPress={() => onChange({ ...form, headers: form.headers.filter((_, j) => j !== i) })}
          />
        </View>
      ))}
      {form.headers.length < MAX_PROXY_HEADERS ? (
        <Button label="Add a header" variant="secondary" compact onPress={() => onChange({ ...form, headers: [...form.headers, { name: '', value: '' }] })} />
      ) : (
        <Text style={styles.small}>Up to {MAX_PROXY_HEADERS} headers for each gateway.</Text>
      )}
    </View>
  );
}

function Field({ label, value, onChangeText, secure }: { label: string; value: string; onChangeText(v: string): void; secure: boolean }) {
  const styles = useStyles();
  const t = useTheme();
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        secureTextEntry={secure}
        textContentType={secure ? 'password' : 'none'}
        autoComplete="off"
        accessibilityLabel={label}
        placeholderTextColor={t.muted}
        style={styles.input}
      />
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    wrap: { gap: 10 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
    rowText: { flex: 1, gap: 2 },
    value: { fontFamily: font.semibold, fontSize: 15, color: t.text },
    small: { fontSize: 13, lineHeight: 19, color: t.muted },
    gap: { marginTop: 8 },
    header: { gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider, paddingTop: 10 },
    field: { gap: 6 },
    fieldLabel: { fontFamily: font.semibold, fontSize: 14, color: t.muted },
    input: {
      borderWidth: 1,
      borderColor: t.controlBorder,
      borderRadius: radius.input,
      backgroundColor: t.bg,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 16,
      color: t.text,
    },
  }),
);
