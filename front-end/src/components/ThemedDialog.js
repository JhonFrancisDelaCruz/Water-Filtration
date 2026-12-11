import React, { createContext, useCallback, useContext, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { getColors, useTheme } from '../constants/theme';

const DialogContext = createContext(null);

export function ThemedDialogProvider({ children }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const [dialog, setDialog] = useState(null);

  const showDialog = useCallback((title, message, buttons, options = {}) => {
    setDialog({
      title,
      message,
      buttons: buttons?.length ? buttons : [{ text: 'OK' }],
      options,
    });
  }, []);

  const dismiss = () => {
    const currentDialog = dialog;
    setDialog(null);
    currentDialog?.options?.onDismiss?.();
  };

  const pressButton = (button) => {
    setDialog(null);
    button.onPress?.();
  };

  return (
    <DialogContext.Provider value={showDialog}>
      {children}
      <Modal
        visible={Boolean(dialog)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          if (dialog?.options?.cancelable !== false) dismiss();
        }}
      >
        {dialog ? (
          <View style={styles.overlay}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => {
                if (dialog.options?.cancelable !== false) dismiss();
              }}
              accessibilityLabel="Dismiss dialog"
              accessibilityRole="button"
            />
            <View
              accessibilityViewIsModal
              style={[styles.dialog, { backgroundColor: palette.card, borderColor: palette.border }]}
            >
              <Text style={[styles.title, { color: palette.textStrong }]}>{dialog.title}</Text>
              {dialog.message ? (
                <Text style={[styles.message, { color: palette.text }]}>{dialog.message}</Text>
              ) : null}
              <View style={styles.actions}>
                {dialog.buttons.map((button, index) => {
                  const destructive = button.style === 'destructive';
                  const cancel = button.style === 'cancel';
                  const backgroundColor = destructive
                    ? palette.dangerBg
                    : cancel
                      ? palette.surface
                      : palette.buttonBg;
                  const foregroundColor = destructive
                    ? palette.danger
                    : cancel
                      ? palette.textStrong
                      : palette.accentText;
                  return (
                    <Pressable
                      key={`${button.text}-${index}`}
                      accessibilityRole="button"
                      onPress={() => pressButton(button)}
                      style={({ pressed }) => [
                        styles.action,
                        {
                          backgroundColor,
                          borderColor: cancel ? palette.border : backgroundColor,
                          opacity: pressed ? 0.78 : 1,
                        },
                      ]}
                    >
                      <Text style={[styles.actionText, { color: foregroundColor }]}>{button.text}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        ) : null}
      </Modal>
    </DialogContext.Provider>
  );
}

export function useThemedDialog() {
  const showDialog = useContext(DialogContext);
  if (!showDialog) {
    throw new Error('useThemedDialog must be used inside ThemedDialogProvider.');
  }
  return showDialog;
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: 'rgba(0,0,0,0.48)',
  },
  dialog: {
    width: '100%',
    maxWidth: 420,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 20,
    padding: 20,
  },
  title: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  message: { fontSize: 14, lineHeight: 21, marginTop: 8 },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 20,
  },
  action: {
    minWidth: 84,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  actionText: { fontSize: 14, fontWeight: '700' },
});
