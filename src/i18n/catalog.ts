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
 * Built-in listener locales: ro, nb, ru (below), English (locales/en.ts) and
 * the 22 languages under locales/, so the listener app reads naturally in the
 * languages churches most often add. A language outside this list is translated
 * once per church by the text model when it is added (server/i18n/generate.ts)
 * and served from the church's interface strings; until then, English.
 *
 * Keys are flat dotted strings. A `{name}` placeholder is filled at render time.
 * The resolver (resolve.ts) overlays a church's reviewed, generated strings for
 * languages added later; the catalogs here are the built-in source of truth.
 */
import { en } from './locales/en.ts';
import { es } from './locales/es.ts';
import { pt } from './locales/pt.ts';
import { fr } from './locales/fr.ts';
import { de } from './locales/de.ts';
import { it } from './locales/it.ts';
import { nl } from './locales/nl.ts';
import { sv } from './locales/sv.ts';
import { da } from './locales/da.ts';
import { fi } from './locales/fi.ts';
import { pl } from './locales/pl.ts';
import { uk } from './locales/uk.ts';
import { hu } from './locales/hu.ts';
import { cs } from './locales/cs.ts';
import { sk } from './locales/sk.ts';
import { bg } from './locales/bg.ts';
import { el } from './locales/el.ts';
import { tr } from './locales/tr.ts';
import { ar } from './locales/ar.ts';
import { fa } from './locales/fa.ts';
import { zh } from './locales/zh.ts';
import { ko } from './locales/ko.ts';
import { ja } from './locales/ja.ts';
export const BUILT_IN_EXTRA_LOCALES = ['es', 'pt', 'fr', 'de', 'it', 'nl', 'sv', 'da', 'fi', 'pl', 'uk', 'hu', 'cs', 'sk', 'bg', 'el', 'tr', 'ar', 'fa', 'zh', 'ko', 'ja'] as const;
/** Every language the listener interface ships with (the first four are the original listener locales). */
export const LISTENER_LOCALES = ['ro', 'nb', 'en', 'ru', ...BUILT_IN_EXTRA_LOCALES] as const;
export type Locale = string;

export const BASE_LOCALE = 'en';

/** Right-to-left scripts; the listener layout mirrors for these (logical CSS properties and `dir` on the root). */
const RTL_LANGUAGES = new Set(['ar', 'he', 'fa', 'ur', 'ps', 'ckb', 'yi', 'dv', 'sd', 'ug']);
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
  'read.toNewText': 'La textul nou',
  'app.loading': 'Se încarcă…',
  'weak.note': 'Conexiune slabă. Sunetul se poate întrerupe pentru scurt timp.',
  'read.area': 'Textul slujbei',
  'choose.prompt': 'Alege limba',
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
  'read.toNewText': 'Til den nye teksten',
  'app.loading': 'Laster…',
  'weak.note': 'Svak forbindelse. Lyden kan falle ut et øyeblikk.',
  'read.area': 'Teksten fra gudstjenesten',
  'choose.prompt': 'Velg språk',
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
  'read.toNewText': 'К новому тексту',
  'app.loading': 'Загрузка…',
  'weak.note': 'Слабое соединение. Звук может ненадолго прерываться.',
  'read.area': 'Текст богослужения',
  'choose.prompt': 'Выберите язык',
};

export const CATALOGS: Record<string, Strings> = { en, ro, nb, ru, es, pt, fr, de, it, nl, sv, da, fi, pl, uk, hu, cs, sk, bg, el, tr, ar, fa, zh, ko, ja };
