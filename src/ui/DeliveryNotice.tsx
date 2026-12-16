import { StyleSheet, Text, View } from 'react-native';

import type { Delivery } from '../core/chatStore';
import { Button } from './Button';
import { themed, font } from './theme';

/**
 * A quiet line for a sent message the gateway never showed it took (D147), with Check, Resend and Edit.
 * Check reads the chat back and sends nothing; Resend asks first; Edit puts the message back in the box.
 * Nothing here sends on its own.
 */
export function DeliveryNotice({
  delivery,
  onCheck,
  onResend,
  onEdit,
}: {
  delivery: Delivery;
  onCheck(): void;
  onResend(): void;
  onEdit(): void;
}) {
  const styles = useStyles();
  if (delivery.state === 'none') return null;
  const { actions } = delivery;
  return (
    <View style={styles.wrap}>
      {delivery.text !== '' ? (
        <Text numberOfLines={1} style={styles.quote}>
          {delivery.text}
        </Text>
      ) : null}
      <View accessibilityLiveRegion="polite">
        <Text style={styles.line}>{delivery.line}</Text>
      </View>
      {actions.check || actions.resend || actions.edit ? (
        <View style={styles.actions}>
          {actions.check ? (
            <Button
              label="Check"
              variant="secondary"
              compact
              onPress={onCheck}
              accessibilityLabel="Check whether this message reached your gateway. Sends nothing."
            />
          ) : null}
          {actions.resend ? (
            <Button label="Resend" variant="secondary" compact onPress={onResend} accessibilityLabel="Resend this message. Asks first." />
          ) : null}
          {actions.edit ? (
            <Button label="Edit" variant="quiet" compact onPress={onEdit} accessibilityLabel="Edit: put this message back in the message box. Sends nothing." />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    wrap: { gap: 6, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14, backgroundColor: t.chipBg },
    quote: { fontFamily: font.medium, fontSize: 13, lineHeight: 18, color: t.text },
    line: { fontFamily: font.medium, fontSize: 13, lineHeight: 18, color: t.muted },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  }),
);
