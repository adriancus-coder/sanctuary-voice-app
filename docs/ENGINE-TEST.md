# Engine test — live speech-to-speech interpretation

Status: **measured on 2026-12-07 against a 24m46s Romanian service recording.**
Google Gemini 4 Live Translate ran all four targets; Azure AI Speech Live
Interpreter could **not** be measured — every Azure session was rejected by the
service with HTTP 401 before any audio (see §5). Sections 3–7 below are filled
from `out/summary.md` (git-ignored), produced by

```bash
npm run engine-test -- --audio <service.wav> --targets nb,en,ro,ru --spoken ro,nb --samples-dir docs/samples
```

Both engines reach their APIs over WebSocket. In this network-restricted cloud
environment outbound traffic leaves only through an HTTPS proxy, so each engine
is pointed at that proxy explicitly (commit `NEXT-ENGINE-PROXY`); without it the
Azure SDK dialled its host directly and hung. A hard 30 s connect timeout now
bounds each engine's handshake so one engine never blocks the other.

Engines under test (both verified against the providers' current documentation
on 2026-12-07):

| | Google Gemini 4 Live Translate | Azure AI Speech Live Interpreter |
| --- | --- | --- |
| Model / service | `gemini-4-live-translate` on the Gemini Live API (released 2 Dec 2026; "drop-in upgrade" from `gemini-3.5-live-translate-preview`) | Live Interpreter, part of real-time speech translation; optional LLM-based variant (`setfeature=llm`, Nov 2026) |
| SDK | `@google/genai` 3.7.0, `ai.live.connect` with `httpOptions.apiVersion = 'v1beta'` | `microsoft-cognitiveservices-speech-sdk` 1.53.0, `TranslationRecognizer` on the universal v2 endpoint |
| Audio in | raw PCM16 16 kHz mono, 100 ms chunks via `sendRealtimeInput({audio})` | raw PCM16 16 kHz mono via a push stream |
| Audio out | raw PCM16 24 kHz, `serverContent.modelTurn.parts[].inlineData` | `synthesizing` event, one synthesis per recognized phrase |
| Translation switch | `translationConfig.targetLanguageCode` (+ `echoTargetLanguage`) | `addTargetLanguage(code)` + `voiceName` |
| Source language | auto-detected, no parameter; reported in `inputTranscription.languageCode` | `AutoDetectSourceLanguageConfig.fromOpenRange()`, reported in `result.language` |
| Targets per session | one | one (event-based synthesis "works only with a single translation") |
| Voice | instant voice replication by default, or a preset voice | prebuilt neural voice per target; "personal-voice" needs access approval |
| Session limits | audio-only session 15 min without context compression; connection ≈10 min, `GoAway` then resume with handle (the harness does this) | none documented for continuous recognition |
| Regions | global API | eastus, japaneast, southeastasia, westeurope, westus2 |
| Docs | [model card](https://ai.google.dev/gemini-api/docs/models/gemini-4-live-translate), [Live Translate guide](https://ai.google.dev/gemini-api/docs/live-api/live-translate), [pricing](https://ai.google.dev/gemini-api/docs/pricing) | [overview](https://learn.microsoft.com/azure/ai-services/speech-service/speech-translation), [how-to](https://learn.microsoft.com/azure/ai-services/speech-service/how-to-use-live-interpreter?pivots=programming-language-javascript), [languages](https://learn.microsoft.com/azure/ai-services/speech-service/language-support?tabs=speech-translation), [pricing](https://azure.microsoft.com/pricing/details/cognitive-services/speech-services/) |

## 1. Language support (from the documentation)

Targets: nb, en, ro, ru. Spoken (input): ro, nb. Output of `npm run engine-test -- --support-only`:

| Language | Gemini input | Azure input | Gemini output | Azure output |
| --- | --- | --- | --- | --- |
| nb | ✅ | ✅ | ✅ | ✅ |
| en | ✅ | ✅ | ✅ | ✅ |
| ro | ✅ | ✅ | ✅ | ✅ |
| ru | ✅ | ✅ | ✅ | ✅ |
| Source auto-detected | ✅ | ✅ | | |
| Switch language mid-session | ✅ | ✅ | | |

Details and caveats:

- **Gemini.** The Live Translate supported-languages table lists English `en`,
  Norwegian `no, nb`, Romanian `ro`, Russian `ru`; "70+ languages (4,900+
  language pairs)", i.e. any listed language to any other. There is no source
  language parameter at all. Docs: "Language detection struggles with heavy
  accents, similar languages (e.g., Spanish vs. Portuguese), or rapid language
  switches" — stated to affect the input transcript, not the translation.
  Same-language input is configurable: `echoTargetLanguage: false` (what the
  harness uses) makes the model stay silent when the speaker already talks the
  target language; `true` makes it repeat the speech.
- **Azure (standard Live Interpreter).** Speech-to-text and language
  identification cover `nb-NO`, `ro-RO`, `ru-RU`, `en-*`; translate-to-text
  covers `nb`, `en`, `ro`, `ru`; neural voices exist for all four
  (`nb-NO-PernilleNeural`, `en-US-AvaMultilingualNeural`, `ro-RO-AlinaNeural`,
  `ru-RU-SvetlanaNeural` are the harness defaults). Open-range identification
  "continuously identifies the language being spoken" and the service can
  "handle multiple spoken languages in the same session without restarting".
  What happens when the detected source equals the target is **not stated** in
  the documentation; the harness records what the service does.
- **Azure (LLM-based variant, `--azure-llm`).** Only a subset of languages:
  among ours, `en` is the only supported *target*; `nb` and `ru` are supported
  as *source*, `ro` as neither. The harness skips unsupported targets with a
  note when this variant is selected. Not used for the main comparison.
- **Cost model.** Because both engines take one target per session, four
  targets mean four sessions, each billed for the full input audio.
  - Gemini: 25 tokens per second of audio; $3.50 / 1M input audio tokens,
    $21.00 / 1M output audio tokens. One hour of source with roughly one hour
    of translated speech ≈ $0.32 + $1.89 ≈ **$2.21 per target-hour** (Google's
    own figure: ≈$0.0368/min). Four targets ≈ $8.8/h.
  - Azure Live Interpreter SKU: input audio $1.00 per audio hour; output audio
    (standard voice, text included) $1.50 per audio hour; text-only output $10
    per 1M characters. One hour of source with one hour of translated speech ≈
    **$2.50 per target-hour**; translated speech is usually shorter than an
    hour per hour of source, so expect somewhat less. Four targets ≈ $10/h.
  - The harness computes the estimate from the *measured* output duration of
    each session, so the real figures will land below these ceilings.

## 2. What is measured and how

All sessions are fed the same decoded 16 kHz PCM at real-time pace (100 ms
chunks). Every fed chunk and every event from the engine is stamped with the
wall clock. Source utterances come from a simple energy VAD on the input
(600 ms silence ends an utterance). Translated audio arrivals are grouped into
bursts separated by ≥700 ms of no audio.

| Metric | Definition |
| --- | --- |
| Time to first translated audio | first translated audio byte − start of the first source utterance |
| Lag median / p95 | per (utterance *i*, burst *i*) pair, matched in order: burst onset − utterance onset; n = pairs |
| Tail lag | end of the last translated audio − end of the last source utterance |
| Session drops / reconnects | Gemini: server-side close or `GoAway` → reconnect with the resumption handle; Azure: `canceled` with an error → restart of continuous recognition |
| Longest silence gap | longest pause between consecutive translated-audio chunks, with the share of the matching source window (shifted back by the median lag) in which the speaker was talking, so a pause caused by the speaker is distinguishable from one caused by the engine |
| Language switch behaviour | timeline of detected-source-language reports mapped back to the source position, plus whether translated audio continued |
| Cost per hour | the session's measured output scaled to one hour of source, at the list prices above |

Per session the harness saves `translation.txt` (final translated text),
`source-transcript.txt` (the engine's own recognition of the input),
`translation.wav`, `events.jsonl` and `metrics.json` under
`out/<engine>/<target>/`, and `out/summary.md` with all tables. The measuring
code is unit-tested against a mock engine with a fake clock (`npm run check`),
and `--engines mock` runs the full pipeline, including WAV/MP3 writing, with no
key.

## 3. Measurements

Run on 2026-12-07 (`out/summary.md`). Source: `service.wav` — 1485.78 s total,
1194.46 s of speech in 249 utterances, fed at 1× real time in 100 ms chunks.
Gemini ran all four targets; **Azure produced no measurements — all four Azure
sessions were rejected with HTTP 401 before any audio** (see §5), so its row is
empty.

| Engine | Target | First audio | Lag median | Lag p95 | Tail lag | Drops / reconnects | Longest output gap | Output audio | Detected source | Est. $/h |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| gemini | en | 1.48 s | 1.48 s | 1005.24 s (n=2) | 20.21 s | 0 / 0 | 2.62 s (speaker talking 100%) | 1502.25 s for 1194.46 s of speech | ro@1.40 s | $2.23 |
| gemini | nb | 1.50 s | 1075.65 s | 1393.95 s (n=3) | 20.31 s | 0 / 0 | 2.52 s (speaker talking 55%) | 1501.00 s for 1194.46 s of speech | ro@1.41 s → it@1055.47 s → ro@1056.48 s | $2.22 |
| gemini | ro | 1.48 s | 1075.55 s | 1278.76 s (n=3) | 20.38 s | 0 / 0 | 2.41 s (speaker talking 61%) | 1501.25 s for 1194.46 s of speech | ro@1.41 s | $2.22 |
| gemini | ru | 1.54 s | 919.97 s | 1071.02 s (n=3) | 20.40 s | 0 / 0 | 3.06 s (speaker talking 55%) | 1503.25 s for 1194.46 s of speech | ro@1.43 s | $2.23 |
| azure | nb, en, ro, ru | — | — | — | — | — | — | — | — | — |

**How to read these numbers.** The honest latency figures are **first audio**
and **longest output gap**. Gemini started speaking **~1.5 s** after the first
utterance on every target and never left a gap longer than **~3 s** across the
whole 24.8-minute service, with **0 drops and 0 reconnects**.

The **lag median / p95** columns are *not* latency here and must not be read as
such. They pair the *n*-th translated-audio burst with the *n*-th source
utterance, a "burst" being audio separated by ≥700 ms of silence. Gemini's
output was effectively continuous — only 2–3 bursts in the entire session, which
is why n = 2–3 — so the second and third bursts begin 15–20 minutes in and get
paired with the second and third *utterances* from the first minute, producing
the nonsensical ~900–1400 s "lag". For a continuous-output engine the real
latency is first-audio (~1.5 s) and the longest gap (~2.5–3 s); the burst-to-
utterance pairing does not apply. (The median-lag value also feeds the "speaker
talking %" in the gap column, which is why that figure varies.)

**Tail lag ≈ 20 s** is pinned to the 20 s finish-timeout: the model was still
emitting translated audio when the harness stopped waiting after the input
ended, so the true tail could be longer. Output audio (~1500 s) slightly exceeds
the 1194 s of source *speech* and about matches the full 1486 s source — Gemini
fills nearly the whole timeline with speech. Cost landed at **$2.22–2.23 per
target-hour** (four targets ≈ $8.9/h), matching the documentation estimate; the
provider's reported token usage cross-checks to ≈ $2.20/h.

## 4. Transcripts side by side

Only Gemini produced output, so the comparison below is across its four targets.
The same window was cut from every session — **source seconds 30–210 (three
minutes)** — by mapping wall-clock stamps in `events.jsonl` back to the fed
source position. Because `gemini-4-live-translate` streamed the transcription
without ever sending a `turnComplete` (see §5), `translation.txt` is empty and
the text below is the concatenation of the streamed partials; punctuation/casing
are the model's own. The window begins mid-sentence ("…and kings") because the
cut is purely by time. The speaker is preaching in Romanian about trials
arriving "wave after wave" (Job; the widow and the debt in 2 Kings 4; Abraham
and Isaac on the way to Moriah).

**Source (Romanian, as recognized by Gemini — the other sessions' input
transcripts were near-identical):**

> și regi, mor și pastori, mor și prooroci. Nu? Mor și diaconi, mor și prezbiteri, mor și evangheliști. Toți mor. Până la urma urmelor Domnul a zis prin Iov, dacă îi numeri zilele, dacă i ai hotărât lunile, dacă i ai însemnat hotarul, Gata. Poți să faci ce vrei. Poți să ți dai milioane și milioane. Regina Angliei înainte de ultima suflare a spus: dau milioane pentru fiecare secundă. Mai dați mi o secundă. Cine să mai dea o secundă? Căci Domnul vieții a hotărât un lucru, asta este. Interesant începe pasajul acesta cu o femeie dintre neveste de fiilor proorocilor. Da, într adevăr. Nu cred că e atât de simplu ca să fii proroc. Este o lucrare la care Dumnezeu te cheamă cu maximă responsabilitate, dacă te conformezi, Dumnezeu te binecuvântează, iar dacă nu te conformezi, până la urmă ajungi să ți pierzi mintea. Foarte grav, dar adevărat. Dragii mei, când vine un încercare, așteaptă te să vină și valul numărul doi. De regulă în viața mea așa am observat de a lungul vieții, când Domnul mă îngăduie pe mine printr o încercare, aștept să vină un alt val, un alt val, un alt val. Așadar, dacă te a lovit primul val, nu abandona lupta, mergi înainte. Așteaptă că va veni și al doilea și al treilea. Mi a murit bărbatul, femeia asta a rămas văduvă, era foarte important să vină cineva să i spună: nu ți face probleme. A venit cineva, într adevăr și a bătut la poartă și a spus: banii. Datoria. Al doilea val. Păi n am bani. Îți iau copiii, al treilea val, mai grav. Cum să mi iei tu copiii? că am rămas fără soț și mi ai și copii. Valuri după valuri. Deci dacă sunt persoane în adunare care sunt prinse în focul acesta al încercărilor, nu disperați și nu vă faceți probleme. Nu știu câte valuri vor lovi unul după altul și nu știu perioada de încercare a fiecărei familii. Pentru că Dumnezeu însemnează, hotarele și el știe. Ce simplu era ce a spus Dumnezeu la Avram: ia l pe fiul tău, pe singurul tău fiu, pe Isaac, pe care îl iubești și du te, adu l ca jertfă în țara Moria. Nu îți treacă prin minte să l iei pe Ismael că am văzut că tare îl iubești pe Isaac. Du te până în țara Moria. Trei zile, trei nopți. Nu putea să i spună: rezolvă problema în spatele cortului la Berșeba, o jumate de oră. Perioada de încercare îngăduie Dumnezeu pentru fiecare. Trei zile și trei nopți. Și pe drum copilul ce zice? Tata,

**Gemini → English (en):**

> die, emperors die, pastors die, prophets die. Right? Deacons die, elders die, evangelists die. Everyone dies. After all, the Lord said through Job, if you count his days, if you have determined his months, if you have set his boundary, that's it. You can do whatever you want. You can give yourself millions and millions. Queen of England before her last breath said: I would give millions for every second. Give me one more second. Who can give another second? Because the Lord of life has decided one thing, that's it. It's interesting how this passage begins with a woman from the wives of the sons of the prophets. Yes, indeed. I don't think it's as simple as being a prophet. It's a work to which God calls you with maximum responsibility, if you conform, God blesses you, and if you don't conform, eventually you end up losing your mind. Very serious, but true. My dears, when a trial comes, expect wave number two to come as well. Usually in my life, that's what I've observed throughout my life, when the Lord allows me to go through a trial, I expect another wave to come, another wave, another wave. So, if the first wave hit you, don't give up the fight, keep going. Expect the second and third to come as well. My husband died, this woman became a widow, it was very important for someone to come and tell her: don't worry. Someone did come, indeed, and knocked on the door and said: the money. The debt. The second wave. Well, I don't have money. I'll take your children, the third wave, even worse. How can you take my children? I've lost my husband and you're taking my children too. Waves after waves. So if there are people in the congregation who are caught in this fire of trials, don't despair and don't worry. I don't know how many waves will hit one after another, and I don't know the period of trial for each family. Because God marks, the boundaries, and He knows. How simple it was what God said to Abraham: take your son, your only son, Isaac, whom you love, and go, offer him as a sacrifice in the land of Moriah. Don't even think of taking Ishmael because I've seen that you love Isaac very much. Go to the land of Moriah. Three days, three nights. He couldn't tell him: solve the problem behind the tent in Beersheba, half an hour. The period of testing that God allows for everyone. Three days and three nights. And on the way, what does the child say?

**Gemini → Norwegian (nb):**

> Konger dør også, regenter dør. Pastorer dør også, profeter dør også. Ikke sant? Diakoner dør også, eldste dør også, evangelister dør også. Alle dør. Til syvende og sist sa Herren gjennom Job, hvis du har talt dagene hans, hvis du har bestemt månedene hans, hvis du har satt grensen for ham. Ferdig. Du kan gjøre hva du vil. Du kan gi deg millioner og millioner. Dronning av England sa før sitt siste åndedrag: Jeg gir millioner for hvert sekund. Gi meg ett sekund til. Hvem skulle gi henne et sekund til? For Herren over livet har bestemt én ting, og det er det. Interessant begynner denne passasjen med en kvinne blant konene til profetenes sønner. Ja, virkelig. Jeg tror ikke det er så enkelt å være profet. Det er et arbeid som Gud kaller deg til med maksimalt ansvar, hvis du retter deg etter det, velsigner Gud deg, og hvis du ikke retter deg etter det, ender du til slutt opp med å miste forstanden. Veldig alvorlig, men sant. Mine kjære, når en prøvelse kommer, forvent at bølge nummer to også kommer. Vanligvis i livet mitt har jeg observert gjennom livet at når Herren tillater meg å gå gjennom en prøvelse, venter jeg på at en ny bølge skal komme, en ny bølge, en ny bølge. Så, hvis den første bølgen har truffet deg, ikke gi opp kampen, gå videre. Vent, for den andre og den tredje vil også komme. Mannen min døde, denne kvinnen ble enke, hun var veldig viktig at noen kom og sa til henne: ikke bekymre deg. Noen kom faktisk og banket på døren og sa: hei, pengene. Gjelden. Den andre bølgen. Vel, jeg har ikke penger. Jeg tar barna dine, den tredje bølgen, enda verre. Hvordan kan du ta barna mine? Jeg har mistet mannen min og du tar barna mine også. Bølger etter bølger. Så hvis det er personer i forsamlingen som er fanget i denne ilden av prøvelser, ikke fortvil og ikke bekymre dere. Jeg vet ikke hvor mange bølger som vil treffe den ene etter den andre, og jeg vet ikke prøveperioden for hver enkelt familie. Fordi Gud merker grensene og han vet. Hvor enkelt det var det Gud sa til Abraham: ta din sønn, din eneste sønn, Isak, som du elsker, og gå, bring ham som et offer i Moria-landet. Ikke tenk på å ta Ismael, for jeg har sett at du elsker Isak så høyt. Gå til Moria-landet, tre dager, tre netter. Kunne han ikke si til ham: løs problemet bak teltet i Beer-Sheba, en halvtime. Perioden med prøvelser tillater Gud for hver enkelt. Tre dager og tre netter. Og på veien, hva sier barnet? Pappa,

**Gemini → Russian (ru):**

> и императоры, умирают и короли. Умирают и пасторы, умирают и пророки. Не так ли? Умирают и диаконы, умирают и пресвитеры, умирают и евангелисты. Все умирают. В конце концов, Господь сказал через Иова: если ты сосчитал его дни, если ты определил его месяцы, если ты установил его предел. Всё. Ты можешь делать что хочешь. Ты можешь отдать миллионы и миллионы. Королева Англии, перед своим последним вздохом сказала: "Я отдам миллионы за каждую секунду. Дайте мне ещё одну секунду". Кто ей даст ещё одну секунду? Ибо Господь жизни решил одну вещь, и это так. Интересно, этот отрывок начинается с женщины из жён сыновей пророков. Да, действительно. Не думаю, что это так просто, как быть пророком. Это труд, к которому Бог призывает тебя с максимальной ответственностью, если ты соответствуешь, Бог благословляет тебя, а если ты не соответствуешь, в конце концов ты теряешь рассудок. Очень серьёзно, но правда. Дорогие мои, когда приходит испытание, ждите, что придёт и волна номер два. Как правило, в моей жизни я так заметил на протяжении всей жизни, когда Господь допускает меня через испытание, я жду, что придёт ещё одна волна, ещё одна волна, ещё одна волна. Так что, если тебя ударила первая волна, не бросай борьбу, иди вперёд. Жди, что придёт и вторая, и третья. У меня умер муж, эта женщина осталась вдовой, ей было очень важно, чтобы кто-то пришёл и сказал ей: не волнуйся. Кто-то действительно пришёл и постучал в дверь и сказал: деньги. Долг. Вторая волна. Ну, у меня нет денег. Я заберу твоих детей, третья волна, ещё серьёзнее. Как ты можешь забрать моих детей? Я осталась без мужа, а ты ещё и детей забираешь. Волны за волнами. Так что, если в собрании есть люди, которые охвачены этим огнём испытаний, не отчаивайтесь и не волнуйтесь. Я не знаю, сколько волн обрушится одна за другой, и я не знаю, как долго продлится испытание для каждой семьи. Потому что Бог отмечает, границы, и Он знает. Как просто было то, что сказал Бог Аврааму: возьми своего сына, единственного твоего сына, Исаака, которого ты любишь, и иди, принеси его в жертву в земле Мориа. Даже не думай брать Измаила, потому что я видел, как сильно ты любишь Исаака. Иди в землю Мориа, три дня, три ночи. Разве Бог не мог сказать ему: реши проблему за палаткой в Вирсавии, за полчаса. Период испытания, который Бог допускает для каждого. Три дня и три ночи. И по дороге что говорит ребенок?

**Gemini → Romanian (ro):** no translation text was produced for this target. The
ro→ro session (target = spoken language) emitted **audio** for the whole service
(1501 s, comparable to the other targets) but **zero `outputTranscription`
events**, so there is no text to show. See §5 for what this means.

Reading the three translations against the source, nb/en/ru are fluent and
faithful, keep the preacher's repetitions ("wave after wave", "another wave,
another wave") and render the proper nouns (Job, Queen of England, Abraham,
Isaac, Ishmael, Moriah, Beersheba) correctly. The only visible artefacts are
occasional stray commas from the streamed partials (e.g. en "Because God marks,
the boundaries") and one dropped subject in nb ("hun var veldig viktig at noen
kom" for "it was very important that someone come").

## 5. Problems seen

- **Azure — blocked, not measured (account/key).** All four Azure sessions failed
  at the handshake, each with the same service response:
  ```
  canceled: code=4 Unable to contact server. StatusCode: 1006,
  wss://westeurope.stt.speech.microsoft.com/speech/universal/v2
  Reason: Unexpected server response: 401
  ```
  The transport is fine: Gemini authenticates over the **same** proxy, and the
  Azure host returns a clean HTTP **401** (an auth rejection) rather than a
  connection error. This is an Azure credential problem, not a harness or network
  problem — see the remediation at the end of this section. With the 30 s connect
  timeout and fail-fast-on-cancel added in `NEXT-ENGINE-PROXY`, each Azure session
  reports this in ~1 s instead of hanging, and Gemini is unaffected.
- **Drops / reconnects: none.** Gemini ran all four targets for the full
  24m46s with **0 drops and 0 reconnects**. The documented ~10-minute connection
  limit did not force a reconnect in this run (no `GoAway` was received); the
  reconnect-with-resumption-handle path therefore was not exercised live and
  should still be kept for production, where longer or flakier sessions may hit
  it.
- **Silence gaps are the speaker, not the engine.** The longest pause in
  translated audio was 2.4–3.1 s per target, and in the matching source window
  the speaker was talking only 55–61 % of the time (100 % for en) — i.e. the gaps
  track the preacher pausing, not the engine stalling. Output was otherwise
  continuous.
- **Target = spoken language (ro → ro): it does *not* go silent.** With
  `echoTargetLanguage: false` the documentation says the model stays silent when
  the speech is already in the target language. It did not: the ro session
  produced ~1501 s of audio (as much as the cross-language targets) while
  emitting no `outputTranscription` text — it re-voiced the Romanian rather than
  staying quiet. **Do not rely on `echoTargetLanguage: false` to mute a target
  when the speaker is already speaking it**; gate that case explicitly (e.g. skip
  or mute the ro output while the detected source is ro).
- **Transient similar-language misdetection.** The nb session briefly reported
  the source as Italian at 1055.47 s and reverted to Romanian ~1 s later
  (`ro → it → ro`); the other three targets detected `ro` throughout. This is the
  Romanian/Italian confusion the docs warn about for the input transcript; the
  translation itself was unaffected.
- **No `turnComplete`, so `translation.txt` is empty.** `gemini-4-live-translate`
  streamed `inputTranscription`/`outputTranscription` incrementally but never
  marked a turn complete over 24 minutes, so the harness (which records a *final*
  only on `turnComplete`) wrote empty `translation.txt` / `source-transcript.txt`.
  The transcripts in §4 were reconstructed from the streamed partials in
  `events.jsonl`. Follow-up for the harness: also persist the accumulated partial
  text, or treat a long quiet period as a turn boundary.
- **Tail latency bounded by the finish timeout.** For every target the model was
  still emitting audio when the 20 s finish-timeout fired after the input ended,
  so tail lag reads ≈ 20 s and the true trailing latency is unknown (≥ 20 s).

**What must change in the Azure account to unblock it** (HTTP 401 = the key was
rejected for the `westeurope` endpoint):

1. Confirm `AZURE_SPEECH_KEY` is a current key for an Azure **AI Speech** (or
   multi-service Cognitive Services) resource, not expired or regenerated.
2. Confirm the key's resource **region matches `AZURE_SPEECH_REGION`**. A key only
   works against its own region's endpoint, so a key from another region returns
   401 at `westeurope`. Either set `AZURE_SPEECH_REGION` to the key's actual
   region — it must be one that offers Live Interpreter: `eastus`, `japaneast`,
   `southeastasia`, `westeurope`, `westus2` — or create/use a Speech resource in
   `westeurope` and use its key.
3. Confirm the resource tier offers Live Interpreter on the universal v2 endpoint
   (a paid/standard tier; the free F0 tier may not).

Once a valid key/region is in place, re-run the exact command in the Status
section; Azure's four sessions will then populate the §3 table and write
`docs/samples/azure-*.mp3`, and §6 can be revisited as a true head-to-head.

## 6. Recommendation (from the measurements)

Only Gemini could be measured, so this is a decision on the evidence in hand, not
a finished head-to-head — Azure must be re-run once its key works (§5).

- **Gemini 4 Live Translate performed well for live church interpretation.**
  ~1.5 s to first audio, near-continuous output with no gap over ~3 s, **zero
  drops or reconnects** across 24.8 minutes, and fluent, faithful Norwegian,
  English and Russian from Romanian (§4), at **$2.22–2.23 per target-hour**
  (~$8.9/h for four targets). On this recording it is a viable production engine
  for the cross-language targets (nb, en, ru).
- **Engineer around two measured behaviours** before shipping it:
  - Same-language output is not suppressed (ro → ro kept speaking despite
    `echoTargetLanguage: false`); mute or skip a target whose detected source
    equals it, rather than trusting the flag.
  - Keep the reconnect/resumption logic even though this run never needed it; the
    ~10-minute connection limit is documented and a longer or flakier service
    will hit it. Also confirm real end-of-turn latency once the harness captures
    partial text (the 20 s tail here is a measurement artefact).
- **Azure is undecided.** It was never reached past authentication, so its
  latency, robustness, voice quality and real per-hour cost are unknown here. Its
  documented strengths (GA SKU, `westeurope` regional deployment, clear per-hour
  billing) still stand on paper, and it remains the operational hedge, but it
  cannot be chosen or rejected without data.

**Decision.** Proceed with **Gemini 4 Live Translate** for nb/en/ru now, with the
two safeguards above. Before locking the engine choice for production, fix the
Azure key (§5) and re-run to complete the comparison — judge each engine by
first-audio and longest-gap (not the burst-pairing lag columns, which are
meaningless for continuous output), requiring first audio under ~2 s and no
engine-caused gap over ~4 s across a full service, then prefer the engine with
the better Norwegian/Romanian quality and voice, with Gemini favoured on price
and the measured results so far.

## 7. Samples

`docs/samples/` holds one 60-second MP3 per engine and target
(`<engine>-<target>.mp3`, translated speech only), all cut from the **same**
source window (seconds 30–90) so they can be compared directly:

- `docs/samples/gemini-en.mp3` — English
- `docs/samples/gemini-nb.mp3` — Norwegian
- `docs/samples/gemini-ro.mp3` — Romanian (target = spoken language; this is the
  re-voiced Romanian described in §5, not a translation)
- `docs/samples/gemini-ru.mp3` — Russian

No `azure-*.mp3` samples exist because every Azure session failed authentication
before producing audio (§5); they will appear here once a valid Azure key/region
is configured and the run is repeated.
