import React, {
  createContext,
  useCallback,
  useContext,
  useState,
  useEffect,
  useRef,
} from 'react';
import {
  Alert,
  Appearance,
  AppState,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Archive } from './Archive';
import { UpdatePanel } from './UpdatePanel';
import { call } from './runtime';
import { themed } from './theme';

const defaults = {
  mode: 'unspecified',
  font: 16,
  wall: true,
  preview: true,
  receipts: true,
  photo: true,
  dm: true,
  lock: false,
  allowDM: true,
  fileMB: 2048,
};
type Options = typeof defaults;
export type PreferencesData = Options;
type Save = <K extends keyof Options>(
  key: K,
  value: Options[K],
) => Promise<void>;
const Context = createContext<{
  options: Options;
  save: Save;
  locked: boolean;
}>({
  locked: true,
  options: defaults,
  save: async () => {},
});
export const useOptions = () => useContext(Context);
function applyMode(value: string) {
  Appearance.setColorScheme(
    value === 'light' || value === 'dark' ? value : 'unspecified',
  );
}
export function Preferences({ children }: { children: React.ReactNode }) {
  const [options, set] = useState(defaults),
    [ready, start] = useState(false),
    [locked, lock] = useState(true),
    [error, fail] = useState('');
  const pending = useRef(false);
  const unlock = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    try {
      await call('authenticate');
      lock(false);
      fail('');
    } catch (e) {
      fail(String(e));
    } finally {
      pending.current = false;
    }
  }, []);
  const load = useCallback(() => {
    call('options')
      .then(result => {
        const next = { ...defaults, ...result.options };
        applyMode(next.mode);
        set(next);
        lock(next.lock);
        start(true);
        fail('');
        if (next.lock && AppState.currentState === 'active') unlock();
      })
      .catch(() => fail('Не удалось загрузить настройки'));
  }, [unlock]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (!options.lock) return;
    const sub = AppState.addEventListener('change', state => {
      if (state === 'background') lock(true);
    });
    return () => sub.remove();
  }, [options.lock]);
  const save: Save = async (key, value) => {
    try {
      if (key === 'lock') await call('authenticate');
      const result = await call('saveOptions', { key, value });
      set({ ...defaults, ...result.options });
      if (key === 'mode') applyMode(String(value));
    } catch (e) {
      Alert.alert('Настройка не изменена', String(e));
    }
  };
  const { styles: s } = useStyles();
  return (
    <Context.Provider value={{ options, save, locked }}>
      {ready && children}
      {(!ready || locked) && (
        <Modal visible onRequestClose={() => {}}>
          <View style={s.lock}>
            <Text style={s.title}>Pysh Chat</Text>
            <Text style={s.hint}>
              {error || (ready ? 'Приложение заблокировано' : 'Загрузка…')}
            </Text>
            {(ready || error !== '') && (
              <Pressable
                accessibilityRole="button"
                onPress={ready ? unlock : load}
              >
                <Text style={s.link}>
                  {ready ? 'Разблокировать' : 'Повторить'}
                </Text>
              </Pressable>
            )}
          </View>
        </Modal>
      )}
    </Context.Provider>
  );
}
const pages = {
  'Как подключиться':
    'На одном телефоне создайте комнату. Подключите остальные устройства к той же сети Wi-Fi или точке доступа. Выберите комнату или сканируйте QR-код. Сверьте код заявки и подтвердите вход на телефоне владельца. Для ПК включите вход через браузер в приглашении и сверьте отпечаток HTTPS-сертификата. При выходе владельца связь прервётся.',
  Конфиденциальность:
    'Профиль, история, настройки и загруженные вложения хранятся на устройстве. Профиль передаётся при входе в комнату. При включённой видимости фото его увидят участники. Скрытие фото не стирает ранее переданные копии. Владелец получает общие сообщения. Личные сообщения через ретранслятор шифруются между клиентами. Сверяйте коды безопасности. Веб-страницу предоставляет телефон владельца: используйте браузер только с доверенным владельцем. Проверка обновлений обращается к pyshnet.ru и spamigor.ru при доступности интернета. Удаление локальной истории не удаляет копии у собеседников или в «Загрузках».',
  'Пользовательское соглашение':
    'Подключайтесь только к разрешённым сетям и соблюдайте правила площадки и перевозчика. Передавайте только материалы, которыми вправе делиться. Проверяйте собеседников и открывайте файлы только из доверенных источников. Приложение зависит от локальной связи и работы телефона владельца. Доставка и восстановление данных не гарантированы. Сохраняйте важные документы отдельно.',
};
export function Settings({
  close,
  trusted,
}: {
  close: () => void;
  trusted: React.ReactNode;
}) {
  const { styles: s, colors: c } = useStyles();
  const { options: o, save } = useOptions();
  const [storage, manage] = useState(false),
    [page, show] = useState<keyof typeof pages>();
  const [alerts, update] =
    useState<Awaited<ReturnType<typeof call>>['alerts']>();
  useEffect(() => {
    call('options')
      .then(r => update(r.alerts))
      .catch(() => Alert.alert('Настройки уведомлений недоступны'));
  }, []);
  function toggle(title: string, value: boolean, change: (v: boolean) => void) {
    return (
      <View style={s.row}>
        <Text style={s.text}>{title}</Text>
        <Switch
          accessibilityLabel={title}
          value={value}
          onValueChange={change}
          trackColor={{ true: c.accent, false: c.track }}
        />
      </View>
    );
  }
  function choice<T extends string | number>(
    title: string,
    values: readonly [T, string][],
    value: T,
    change: (v: T) => void,
  ) {
    return (
      <View style={s.section}>
        <Text style={s.label}>{title}</Text>
        <View style={s.wrap}>
          {values.map(([key, label]) => (
            <Pressable
              key={key}
              accessibilityRole="radio"
              accessibilityState={{ checked: key === value }}
              style={[s.chip, key === value && s.selected]}
              onPress={() => change(key)}
            >
              <Text style={key === value ? s.active : s.label}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    );
  }
  const back = () => (page ? show(undefined) : close());
  return (
    <Modal visible animationType="slide" onRequestClose={back}>
      <SafeAreaView style={s.page}>
        <View style={s.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Назад"
            onPress={back}
          >
            <Text style={s.title}>←</Text>
          </Pressable>
          <Text style={s.title}>{page ?? 'Настройки'}</Text>
        </View>
        <ScrollView key={page ?? 'main'} contentContainerStyle={s.content}>
          {page ? (
            <Text style={s.article}>{pages[page]}</Text>
          ) : (
            <>
              <Text style={s.group}>Оформление</Text>
              {choice(
                'Тема',
                [
                  ['unspecified', 'Система'],
                  ['light', 'Светлая'],
                  ['dark', 'Тёмная'],
                ],
                o.mode,
                v => save('mode', v),
              )}
              {choice(
                'Размер текста сообщений',
                [
                  [14, 'Мелкий'],
                  [16, 'Обычный'],
                  [19, 'Крупный'],
                  [22, 'Очень крупный'],
                ],
                o.font,
                v => save('font', v),
              )}
              <Text style={[s.sample, { fontSize: o.font }]}>
                Так выглядит сообщение
              </Text>
              {toggle('Фон с пузырями', o.wall, v => save('wall', v))}
              <Text style={s.group}>Уведомления</Text>
              {alerts &&
                (['sound', 'vibrate', 'private'] as const).map(option => (
                  <View key={option}>
                    {toggle(
                      {
                        sound: 'Звук',
                        vibrate: 'Вибрация',
                        private: 'Скрывать на экране блокировки',
                      }[option],
                      alerts[option],
                      async value => {
                        try {
                          await call('configureAlerts', { option, value });
                          update(prev => prev && { ...prev, [option]: value });
                        } catch {
                          Alert.alert('Не удалось сохранить настройку');
                        }
                      },
                    )}
                  </View>
                ))}
              {toggle('Показывать текст сообщений', o.preview, v =>
                save('preview', v),
              )}
              <Pressable onPress={() => call('systemAlerts')}>
                <Text style={s.link}>Уведомления в Android ›</Text>
              </Pressable>
              <Text style={s.group}>Конфиденциальность</Text>
              {toggle('Отправлять отметки о прочтении', o.receipts, v =>
                save('receipts', v),
              )}
              {toggle('Показывать фото участникам', o.photo, v =>
                save('photo', v),
              )}
              {toggle('Личные чаты со мной', o.dm, v => save('dm', v))}
              {toggle('Блокировка приложения', o.lock, v => save('lock', v))}
              <Text style={s.hint}>
                При запуске и после сворачивания Android запросит биометрию или
                доступный способ разблокировки. Сеанс продолжит работать в фоне.
                Уведомления настраиваются отдельно.
              </Text>
              <Text style={s.group}>Доверенные устройства</Text>
              {React.Children.count(trusted) ? (
                trusted
              ) : (
                <Text style={s.hint}>Нет сохранённых устройств</Text>
              )}
              <Text style={s.group}>Мои комнаты</Text>
              <Text style={s.hint}>
                Правила для комнат, которые вы создаёте. Для соблюдения
                ограничений на прямых каналах обновите все устройства.
              </Text>
              {toggle('Разрешить личные чаты', o.allowDM, v =>
                save('allowDM', v),
              )}
              {toggle('Разрешить вложения и голосовые', o.fileMB > 0, v =>
                save('fileMB', v ? 2048 : 0),
              )}
              {o.fileMB > 0 &&
                choice(
                  'Максимальный размер файла',
                  [
                    [10, '10 МиБ'],
                    [50, '50 МиБ'],
                    [100, '100 МиБ'],
                    [500, '500 МиБ'],
                    [2048, '2 ГиБ'],
                  ],
                  o.fileMB,
                  v => save('fileMB', v),
                )}
              <Text style={s.hint}>
                Веб-клиенты отмечены в списке участников. Там можно отключить
                отдельного клиента, а в приглашении — весь веб-доступ.
              </Text>
              <Text style={s.group}>Данные</Text>
              <Pressable onPress={() => manage(true)}>
                <Text style={s.link}>Память и автоочистка ›</Text>
              </Pressable>
              <Text style={s.group}>О приложении</Text>
              <UpdatePanel />
              {(Object.keys(pages) as (keyof typeof pages)[]).map(name => (
                <Pressable key={name} onPress={() => show(name)}>
                  <Text style={s.link}>{name} ›</Text>
                </Pressable>
              ))}
            </>
          )}
        </ScrollView>
        {storage && <Archive storageOnly close={() => manage(false)} />}
      </SafeAreaView>
    </Modal>
  );
}
const useStyles = themed(c =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: c.page },
    lock: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
      gap: 16,
      backgroundColor: c.page,
    },
    header: {
      paddingHorizontal: 20,
      paddingVertical: 14,
      flexDirection: 'row',
      gap: 20,
      alignItems: 'center',
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: c.divider,
    },
    title: { fontSize: 21, fontWeight: '700', color: c.text, flexShrink: 1 },
    content: { paddingHorizontal: 20, paddingBottom: 40 },
    group: {
      marginTop: 22,
      marginBottom: 10,
      fontSize: 18,
      fontWeight: '700',
      color: c.accent,
    },
    section: { gap: 10, marginVertical: 8 },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      paddingHorizontal: 13,
      paddingVertical: 11,
      borderRadius: 18,
      backgroundColor: c.input,
    },
    selected: { backgroundColor: c.accent },
    active: { color: c.onPrimary, fontWeight: '600', fontSize: 15 },
    label: { color: c.text, fontSize: 15 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 50,
      gap: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: c.divider,
    },
    text: { flex: 1, fontSize: 16, color: c.text },
    link: {
      paddingVertical: 14,
      color: c.accent,
      fontSize: 16,
      fontWeight: '600',
    },
    hint: { color: c.muted, lineHeight: 20, marginVertical: 6 },
    sample: {
      color: c.text,
      backgroundColor: c.iconBackground,
      borderRadius: 16,
      padding: 14,
      alignSelf: 'flex-end',
      marginVertical: 8,
    },
    article: { color: c.text, fontSize: 17, lineHeight: 26, paddingTop: 20 },
  }),
);
