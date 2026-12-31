import React, { useEffect, useState } from 'react';
import {
  BackHandler,
  NativeModules,
  Pressable,
  Text,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { themed } from './theme';
import { call } from './runtime';

const store = NativeModules.PyshChat.storeBuild;
const updates = store
  ? 'Эта сборка обновляется через RuStore. Приложение не запрашивает APK с серверов разработчика.'
  : 'Для проверки версии и загрузки APK приложение обращается через интернет к pyshnet.ru или spamigor.ru. Сервер видит IP-адрес и параметры запроса, но не получает профиль и переписку.';
export const documents = {
  Конфиденциальность: [
    'Профиль и сеть\nИмя, логин и необязательное фото хранятся на телефоне. Владелец получает профиль с заявкой, участники — после одобрения. Видимость фото можно отключить. Название комнаты объявляется в локальной сети. Устройства обмениваются адресами и идентификаторами ключей. Доверие можно отозвать в настройках.',
    'Переписка и звонки\nОбщая история и файлы доступны владельцу и участникам, в том числе новым. Личные чаты хранятся у собеседников. Владелец может пересылать зашифрованные личные сообщения, файлы и звонки и видеть объём трафика. Сверяйте коды безопасности. Открывайте веб-клиент только у доверенного владельца.',
    'Разрешения\nКамера нужна для QR и видео, микрофон — для голоса и звонков. Доступ к ближайшим устройствам или геопозиции на старых версиях Android может потребоваться для локальной сети. Уведомления могут показывать текст сообщений. Превью можно отключить.',
    'Удаление\nВыход из комнаты не удаляет историю. В настройках можно очистить данные чатов или настроить автоочистку. Удаление у себя может лишь скрыть запись. Удаление у всех применяется при синхронизации и не отзывает отдельные копии. Для полного удаления локальных данных очистите хранилище приложения в Android. Файлы в «Загрузках» удаляются отдельно.',
    'Обновления\n' + updates,
  ].join('\n\n'),
  'Пользовательское соглашение': [
    'Используйте только разрешённые сети. В самолёте соблюдайте правила перевозчика и указания экипажа. Владелец комнаты управляет доступом, может исключать участников и удалять сообщения.',
    'Передавайте только материалы, которыми вправе делиться. Не выдавайте себя за других, не распространяйте вредоносные файлы или чужие личные данные без законного основания. Проверяйте отправителя, прежде чем открывать вложения.',
    'Связь зависит от сети, настроек Android и телефона владельца. Доставка и восстановление данных не гарантированы. Не полагайтесь на приложение для экстренной связи. Сохраняйте важные документы отдельно.',
    'Получатели могут сохранять и пересылать материалы. Удаление сообщения не отзывает независимые копии. Эти условия не ограничивают права пользователя и ответственность разработчика в случаях, когда закон этого не допускает.',
  ].join('\n\n'),
};
export function Terms({ accepted }: { accepted: (time: number) => void }) {
  const { styles: s } = useStyles();
  const [page, show] = useState<keyof typeof documents>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!page) return false;
      show(undefined);
      return true;
    });
    return () => back.remove();
  }, [page]);
  async function accept() {
    setBusy(true);
    try {
      const result = await call('acceptTerms');
      if (!result.acceptedAt) throw Error();
      accepted(result.acceptedAt);
    } catch {
      setError(true);
      setBusy(false);
    }
  }
  return (
    <SafeAreaView style={s.page}>
      <ScrollView key={page ?? 'start'} contentContainerStyle={s.body}>
        <Text style={s.brand}>Pysh Chat</Text>
        <Text accessibilityRole="header" style={s.title}>
          {page ?? 'Перед началом'}
        </Text>
        {page ? (
          <>
            <Pressable
              accessibilityRole="button"
              onPress={() => show(undefined)}
            >
              <Text style={s.link}>← Назад</Text>
            </Pressable>
            <Text style={s.text}>{documents[page]}</Text>
          </>
        ) : (
          <>
            <Text style={s.text}>
              Владелец увидит ваш профиль при получении заявки, остальные
              участники — после одобрения. Фото необязательно.
            </Text>
            <Text style={s.text}>
              Общий чат хранится на телефоне владельца, личные чаты — у
              собеседников. Выход не стирает историю, а удаление сообщения не
              отзывает сохранённые копии.
            </Text>
            <Text style={s.text}>
              Если владелец выйдет, связь прервётся. Сохраняйте важные документы
              отдельно.
            </Text>
            <Text style={s.text}>{updates}</Text>
            {(Object.keys(documents) as (keyof typeof documents)[]).map(
              name => (
                <Pressable
                  key={name}
                  accessibilityRole="button"
                  onPress={() => show(name)}
                >
                  <Text style={s.link}>{name} ›</Text>
                </Pressable>
              ),
            )}
            {error && (
              <Text style={s.text}>
                Не удалось сохранить выбор. Попробуйте ещё раз.
              </Text>
            )}
            <Pressable
              disabled={busy}
              accessibilityRole="button"
              style={s.primary}
              onPress={accept}
            >
              <Text style={s.label}>Принять условия и продолжить</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => BackHandler.exitApp()}
            >
              <Text style={s.exit}>Выйти</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
const useStyles = themed(c =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: c.page },
    body: { padding: 22, gap: 16, flexGrow: 1, justifyContent: 'center' },
    brand: { color: c.primary, fontSize: 18, fontWeight: '700' },
    title: { color: c.text, fontSize: 26, fontWeight: '700' },
    text: { color: c.text, fontSize: 16, lineHeight: 23 },
    link: { color: c.primary, fontSize: 16, paddingVertical: 5 },
    primary: { backgroundColor: c.primary, padding: 15, borderRadius: 16 },
    label: {
      textAlign: 'center',
      color: c.onPrimary,
      fontWeight: '700',
      fontSize: 16,
    },
    exit: { textAlign: 'center', color: c.text, fontSize: 16, padding: 8 },
  }),
);
