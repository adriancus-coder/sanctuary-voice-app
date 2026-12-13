/**
 * Interface strings for Sanctuary Voice.
 *
 * English is the base locale: it defines the canonical set of keys, every other
 * locale must carry exactly those keys (enforced by catalog.test.ts, which runs
 * in `npm run check`), and it is the fallback a listener sees for a language that
 * has no catalog yet (never Romanian — see the listener-language addition in
 * docs/SPEC.md). ro, nb and ru are the shipped listener locales; the team
 * interface uses ro, en and nb.
 *
 * Keys are flat dotted strings. A `{name}` placeholder is filled at render time.
 * The resolver (resolve.ts) overlays a church's reviewed, generated strings for
 * languages added later; the catalogs here are the built-in source of truth.
 */
export const LISTENER_LOCALES = ['ro', 'nb', 'en', 'ru'] as const;
export type Locale = string;

export const BASE_LOCALE = 'en';

/** Right-to-left scripts; listener layout must mirror for these when added. */
const RTL_LANGUAGES = new Set(['ar', 'he', 'fa', 'ur']);
export function directionOf(lang: string): 'ltr' | 'rtl' {
  return RTL_LANGUAGES.has(lang.toLowerCase().split('-')[0] ?? '') ? 'rtl' : 'ltr';
}

export type Strings = Record<string, string>;

/** Native name of a language, shown on its own listener button. */
export const LANGUAGE_NATIVE_NAME: Record<string, string> = {
  ro: 'Română',
  nb: 'Norsk',
  no: 'Norsk',
  en: 'English',
  ru: 'Русский',
};

/** The deliberately multilingual prompt on the choose-language screen (same in every locale). */
export const CHOOSE_LANGUAGE_PROMPT = 'Velg språk / Choose language / Alege limba / Выберите язык';

const en: Strings = {
  'live': 'Live',
  'device.phone': 'Phone {code}',
  // Choose-language screen (1)
  'choose.listenToTranslation': 'Listen to the translation',
  'choose.headsetNote': 'Put your headphones on. The language you choose stays saved on this phone.',
  // Listen screen (2)
  'listen.heading.on': 'You are hearing the translation',
  'listen.heading.off': 'Sound off',
  'listen.speakingNow': 'The speaker is now speaking {language}',
  'listen.yourLanguage': 'The speaker is speaking your language',
  'listen.waitingPlace': 'Your language starts in a moment: the church is translating into many languages right now.',
  'listen.showText': 'Show the text too',
  'listen.voiceAtSongs': 'Voice for songs',
  'voice.label': 'Voice of the translation',
  'voice.woman': 'Woman',
  'voice.man': 'Man',
  'listen.screenStaysOn': 'The screen stays on and dims by itself, so the sound does not stop.',
  'listen.pause': 'Pause',
  'listen.play': 'Play',
  'action.haveProblem': 'I have a problem',
  // Listen-and-read screen (3)
  'read.listeningIn': 'You are listening in {language}',
  'read.hideText': 'Hide the text',
  'read.smaller': 'Smaller text',
  'read.larger': 'Larger text',
  // Song screen (4)
  'song.label': 'Song',
  'song.next': 'Next: {section}',
  'song.voiceReadsVerses': 'The voice reads the verses — once, at the start of the verse',
  // Waiting screen
  'waiting.heading': 'Starting soon',
  'waiting.note': 'The translation has not started yet. This screen will begin by itself.',
  // Audio needs a tap
  'audio.tapToHear': 'Tap here to hear',
  'headphones.connect': 'Connect headphones to listen',
  'headphones.confirmTitle': 'Put on your headphones',
  'headphones.confirmBody': 'The translation is for your ears only, so it does not disturb the room.',
  'headphones.confirm': 'My headphones are on',
  'headphones.resumes': 'The sound starts by itself when you connect them.',
  // Problem flow
  'problem.heading': 'I have a problem',
  'problem.send': 'Send my phone’s status to the team',
  'problem.sent': 'Sent. The team can see your phone now.',
  'problem.cancel': 'Cancel',
  // Low-bandwidth
  'lowBandwidth.on': 'Low-bandwidth mode is on',
  'audio.reconnecting': 'The sound was interrupted, reconnecting…',

  'msg.fromTeam': 'Message from the team',
  'msg.startAudio': 'Press the button to hear the translation.',
  'msg.volume': 'Turn up the volume of your phone with the buttons on its side.',
  'msg.headphones': 'Check that your headphones are connected to this phone.',
  'msg.ok': 'Got it',
  'error.noConnection': 'No internet connection. It tries again by itself.',
  'error.noChurch': 'There is no church at this address. Check the address or scan the code again.',
  'error.blocked': 'The team has stopped this phone. Please speak to them.',
  'error.full': 'All places for this service are taken. Please ask the team.',
  'error.noAudio': 'The sound is not available right now. Please tell the team.',
  'error.other': 'Something went wrong. It tries again by itself.',
  'error.retry': 'Try again',
  'error.noAddress': "Scan the church's QR code, or open the link the church gave you.",
  'app.android': 'Get the Android app',
};

const ro: Strings = {
  'live': 'În direct',
  'device.phone': 'Telefon {code}',
  'choose.listenToTranslation': 'Ascultă traducerea',
  'choose.headsetNote': 'Pune-ți căștile. Limba aleasă rămâne salvată pe acest telefon.',
  'listen.heading.on': 'Asculți traducerea',
  'listen.heading.off': 'Sunet oprit',
  'listen.speakingNow': 'Vorbitorul vorbește acum în {language}',
  'listen.yourLanguage': 'Vorbitorul vorbește în limba ta',
  'listen.waitingPlace': 'Limba ta pornește în curând: biserica traduce acum în multe limbi.',
  'listen.showText': 'Arată și textul',
  'listen.voiceAtSongs': 'Voce la cântări',
  'voice.label': 'Vocea traducerii',
  'voice.woman': 'Femeie',
  'voice.man': 'Bărbat',
  'listen.screenStaysOn': 'Ecranul rămâne aprins și se întunecă singur, ca sunetul să nu se oprească.',
  'listen.pause': 'Pune pe pauză',
  'listen.play': 'Pornește',
  'action.haveProblem': 'Am o problemă',
  'read.listeningIn': 'Asculți în {language}',
  'read.hideText': 'Ascunde textul',
  'read.smaller': 'Text mai mic',
  'read.larger': 'Text mai mare',
  'song.label': 'Cântare',
  'song.next': 'Urmează: {section}',
  'song.voiceReadsVerses': 'Vocea citește versurile — o dată, la începutul strofei',
  'waiting.heading': 'Începe în curând',
  'waiting.note': 'Traducerea nu a început încă. Acest ecran pornește singur.',
  'audio.tapToHear': 'Apasă aici ca să auzi',
  'headphones.connect': 'Conectează căștile ca să asculți',
  'headphones.confirmTitle': 'Pune-ți căștile',
  'headphones.confirmBody': 'Traducerea se aude doar în căști, ca să nu deranjeze sala.',
  'headphones.confirm': 'Am căștile puse',
  'headphones.resumes': 'Sunetul pornește singur când le conectezi.',
  'problem.heading': 'Am o problemă',
  'problem.send': 'Trimite starea telefonului către echipă',
  'problem.sent': 'Trimis. Echipa vede acum telefonul tău.',
  'problem.cancel': 'Anulează',
  'lowBandwidth.on': 'Modul cu bandă redusă este pornit',
  'audio.reconnecting': 'Sunetul s-a întrerupt, reconectăm…',

  'msg.fromTeam': 'Mesaj de la echipă',
  'msg.startAudio': 'Apasă butonul ca să auzi traducerea.',
  'msg.volume': 'Dă volumul telefonului mai tare, din butoanele de pe margine.',
  'msg.headphones': 'Verifică dacă ai căștile conectate la acest telefon.',
  'msg.ok': 'Am înțeles',
  'error.noConnection': 'Nu există conexiune la internet. Se încearcă din nou, singur.',
  'error.noChurch': 'Nu există nicio biserică la această adresă. Verifică adresa sau scanează din nou codul.',
  'error.blocked': 'Echipa a oprit acest telefon. Te rugăm să vorbești cu ei.',
  'error.full': 'Toate locurile pentru acest serviciu sunt ocupate. Te rugăm să întrebi echipa.',
  'error.noAudio': 'Sunetul nu este disponibil acum. Te rugăm să anunți echipa.',
  'error.other': 'Ceva nu a mers. Se încearcă din nou, singur.',
  'error.retry': 'Încearcă din nou',
  'error.noAddress': 'Scanează codul QR al bisericii sau deschide linkul primit de la biserică.',
  'app.android': 'Instalează aplicația pentru Android',
};

const nb: Strings = {
  'live': 'Direkte',
  'device.phone': 'Telefon {code}',
  'choose.listenToTranslation': 'Lytt til oversettelsen',
  'choose.headsetNote': 'Ta på deg hodetelefonene. Språket du velger, lagres på denne telefonen.',
  'listen.heading.on': 'Du hører oversettelsen',
  'listen.heading.off': 'Lyd av',
  'listen.speakingNow': 'Taleren snakker nå {language}',
  'listen.yourLanguage': 'Taleren snakker ditt språk',
  'listen.waitingPlace': 'Språket ditt starter straks: kirken oversetter til mange språk akkurat nå.',
  'listen.showText': 'Vis teksten også',
  'listen.voiceAtSongs': 'Stemme ved sanger',
  'voice.label': 'Stemmen i oversettelsen',
  'voice.woman': 'Kvinne',
  'voice.man': 'Mann',
  'listen.screenStaysOn': 'Skjermen holder seg på og dempes av seg selv, slik at lyden ikke stopper.',
  'listen.pause': 'Pause',
  'listen.play': 'Spill av',
  'action.haveProblem': 'Jeg har et problem',
  'read.listeningIn': 'Du lytter på {language}',
  'read.hideText': 'Skjul teksten',
  'read.smaller': 'Mindre tekst',
  'read.larger': 'Større tekst',
  'song.label': 'Sang',
  'song.next': 'Neste: {section}',
  'song.voiceReadsVerses': 'Stemmen leser versene — én gang, ved starten av verset',
  'waiting.heading': 'Starter snart',
  'waiting.note': 'Oversettelsen har ikke startet ennå. Denne skjermen starter av seg selv.',
  'audio.tapToHear': 'Trykk her for å høre',
  'headphones.connect': 'Koble til hodetelefoner for å lytte',
  'headphones.confirmTitle': 'Ta på deg hodetelefonene',
  'headphones.confirmBody': 'Oversettelsen er bare for dine ører, så den ikke forstyrrer salen.',
  'headphones.confirm': 'Jeg har hodetelefonene på',
  'headphones.resumes': 'Lyden starter av seg selv når du kobler dem til.',
  'problem.heading': 'Jeg har et problem',
  'problem.send': 'Send telefonens status til teamet',
  'problem.sent': 'Sendt. Teamet kan se telefonen din nå.',
  'problem.cancel': 'Avbryt',
  'lowBandwidth.on': 'Lavbåndbredde-modus er på',
  'audio.reconnecting': 'Lyden ble avbrutt, vi kobler til igjen…',

  'msg.fromTeam': 'Melding fra teamet',
  'msg.startAudio': 'Trykk på knappen for å høre oversettelsen.',
  'msg.volume': 'Skru opp volumet på telefonen med knappene på siden.',
  'msg.headphones': 'Sjekk at hodetelefonene er koblet til denne telefonen.',
  'msg.ok': 'Greit',
  'error.noConnection': 'Ingen internettforbindelse. Den prøver igjen av seg selv.',
  'error.noChurch': 'Det finnes ingen menighet på denne adressen. Sjekk adressen eller skann koden på nytt.',
  'error.blocked': 'Teamet har stoppet denne telefonen. Ta kontakt med dem.',
  'error.full': 'Alle plassene for denne gudstjenesten er opptatt. Spør teamet.',
  'error.noAudio': 'Lyden er ikke tilgjengelig akkurat nå. Si fra til teamet.',
  'error.other': 'Noe gikk galt. Den prøver igjen av seg selv.',
  'error.retry': 'Prøv igjen',
  'error.noAddress': 'Skann menighetens QR-kode, eller åpne lenken du fikk fra menigheten.',
  'app.android': 'Hent Android-appen',
};

const ru: Strings = {
  'live': 'В эфире',
  'device.phone': 'Телефон {code}',
  'choose.listenToTranslation': 'Слушать перевод',
  'choose.headsetNote': 'Наденьте наушники. Выбранный язык сохранится на этом телефоне.',
  'listen.heading.on': 'Вы слушаете перевод',
  'listen.heading.off': 'Звук выключен',
  'listen.speakingNow': 'Сейчас говорящий говорит на языке: {language}',
  'listen.yourLanguage': 'Говорящий говорит на вашем языке',
  'listen.waitingPlace': 'Ваш язык скоро начнётся: сейчас церковь переводит на много языков.',
  'listen.showText': 'Показывать и текст',
  'listen.voiceAtSongs': 'Голос для песен',
  'voice.label': 'Голос перевода',
  'voice.woman': 'Женский',
  'voice.man': 'Мужской',
  'listen.screenStaysOn': 'Экран остаётся включённым и гаснет сам, чтобы звук не прерывался.',
  'listen.pause': 'Пауза',
  'listen.play': 'Воспроизвести',
  'action.haveProblem': 'У меня проблема',
  'read.listeningIn': 'Вы слушаете на языке: {language}',
  'read.hideText': 'Скрыть текст',
  'read.smaller': 'Мельче текст',
  'read.larger': 'Крупнее текст',
  'song.label': 'Песня',
  'song.next': 'Далее: {section}',
  'song.voiceReadsVerses': 'Голос читает строки — один раз, в начале куплета',
  'waiting.heading': 'Скоро начнётся',
  'waiting.note': 'Перевод ещё не начался. Этот экран запустится сам.',
  'audio.tapToHear': 'Нажмите здесь, чтобы слышать',
  'headphones.connect': 'Подключите наушники, чтобы слушать',
  'headphones.confirmTitle': 'Наденьте наушники',
  'headphones.confirmBody': 'Перевод слышен только в наушниках, чтобы не мешать залу.',
  'headphones.confirm': 'Наушники надеты',
  'headphones.resumes': 'Звук включится сам, когда вы их подключите.',
  'problem.heading': 'У меня проблема',
  'problem.send': 'Отправить состояние телефона команде',
  'problem.sent': 'Отправлено. Теперь команда видит ваш телефон.',
  'problem.cancel': 'Отмена',
  'lowBandwidth.on': 'Режим низкой пропускной способности включён',
  'audio.reconnecting': 'Звук прервался, переподключаемся…',

  'msg.fromTeam': 'Сообщение от команды',
  'msg.startAudio': 'Нажмите кнопку, чтобы слышать перевод.',
  'msg.volume': 'Сделайте звук телефона громче кнопками сбоку.',
  'msg.headphones': 'Проверьте, что наушники подключены к этому телефону.',
  'msg.ok': 'Понятно',
  'error.noConnection': 'Нет подключения к интернету. Попытка повторится сама.',
  'error.noChurch': 'По этому адресу нет церкви. Проверьте адрес или отсканируйте код ещё раз.',
  'error.blocked': 'Команда остановила этот телефон. Пожалуйста, обратитесь к ним.',
  'error.full': 'Все места на это служение заняты. Пожалуйста, обратитесь к команде.',
  'error.noAudio': 'Звук сейчас недоступен. Пожалуйста, сообщите команде.',
  'error.other': 'Что-то пошло не так. Попытка повторится сама.',
  'error.retry': 'Повторить',
  'error.noAddress': 'Отсканируйте QR-код церкви или откройте ссылку, которую дала церковь.',
  'app.android': 'Установить приложение для Android',
};

export const CATALOGS: Record<string, Strings> = { en, ro, nb, ru };
