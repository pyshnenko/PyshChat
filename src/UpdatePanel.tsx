import React, { useEffect, useCallback, useState, useRef } from 'react';
import {
  Alert,
  AppState,
  DeviceEventEmitter,
  NativeModules,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { formatSize } from '../address';
import { themed } from './theme';
import { checkDue, download, latest, type Release } from './updates';

async function command<T = void>(
  action: string,
  data: object = {},
): Promise<T> {
  return JSON.parse(
    await NativeModules.PyshChat.command(action, JSON.stringify(data)),
  );
}
type Info = { version: string; versionCode: number; lastCheck: number };
let checking: Promise<Awaited<ReturnType<typeof latest>>> | undefined;
function checkServers() {
  checking ??= latest(
    async mirror =>
      (await command<{ raw: string }>('updateManifest', { mirror })).raw,
  ).finally(() => {
    checking = undefined;
  });
  return checking;
}

export function UpdatePanel(props: { compact?: boolean }) {
  const { colors } = useStyles();
  if (NativeModules.PyshChat.storeBuild)
    return (
      <Text style={{ color: colors.text }}>
        Pysh Chat {NativeModules.PyshChat.appVersion} · RuStore
      </Text>
    );
  return <DirectUpdates {...props} />;
}
function DirectUpdates({ compact = false }: { compact?: boolean }) {
  const { styles: s } = useStyles();
  const [version, setVersion] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState<Release>();
  const alive = useRef(false);
  const locked = useRef(false);

  const install = useCallback(async (release: Release) => {
    if (!alive.current || AppState.currentState !== 'active') return;
    setBusy(true);
    try {
      const { permission } = await command<{ permission: boolean }>(
        'updateInstall',
        release,
      );
      setStatus(
        permission
          ? 'Разрешите установку из Pysh Chat и нажмите «Установить» ещё раз.'
          : 'Подтвердите установку в Android.',
      );
    } catch {
      setReady(undefined);
      setStatus('Не удалось открыть установщик. Повторите проверку.');
    } finally {
      setBusy(false);
    }
  }, []);
  const start = useCallback(
    async (release: Release, mirror: number) => {
      if (!alive.current || locked.current) return;
      locked.current = true;
      setBusy(true);
      setStatus('Загрузка…');
      const listener = DeviceEventEmitter.addListener(
        'PyshUpdateProgress',
        (n: number) =>
          setStatus(n === 100 ? 'Проверяем APK…' : 'Загрузка · ' + n + '%'),
      );
      try {
        await download(release, mirror, (which, expected) =>
          command('updateDownload', { ...expected, mirror: which }),
        );
        setReady(release);
        setStatus('Обновление загружено');
        await install(release);
      } catch {
        setStatus('Не удалось загрузить или проверить APK. Попробуйте позже.');
      } finally {
        listener.remove();
        locked.current = false;
        setBusy(false);
      }
    },
    [install],
  );
  const check = useCallback(
    async (manual: boolean) => {
      if (locked.current) return;
      locked.current = true;
      if (manual) {
        setBusy(true);
        setStatus('Проверяем обновления…');
      }
      try {
        const info = await command<Info>('updateInfo');
        if (!alive.current) return;
        setVersion(info.version);
        if (!manual && !checkDue(info.lastCheck)) return;
        setBusy(true);
        const { release, mirror } = await checkServers();
        if (!alive.current || AppState.currentState !== 'active') {
          if (manual) setStatus('');
          return;
        }
        await command('updateChecked');
        if (!alive.current) return;
        if (release.versionCode <= info.versionCode) {
          if (manual) setStatus('Установлена актуальная версия');
          return;
        }
        setStatus('Доступна версия ' + release.version);
        Alert.alert(
          'Обновление ' + release.version,
          [
            ...release.changes.map(line => '• ' + line),
            formatSize(release.size),
          ].join('\n'),
          [
            { text: 'Позже', style: 'cancel' },
            { text: 'Обновить', onPress: () => start(release, mirror) },
          ],
        );
      } catch {
        if (manual)
          setStatus('Серверы обновлений недоступны. Попробуйте позже.');
      } finally {
        locked.current = false;
        setBusy(false);
      }
    },
    [start],
  );
  useEffect(() => {
    alive.current = true;
    if (!ready) check(false);
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active' && !ready) check(false);
    });
    return () => {
      alive.current = false;
      listener.remove();
    };
  }, [ready, check]);
  return (
    <View style={[s.panel, compact && s.compact]}>
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={() => (ready ? install(ready) : check(true))}
        style={s.row}
      >
        <Text style={s.meta}>Pysh Chat {version}</Text>
        <Text style={s.link}>
          {busy
            ? 'Подождите…'
            : ready
            ? 'Установить ' + ready.version
            : 'Проверить обновления'}
        </Text>
      </Pressable>
      {status ? <Text style={s.meta}>{status}</Text> : null}
    </View>
  );
}
const useStyles = themed(c =>
  StyleSheet.create({
    compact: { marginTop: 0 },
    panel: { marginTop: 12, gap: 4 },
    row: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 6,
    },
    meta: { fontSize: 13, color: c.muted },
    link: { fontSize: 14, fontWeight: '600', color: c.accent },
  }),
);
