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
  'song.asSung': 'Netradus acum. Apare așa cum se cântă.',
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
  'read.options': 'Opțiuni',
  'choose.prompt': 'Alege limba',
  'help.title': 'Ce nu merge?',
  'help.describeLabel': 'Sau spune cu cuvintele tale',
  'help.find': 'Caută o soluție',
  'help.finding': 'Caut o soluție…',
  'help.stepOf': 'Pasul {n} din {total}',
  'help.worked': 'Acum merge',
  'help.next': 'Tot nu merge',
  'help.solved': 'Bine, acum merge.',
  'help.noMore': 'Nimic de aici nu a rezolvat problema. Scrie echipei: vede telefonul tău și te poate ajuta.',
  'help.toTeam': 'Scrie echipei',
  'help.chatNote': 'Scrie în limba ta. Echipa citește mesajul tradus și îți răspunde aici.',
  'help.chatLabel': 'Mesajul tău',
  'help.send': 'Trimite',
  'help.notSent': 'Nu s-a trimis. Așteaptă câteva secunde și încearcă din nou.',
  'help.back': 'Înapoi',
  'help.close': 'Închide',
  'help.issue.noSound': 'Nu aud nimic',
  'help.issue.cutting': 'Sunetul se tot întrerupe',
  'help.issue.delay': 'Traducerea vine mult în urmă',
  'help.issue.language': 'Nu e limba mea',
  'help.issue.text': 'Vreau să citesc textul',
  'help.issue.other': 'Altceva',
  'help.step.offline': 'Telefonul a pierdut conexiunea. Verifică Wi-Fi-ul sau datele mobile.',
  'help.step.notStarted': 'Traducerea nu a început încă. Pornește singură când echipa o pornește.',
  'help.step.song': 'Acum se cântă: traducerea vorbită face pauză, iar versurile sunt pe ecran. Revine după cântare.',
  'help.step.speakerYours': 'Vorbitorul vorbește acum în limba ta, deci nu e nimic de tradus.',
  'help.step.langStarting': 'Traducerea în limba ta pornește. Așteaptă câteva secunde.',
  'help.step.weak': 'Conexiunea e slabă. Apropie-te de Wi-Fi sau schimbă între Wi-Fi și date mobile.',
  'help.step.keepOpen': 'Ține aplicația deschisă și ecranul aprins: unele telefoane opresc sunetul în fundal.',
  'help.step.volume': 'Dă volumul mai tare din butoanele laterale. Pe iPhone, oprește modul silențios. Căștile Bluetooth trebuie să fie conectate la acest telefon.',
  'help.step.delayNormal': 'Câteva secunde în urma vorbitorului e normal pentru o traducere. Dacă e mult mai mult, reconectează-te.',
  'help.step.startSound': 'Sunetul e oprit. Apasă butonul ca să-l pornești.',
  'help.step.testTone': 'Pornește un sunet de test. Dacă îl auzi, sunetul telefonului merge.',
  'help.step.reconnect': 'Reconectează-te la traducere.',
  'help.step.reload': 'Reîncarcă aplicația. Limba aleasă rămâne.',
  'help.step.changeLanguage': 'Alege din nou limba ta.',
  'help.step.showText': 'Pornește textul ca să citești traducerea.',
  'help.do.startSound': 'Pornește sunetul',
  'help.do.testTone': 'Sunet de test',
  'help.do.reconnect': 'Reconectează',
  'help.do.reload': 'Reîncarcă aplicația',
  'help.do.changeLanguage': 'Alege limba',
  'help.do.showText': 'Arată textul',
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
  'song.asSung': 'Ikke oversatt nå. Vises slik det synges.',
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
  'read.options': 'Valg',
  'choose.prompt': 'Velg språk',
  'help.title': 'Hva fungerer ikke?',
  'help.describeLabel': 'Eller si det med dine egne ord',
  'help.find': 'Finn en løsning',
  'help.finding': 'Leter etter en løsning…',
  'help.stepOf': 'Trinn {n} av {total}',
  'help.worked': 'Nå virker det',
  'help.next': 'Virker fortsatt ikke',
  'help.solved': 'Fint, nå virker det.',
  'help.noMore': 'Ingenting her løste det. Skriv til teamet: de ser telefonen din og kan hjelpe deg.',
  'help.toTeam': 'Skriv til teamet',
  'help.chatNote': 'Skriv på ditt eget språk. Teamet leser det oversatt og svarer her.',
  'help.chatLabel': 'Meldingen din',
  'help.send': 'Send',
  'help.notSent': 'Ikke sendt. Vent noen sekunder og prøv igjen.',
  'help.back': 'Tilbake',
  'help.close': 'Lukk',
  'help.issue.noSound': 'Jeg hører ingenting',
  'help.issue.cutting': 'Lyden faller stadig ut',
  'help.issue.delay': 'Oversettelsen ligger langt etter',
  'help.issue.language': 'Det er ikke mitt språk',
  'help.issue.text': 'Jeg vil lese teksten',
  'help.issue.other': 'Noe annet',
  'help.step.offline': 'Telefonen har mistet forbindelsen. Sjekk Wi-Fi eller mobildata.',
  'help.step.notStarted': 'Oversettelsen har ikke startet ennå. Den begynner av seg selv når teamet starter den.',
  'help.step.song': 'Nå synges det: den talte oversettelsen tar pause, og ordene står på skjermen. Den kommer tilbake etter sangen.',
  'help.step.speakerYours': 'Taleren snakker ditt språk akkurat nå, så det er ingenting å oversette.',
  'help.step.langStarting': 'Oversettelsen til ditt språk starter. Vent noen sekunder.',
  'help.step.weak': 'Forbindelsen er svak. Gå nærmere Wi-Fi, eller bytt mellom Wi-Fi og mobildata.',
  'help.step.keepOpen': 'Hold appen åpen og skjermen på: noen telefoner stopper lyden i bakgrunnen.',
  'help.step.volume': 'Skru opp volumet med knappene på siden. På iPhone må lydløs modus være av. Bluetooth-hodetelefoner må være koblet til denne telefonen.',
  'help.step.delayNormal': 'Noen sekunder etter taleren er normalt for en oversettelse. Er det mye mer, koble til på nytt.',
  'help.step.startSound': 'Lyden er av. Trykk på knappen for å starte den.',
  'help.step.testTone': 'Spill av en testlyd. Hører du den, virker lyden på telefonen.',
  'help.step.reconnect': 'Koble til oversettelsen på nytt.',
  'help.step.reload': 'Last inn appen på nytt. Språket ditt forblir valgt.',
  'help.step.changeLanguage': 'Velg språket ditt på nytt.',
  'help.step.showText': 'Slå på teksten for å lese oversettelsen.',
  'help.do.startSound': 'Start lyden',
  'help.do.testTone': 'Spill av testlyd',
  'help.do.reconnect': 'Koble til på nytt',
  'help.do.reload': 'Last inn appen på nytt',
  'help.do.changeLanguage': 'Velg språk',
  'help.do.showText': 'Vis teksten',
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
  'song.asSung': 'Сейчас без перевода. Показано так, как поётся.',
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
  'read.options': 'Настройки',
  'choose.prompt': 'Выберите язык',
  'help.title': 'Что не работает?',
  'help.describeLabel': 'Или опишите своими словами',
  'help.find': 'Найти решение',
  'help.finding': 'Ищем решение…',
  'help.stepOf': 'Шаг {n} из {total}',
  'help.worked': 'Теперь работает',
  'help.next': 'Всё ещё не работает',
  'help.solved': 'Хорошо, теперь работает.',
  'help.noMore': 'Ничего из этого не помогло. Напишите команде: она видит ваш телефон и может помочь.',
  'help.toTeam': 'Написать команде',
  'help.chatNote': 'Пишите на своём языке. Команда читает перевод и отвечает здесь.',
  'help.chatLabel': 'Ваше сообщение',
  'help.send': 'Отправить',
  'help.notSent': 'Не отправлено. Подождите несколько секунд и попробуйте снова.',
  'help.back': 'Назад',
  'help.close': 'Закрыть',
  'help.issue.noSound': 'Я ничего не слышу',
  'help.issue.cutting': 'Звук всё время прерывается',
  'help.issue.delay': 'Перевод сильно отстаёт',
  'help.issue.language': 'Это не мой язык',
  'help.issue.text': 'Я хочу читать текст',
  'help.issue.other': 'Другое',
  'help.step.offline': 'Телефон потерял соединение. Проверьте Wi-Fi или мобильный интернет.',
  'help.step.notStarted': 'Перевод ещё не начался. Он начнётся сам, когда команда его запустит.',
  'help.step.song': 'Сейчас поют: устный перевод на паузе, а слова на экране. Он вернётся после песни.',
  'help.step.speakerYours': 'Сейчас оратор говорит на вашем языке, поэтому переводить нечего.',
  'help.step.langStarting': 'Перевод на ваш язык запускается. Подождите несколько секунд.',
  'help.step.weak': 'Слабое соединение. Подойдите ближе к Wi-Fi или переключитесь между Wi-Fi и мобильным интернетом.',
  'help.step.keepOpen': 'Держите приложение открытым и экран включённым: некоторые телефоны выключают звук в фоне.',
  'help.step.volume': 'Увеличьте громкость боковыми кнопками. На iPhone выключите беззвучный режим. Bluetooth-наушники должны быть подключены к этому телефону.',
  'help.step.delayNormal': 'Отставание на несколько секунд — это нормально для перевода. Если намного больше, переподключитесь.',
  'help.step.startSound': 'Звук выключен. Нажмите кнопку, чтобы включить его.',
  'help.step.testTone': 'Включите тестовый звук. Если вы его слышите, звук телефона работает.',
  'help.step.reconnect': 'Переподключитесь к переводу.',
  'help.step.reload': 'Перезагрузите приложение. Выбранный язык сохранится.',
  'help.step.changeLanguage': 'Выберите свой язык ещё раз.',
  'help.step.showText': 'Включите текст, чтобы читать перевод.',
  'help.do.startSound': 'Включить звук',
  'help.do.testTone': 'Тестовый звук',
  'help.do.reconnect': 'Переподключиться',
  'help.do.reload': 'Перезагрузить приложение',
  'help.do.changeLanguage': 'Выбрать язык',
  'help.do.showText': 'Показать текст',
};

export const CATALOGS: Record<string, Strings> = { en, ro, nb, ru, es, pt, fr, de, it, nl, sv, da, fi, pl, uk, hu, cs, sk, bg, el, tr, ar, fa, zh, ko, ja };
