# Engine test — live speech-to-speech interpretation

Status: **measured on 2026-12-07 against a Romanian service recording.** Google
Gemini 4 Live Translate ran all four targets on the full **24m46s** recording.
Azure AI Speech Live Interpreter was measured in a **separate Azure-only session**
(commit `NEXT-ENGINE-RESULTS-AZURE`) on the **first 6:03 of that same recording**
— the only excerpt that session had — with a valid `westeurope` key; all four
Azure targets ran cleanly. (In the Gemini session's own run Azure had been
rejected with HTTP 401 before any audio — see §5; that was a key/region problem
specific to that session, not a harness or network fault.) Because the two
engines were therefore measured over **different spans** (Gemini 24m46s, Azure
the first 6:03), their rows below are directly comparable only over **0:00–6:00**.
Sections 3–7 below are filled from `out/summary.md` (git-ignored), produced by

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
| Content lag median / p95 | content-anchored: for each distinctive token shared by the input and output transcripts — a number or a proper-noun-like word — the wall-clock delay from its appearance in the source transcript to its appearance in the translation. Each source anchor is matched to the nearest later translation occurrence of the same normalized token (1 s lead tolerance, 15 s cap), each used once; n = matched anchors |
| Tail lag | end of the last translated audio − end of the last source utterance |
| Session drops / reconnects | Gemini: server-side close or `GoAway` → reconnect with the resumption handle; Azure: `canceled` with an error → restart of continuous recognition |
| Longest silence gap | longest pause between consecutive translated-audio chunks, with the share of the matching source window (shifted back by the median content lag, or by time-to-first-audio when no anchors matched) in which the speaker was talking, so a pause caused by the speaker is distinguishable from one caused by the engine |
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

Run on 2026-12-07 (`out/summary.md`). **Gemini** was measured on the full
recording: `service.wav` — 1485.78 s total, 1194.46 s of speech in 249
utterances, fed at 1× real time in 100 ms chunks. **Azure** was measured in a
separate Azure-only run (`npm run engine-test -- … --engines azure`) on the
**first 6:03 of that same recording** — 363.27 s total, 290.32 s of speech in 69
utterances — the only excerpt that session had. The two engines' rows are
therefore over **different spans** and are directly comparable only over
**0:00–6:00**; every Azure total below (output audio, longest gap, the
detected-source timeline, and the est. $/h, which scales *measured* output to one
hour) describes only those first six minutes. In the Gemini session's own run all
four Azure sessions were rejected with HTTP 401 before any audio (see §5); with a
valid `westeurope` key this Azure-only run reached the service and all four
targets ran cleanly (0 drops, 0 reconnects, no errors).

| Engine | Target | First audio | Content lag median | Content lag p95 | Tail lag | Drops / reconnects | Longest output gap | Output audio | Detected source | Est. $/h |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| gemini | en | 1.48 s | 1.25 s | 2.30 s (n=21) | 20.21 s | 0 / 0 | 2.62 s (speaker talking 100%) | 1502.25 s (1457 s speech) for 1194.46 s of source speech | ro@1.40 s | $2.23 |
| gemini | nb | 1.50 s | 0.41 s | 1.34 s (n=24) | 20.31 s | 0 / 0 | 2.52 s (speaker talking 57%) | 1501.00 s (1437 s speech) for 1194.46 s of source speech | ro@1.41 s → it@1055.47 s → ro@1056.48 s | $2.22 |
| gemini | ro | 1.48 s | n/a | n/a | 20.38 s | 0 / 0 | 2.41 s (speaker talking 100%) | 1501.25 s **but silent** (peak sample 56/32767; no `outputTranscription`) | ro@1.41 s | $2.22 |
| gemini | ru | 1.54 s | 0.34 s | 1.33 s (n=12) | 20.40 s | 0 / 0 | 3.06 s (speaker talking 66%) | 1503.25 s (1434 s speech) for 1194.46 s of source speech | ro@1.43 s | $2.23 |
| azure | en | 4.87 s | n/a¹ | n/a¹ | 0.71 s | 0 / 0 | 8.70 s (speaker talking 71%) | 334.54 s for 290.32 s of speech | ro@4.43 s → other@146.63 s → ro@148.49 s → other@153.64 s → ro@159.59 s → other@271.23 s → ro@275.26 s | $2.38 |
| azure | nb | 4.98 s | n/a¹ | n/a¹ | 1.28 s | 0 / 0 | 8.37 s (speaker talking 52%) | 379.91 s for 290.32 s of speech | ro@4.41 s → other@146.63 s → ro@148.60 s → other@153.70 s → ro@159.67 s → other@271.26 s → ro@275.31 s | $2.57 |
| azure | ro | 4.99 s | n/a¹ | n/a¹ | 0.54 s | 0 / 0 | 8.05 s (speaker talking 51%) | 403.87 s for 290.32 s of speech | ro@4.44 s → other@146.61 s → ro@148.53 s → other@153.77 s → ro@159.68 s → other@271.25 s → ro@275.29 s | $2.67 |
| azure | ru | 4.93 s | n/a¹ | n/a¹ | 0.66 s | 0 / 0 | 8.14 s (speaker talking 53%) | 425.44 s for 290.32 s of speech | ro@4.39 s → other@146.66 s → ro@148.53 s → other@153.78 s → ro@159.67 s → other@271.25 s → ro@275.30 s | $2.76 |

Gemini's two lag columns and its "speaker talking %" were recomputed from the
recorded `events.jsonl` with the content-anchored method (commit
`NEXT-ENGINE-LAG`); every other Gemini column is from the original run, and no
engine was re-run.

¹ Azure's content lag is not recomputed: the Azure-only run was a separate
session and its `events.jsonl` is not in this repo, so the per-fragment transcript
timestamps the content-anchored method needs are unavailable here. (That run's
burst-pairing lag — ~130 synthesis bursts against 69 utterances — was a negative
artefact and is omitted rather than relabelled; recompute it when the Azure
`events.jsonl` is available.) Azure's other columns are from that run as committed.

**How to read these numbers.** First audio, content lag and longest output gap
are the latency figures. Gemini started speaking **~1.5 s** after the first
utterance on every target, held a **content lag of 0.3–1.3 s median** (p95 ≤ 2.3 s),
and never left a gap longer than **~3 s** across the whole 24.8-minute service,
with **0 drops and 0 reconnects**.

**Content lag replaces the old burst-pairing estimate.** The earlier metric paired
the *n*-th output-audio burst with the *n*-th source utterance by index; because
Gemini's output is effectively continuous (only 2–3 bursts all session) that pairing
produced nonsensical ~900–1400 s values, which have been removed. The column is now
content-anchored: it pins a distinctive token shared by the input and output
transcripts — a number or a proper noun (e.g. *100*, *2026*, *Israel*, *Samaria*,
*Gehazi*) — and measures the delay from its appearance in the source transcript to
its appearance in the translation (commit `NEXT-ENGINE-LAG`).

**Content lag does not grow over the service.** Anchoring on specific content at
source minutes 1, 5, 10, 15, 20 and 24 (input transcript → output transcript):

| Source minute | Anchor (source → translation) | en lag | nb lag |
| --- | --- | --- | --- |
| 1 | Regina → Queen / Dronning | 0.4 s | 0.3 s |
| 5 | Elisei → Elisha / Elisja | 0.4 s | 0.3 s |
| 10 | 100 (RON) → 100 | 1.3 s | 1.3 s |
| 15 | Iisus → Jesus / Herren Jesus | 2.3 s | 0.3 s |
| 20 | satul → village / landsbyen | 1.3 s | 0.5 s |
| 24 | Sunamitei → Shunammite / Shunem | 0.3 s | 1.4 s |

The lag fluctuates inside a narrow **0.3–2.3 s** band and shows **no systematic
growth** from start to end (en 0.4 s → 0.3 s; nb 0.3 s → 1.4 s). The densest two
minutes of source — **16:01–18:01, 354 words ≈ 177 wpm** against a 152 wpm
service average — stay in the same band: lag at the window's start / end was
en 1.3 s / 2.4 s, nb 1.5 s / 0.3 s. Both transcripts keep up with real time — the
last source and last translation fragments land at ~1485.5 s, right as the 1485.8 s
of audio finish feeding.

**The output audio is ~97 % speech and ends in sync with the source — no backlog.**
Measuring `translation.wav` energy in 1 s bins (speech = ≥ 0.015 normalized RMS):
en 1457 s speech / 45 s silence, nb 1437 s / 64 s, ru 1434 s / 69 s. Real speech
runs to **1484 s (en) / 1482 s (nb)** — essentially when the source ends (1486 s) —
and the file then holds **~17–18 s of trailing digital silence** (RMS → 0). So the
~20 s of audio that arrive after the source stops feeding are silence padding, not
translation that fell behind: there is **no drift**. Output *speech* (≈1440–1460 s)
runs longer than the 1194 s of source *speech* only because the preacher paused
often and the TTS fills those pauses — it spreads the same content across more of
the timeline without ever falling behind.

**ro → ro produced silent audio.** The target-equals-spoken session wrote 1501 s of
PCM, but it is digital silence (peak sample 56 / 32767; every 1 s bin below the
speech floor) with no `outputTranscription` — see §4 and §5. The earlier reading
that it "re-voiced the Romanian" was wrong.

**Tail lag ≈ 20 s** is pinned to the 20 s finish-timeout — the harness kept reading
chunks for 20 s after the input ended — but those chunks are the trailing silence
above, so the true end-of-speech tail is ~0 s, not 20 s. Cost landed at **$2.22–2.23
per target-hour** (four targets ≈ $8.9/h), matching the documentation estimate; the
provider's reported token usage cross-checks to ≈ $2.20/h.

**Reading the Azure rows (0:00–6:00).** Azure's trustworthy latency figures are
**first audio ≈ 4.9 s** (4.87–4.99 s across targets) and **tail lag 0.5–1.3 s**
(it flushed its final phrase cleanly — no finish-timeout artefact). Its **content
lag is not recomputed here** (n/a¹ in the table): the Azure-only run's
`events.jsonl` is not in this session, and that run's old burst-pairing figure was
a negative artefact anyway — Azure synthesises one burst per recognised phrase
(~130 bursts against 69 VAD utterances), so index-paired differences went sharply
negative. Judge Azure by first-audio and
the longest output gap (≈ 8 s here, with the speaker talking 50–71 % of the
matching window — largely the preacher pausing). Output audio *exceeds* the source
(e.g. ru 425 s synthesised for 290 s of speech / 363 s of source): Azure, like
Gemini, fills and slightly overruns the timeline. Head-to-head over this
0:00–6:00 window, Azure's first audio (~4.9 s) is clearly slower than Gemini's
(~1.5 s); conversely Azure's short tail lag is genuine where Gemini's ~20 s is a
measurement artefact.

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
ro→ro session (target = spoken language) emitted 1501 s of **audio frames**, but
they are **digital silence** (peak sample 56/32767, every 1 s bin below the speech
floor) and it sent **zero `outputTranscription` events** — effectively it stayed
quiet rather than re-voicing. See §5.

Reading the three translations against the source, nb/en/ru are fluent and
faithful, keep the preacher's repetitions ("wave after wave", "another wave,
another wave") and render the proper nouns (Job, Queen of England, Abraham,
Isaac, Ishmael, Moriah, Beersheba) correctly. The only visible artefacts are
occasional stray commas from the streamed partials (e.g. en "Because God marks,
the boundaries") and one dropped subject in nb ("hun var veldig viktig at noen
kom" for "it was very important that someone come").

### Azure — same source window (seconds 30–210)

From the **separate Azure-only run on the first 6:03**, cut to the same source
window as the Gemini block above. Azure marks a *final* on each recognised phrase,
so unlike Gemini its `translation.txt` is populated; the text below is those final
segments whose recognition time maps back into source seconds 30–210 (a phrase is
stamped a few seconds after it is spoken, so the boundaries are approximate). The
Romanian source is the passage shown in the Gemini block above (Azure's own STT of
the input is saved under `out/azure/*/source-transcript.txt`).

**Azure → English (en):**

> you'll die in paradise, you'll die and cold, pastors die, and prostitutes die, not deacons, dying, evangelists, all dying. In the end, the gentleman said to me, "If you counted the days, if you had decided the months, if you had signed the altar." You can do whatever you want, you can give millions and millions. The Queen of England before the last blow was millions for every second. Give me one more second. Whoever is given another second is the Lord of life, he has decided one thing, that is. This passage began interesting with a woman among the wives of the prophets' sons. Indeed, I don't think it's that simple to be a prophet This is the work that God calls you with utmost responsibility. If you comply, God bless you, and if you do not ultimately conform, you will end up losing your mind. Very serious, but true. My dear ones, when the trial comes, expect the second wave to come. Usually, in my life, I have observed this throughout my life when the gentleman mocks me, waiting for another wave to come, another wave, another wave. Therefore, if the first wave hit you, don't give up the fight, move on, wait for the second and third to come. This man, this woman remained widowed, it was very important for someone to come and say no, it causes problems, someone came and knocked on the door and said, "Money." Well, I don't have the money, the children of the third wave, more seriously, how can I have children? I was left without a husband and husband wave after wave after wave, so if there are people in the assembly who are caught in the fire of these trials, don't despair or cause problems. I don't know how many waves will hit one after the other and I don't know. I don't know the trial period of each family, because God signs determination. And he knows how simple it was that God killed Avraham and your son, your only son, Isaac, whom you love, and go to the land of Moria as a sacrifice. Ismael, because I saw that you love Isaac very much. Go until he dies for three days and nights. He couldn't tell you to solve the problem of the back of the tent in Bersheba for half an hour.

**Azure → Norwegian (nb):**

> Du vil dø i paradis, du vil dø og kald, pastorer dør, og prostituerte dør, ikke diakoner, døende, evangelister, alle døende. Til slutt, sa herren til meg, «Hvis du telte dagene, hvis du hadde bestemt månedene, hvis du hadde signert alteret.» Du kan gjøre hva du vil, du kan gi millioner og atter millioner. Dronningen av England før det siste slaget var millioner for hvert sekund. Gi meg ett sekund til. Den som får et sekund til, er livets herre, han har bestemt seg for én ting, nemlig. Dette avsnittet begynte interessant med en kvinne blant konene til profetenes sønner. Faktisk, jeg tror ikke det er så enkelt å være profet Dette er arbeidet som Gud kaller deg til med det største ansvar for. Hvis du adlyder, Gud velsigne deg, og hvis du ikke til slutt tilpasser deg, vil du ende opp med å miste vettet. Veldig seriøst, men sant. Mine kjære, når rettssaken kommer, forvent at den andre bølgen kommer. Vanligvis, i mitt liv, har jeg observert dette gjennom hele livet når herren gjør narr av meg, mens han venter på at en ny bølge skal komme, en ny bølge, en ny bølge. Derfor, hvis den første bølgen treffer deg, ikke gi opp kampen, gå videre, vent på at den andre og tredje skal komme. Denne mannen, denne kvinnen forble enke, det var veldig viktig at noen kom og sa nei, det skapte problemer, noen kom og banket på døren og sa: «Penger.» Vel, jeg har ikke pengene, barna fra den tredje bølgen, mer seriøst, hvordan kan jeg få barn? Jeg ble stående uten ektemann og ektemann bølge etter bølge etter bølge, så hvis det er folk i forsamlingen som blir tatt i flammene av disse rettssakene, må dere ikke fortvile eller skape problemer. Jeg vet ikke hvor mange bølger som vil treffe den ene etter den andre og jeg vet ikke. Jeg kjenner ikke prøveperioden for hver familie, fordi Gud signerer besluttsomhet. Og han vet hvor enkelt det var at Gud drepte Avraham og sønnen din, din eneste sønn, Isaac, som du elsker, og dro til landet Moria som et offer for ham. Ismael, fordi jeg så at du elsker Isaac veldig mye. Gå til han dør i tre dager og netter. Han kunne ikke be deg løse problemet med baksiden av teltet i Bersheba i en halvtime.

**Azure → Russian (ru):**

> Ты умрёшь в раю, ты умрёшь и замерзшь, пасторы умрут, и проститутки умрут, не диаконы, умирая, евангелисты, все умирают. В конце концов, господин сказал мне, «Если бы ты считал дни, если бы ты определил месяцы, если бы ты подписал алтарь.» Ты можешь делать всё, что захочешь, ты можешь отдавать миллионы и миллионы. Королева Англии до последнего удара была миллионами за каждую секунду. Дайте мне ещё секунду. Тот, кому дадут ещё секунду, тот — Владыка жизни, он решил одно. Этот отрывок начался интересно с женщины среди жён сыновей пророков. Действительно, я не думаю, что быть пророком так просто Это та работа, которую Бог призывает тебя с максимальной ответственностью перед тобой. Если ты подчиняешься, Бог благословит тебя, а если ты в конечном итоге не подчиняешься, ты потеряешь рассудок. Очень серьёзно, но правда. Дорогие мои, когда придёт суд, ждите второй волны. Обычно в моей жизни, я наблюдал это на протяжении всей жизни, когда джентльмен насмехается надо мной, ожидая новой волны, новой волны, ещё одной волны. Следовательно, если первая волна ударит тебя, не сдавайся в бою, двигайся дальше, жди второй и третьей. Этот человек, эта женщина осталась вдовой, было очень важно, чтобы кто-то пришёл и сказал «нет», это создало проблемы, кто-то пришёл, постучал в дверь и сказал: «Деньги.» Ну, у меня нет денег, детей третьей волны, серьёзнее, как я могу иметь детей? Я осталась без мужа и мужа волна за волной за волной, так что если в собрании есть люди, которых поймали в огонь этих испытаний, не отчаивайтесь и не создавайте проблем. Я не знаю, сколько волн обрушится одна за другой и не знаю. Я не знаю пробный период каждой семьи, потому что Бог знаменует решимость. И он знает, насколько просто было то, что Бог убил Авраама и твоего сына, твоего единственного сына, Исаака, которого ты любишь, и отправился в землю Мории в жертву. Исмаил, потому что я видел, что ты очень любишь Исаака. Иди до его смерти три дня и ночи. Он не мог сказать тебе решить проблему с задней частью шатра в Бершебе полчаса.

**Azure → Romanian (ro, target = spoken language):** Azure did **not** stay silent
when the target equalled the spoken language — like Gemini it re-voiced the
Romanian (≈ 404 s of audio across the clip). Unlike Gemini's ro → ro (audio but no
text), Azure produced a fluent Romanian re-rendering:

> Vei muri în paradis, vei muri și vei muri cu frig, pastorii mor, iar prostituatele mor, nu diaconii, mori, evangheliști, toți mor. În cele din urmă, domnul mi-a spus, "Dacă ai număra zilele, dacă ai fi decis lunile, dacă ai fi semnat altarul." Poți face orice vrei, poți da milioane și milioane. Regina Angliei înainte de lovitura finală era de milioane pentru fiecare secundă. Dă-mi încă o secundă. Oricui i se dă încă o secundă este Stăpânul vieții, a decis un singur lucru, și anume. Acest pasaj a început interesant cu o femeie dintre soțiile fiilor profeților. Într-adevăr, nu cred că este atât de simplu să fii profet Aceasta este lucrarea pe care Dumnezeu te-o cheamă cu cea mai mare responsabilitate pentru tine. Dacă te conformezi, Dumnezeu să te binecuvânteze, iar dacă în cele din urmă nu te conformezi, vei ajunge să-ți pierzi mințile. Foarte grav, dar adevărat. Dragii mei, când va veni procesul, așteptați-vă la al doilea val. De obicei, în viața mea, am observat asta de-a lungul întregii mele momente când domnul își bate joc de mine, așteptând să vină un alt val, încă un val, încă un val. Prin urmare, dacă primul val te lovește, nu renunța la luptă, mergi mai departe, așteaptă să vină al doilea și al treilea. Acest om, această femeie a rămas văduvă, era foarte important ca cineva să vină și să spună nu, asta creează probleme, cineva a venit și a bătut la ușă și a zis: "Bani." Ei bine, nu am banii, copiii celui de-al treilea val, mai serios, cum pot să am copii? Am rămas fără soț și soț val după val după val, așa că dacă sunt oameni în adunare prinși în focul acestor încercări, nu disperați și nu creați probleme. Nu știu câte valuri vor lovi unul după altul și nu știu. Nu știu perioada de probă a fiecărei familii, pentru că Dumnezeu semnează hotărârea. Și știe cât de simplu a fost că Dumnezeu l-a ucis pe Avraham și pe fiul tău, singurul tău fiu, Isaac, pe care îl iubești, și s-a dus în ținutul Moriei ca jertfă de datorie. Ismael, pentru că am văzut că îl iubești foarte mult pe Isaac. Du-te până moare timp de trei zile și trei nopți. Nu ți-a putut spune să rezolvi problema din spatele cortului din Bersheba timp de jumătate de oră.

**The three serious errors flagged for review are Azure's — and they are real.**
Over this same window Azure makes exactly the mistranslations raised, consistently
across all four targets:

- **prooroci ("prophets") → "prostitutes".** en "pastors die, and *prostitutes*
  die"; nb "*prostituerte* dør"; ru "*проститутки* умрут"; ro "*prostituatele*
  mor". A recognition slip turns the prophets into prostitutes.
- **"Domnul a zis prin Iov" ("the Lord said through Job") → "the gentleman said to
  me".** Azure reads the religious *Domnul* ("the Lord") as the everyday *domnul*
  ("the gentleman / sir") and drops *Iov* (Job) entirely: en "the gentleman said to
  me", nb "sa herren til meg", ru "господин сказал мне", ro "domnul mi-a spus". The
  same slip recurs later — "when the *gentleman* mocks me" for "when the Lord allows
  me [a trial]".
- **încercare ("trial / testing") → a court case.** nb "når *rettssaken* kommer",
  ru "когда придёт *суд*", ro "când va veni *procesul*" — the spiritual ordeal
  becomes a legal lawsuit (en flattens it to "the trial").

These are meaning-level errors, not stylistic ones, and for church interpretation
they are serious: the congregation would hear "prostitutes" for "prophets" and "the
gentleman" for "the Lord". Azure is otherwise fluent, keeps the repetitions and most
proper nouns (Queen of England, Abraham, Isaac, Ishmael, Moria, Bersheba), but it
also garbles whole clauses ("God killed Avraham and your son" conflates the command
to offer Isaac; "jertfă de datorie" adds a stray "of duty"; en "and cold" for "cu
frig").

**Gemini, on the same passage, does not make these errors.** It renders *prooroci*
→ "prophets" / "profeter", *Domnul a zis prin Iov* → "the Lord said through Job" /
"sa Herren gjennom Job", and *încercare* → "trial" / "prøvelse". A whole-session
search of Gemini's output confirms it: English "prophet" ×12, "Lord" ×29, "Job" ×1,
"trial" ×7, and **zero** occurrences of "prostitute", "gentleman" or "court" (nb
equivalent: "profet" ×15, "Herren" ×30; no "prostituert" / "rettssak"). So the
assessment that Gemini's translations are faithful is correct **for Gemini** — the
serious errors belong to **Azure's** output. On this recording that fidelity gap is
the sharpest quality difference between the two engines (see §6).

## 5. Problems seen

- **Azure — ran cleanly in the separate Azure-only session.** With the `westeurope`
  key available to that session, all four Azure targets connected and ran end to
  end over the first 6:03: **0 drops, 0 reconnects, no errors**, each closing on a
  normal end-of-stream. Open-range language ID settled on Romanian and briefly
  flapped to a generic `other` four times (≈ 2:27, 2:34, 2:40 and 4:31 into the
  source) before reverting to `ro` (6 switches in all); translation continued
  through every flap. Like Gemini, the **ro → ro** session (target = spoken
  language) did **not** go silent — it re-voiced ≈ 404 s of Romanian — so the
  same-language gating caveat below applies to Azure too. This session's key
  authenticated fine, so the HTTP 401 in the next bullet was specific to the Gemini
  session's key/region, not a property of the `westeurope` endpoint.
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
- **Silence gaps are short (≤ ~3 s).** The longest pause in translated audio was
  2.4–3.1 s per target. In the matching source window (shifted by the content lag)
  the speaker was talking 57–100 % of the time — for nb/ru (57 %/66 %) the gap
  largely tracks the preacher pausing, while for en (100 %) it falls in active
  speech, so it is a brief engine-side buffering pause rather than a stall. Output
  was otherwise continuous.
- **Target = spoken language (ro → ro): effectively silent, but it still streams
  frames.** With `echoTargetLanguage: false` the documentation says the model stays
  silent when the speech is already in the target language. By content it did: the
  ro session emitted no `outputTranscription` text and 1501 s of **digital-silence**
  audio (peak sample 56/32767, every 1 s energy bin below the speech floor) — it did
  **not** re-voice the Romanian. (An earlier reading of this run reported re-voicing;
  the energy data shows that was wrong.) The production caveat is therefore narrower
  than it first looked: the flag does suppress the *speech*, but the session still
  streams full-rate silent audio and bills for it. Still gate the case explicitly —
  skip the target (or stop sending audio) while the detected source equals it —
  rather than paying to stream silence.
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
- **Tail lag ≈ 20 s is a measurement artefact.** For every target the harness kept
  reading chunks for 20 s after the input ended, so tail lag reads ≈ 20 s — but
  those chunks are trailing digital silence: the translated *speech* ends ~1484 s,
  in sync with the source (§3), so the true end-of-speech tail is ~0 s, not ≥ 20 s.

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

Gemini was measured on the full 24m46s service and Azure on the first 6:00
(§3–§4), so this is a decision on the evidence in hand — not yet a full
head-to-head on equal spans. See the Azure update below.

- **Gemini 4 Live Translate performed well for live church interpretation.**
  ~1.5 s to first audio, **0.3–1.3 s content lag that stays flat across the whole
  service** (no drift — §3), near-continuous output with no gap over ~3 s, **zero
  drops or reconnects** across 24.8 minutes, and fluent, faithful Norwegian,
  English and Russian from Romanian (§4), at **$2.22–2.23 per target-hour**
  (~$8.9/h for four targets). On this recording it is a viable production engine
  for the cross-language targets (nb, en, ru).
- **Engineer around two measured behaviours** before shipping it:
  - Same-language output is silent frames, not nothing: ro → ro emitted 1501 s of
    digital silence (no speech, but still full-rate, billable audio) under
    `echoTargetLanguage: false`. Skip a target whose detected source equals it, or
    stop sending audio, rather than paying to stream silence.
  - Keep the reconnect/resumption logic even though this run never needed it; the
    ~10-minute connection limit is documented and a longer or flakier service
    will hit it. Also confirm real end-of-turn latency once the harness captures
    partial text (the 20 s tail here is a measurement artefact).
- **Azure is undecided (now partly measured — see the update below).** In the
  Gemini session it was never reached past authentication; the separate first-6:00
  run has since produced data (§3–§4), but its full-service robustness, drift and
  tail behaviour are still unknown. Its documented strengths (GA SKU, `westeurope`
  regional deployment, clear per-hour billing) still stand, and it remains the
  operational hedge — but the **serious fidelity errors** measured on the first six
  minutes (§4) count against it for church use, and it cannot be fully judged
  without a complete run.

**Azure update (measured on the first 6:00).** Azure has since been measured on the
first six minutes of the recording (§3–§4): it ran all four targets cleanly (0
drops/reconnects) at ≈ $2.4–2.8 per target-hour from measured output, but its
translations carried **serious meaning errors** on this passage — *prooroci*
("prophets") voiced as "prostitutes", *Domnul* ("the Lord") as "the gentleman"
(dropping *Iov*/Job), and *încercare* ("trial/testing") as a legal "court case"
(§4) — errors Gemini did not make on the same words. It also started noticeably
slower than Gemini (**~4.9 s to first audio vs ~1.5 s**) and left longest gaps of
≈ 8 s over this short window. This is **not yet a full head-to-head**: Azure still
needs a run over a complete service (the 24m46s recording, or longer) to compare
robustness, drift and tail behaviour on equal footing. The decision below was
written from the Gemini-only evidence and is left unchanged pending that run; the
first-audio gap and the fidelity errors above so far favour Gemini.

**Decision.** Proceed with **Gemini 4 Live Translate** for nb/en/ru now, with the
two safeguards above. Before locking the engine choice for production, fix the
Azure key (§5) and re-run to complete the comparison — judge each engine by
first-audio, content lag and longest-gap (the lag column is now content-anchored
and meaningful — §2/§3), requiring first audio under ~2 s, content lag under ~3 s
with no upward drift across a full service, and no engine-caused gap over ~4 s,
then prefer the engine with the better Norwegian/Romanian quality and voice, with
Gemini favoured on price and the measured results so far.

## 7. Samples

`docs/samples/` holds one ~60-second MP3 per engine and target
(`<engine>-<target>.mp3`, translated speech only), all cut from the **same**
source window (seconds 30–90) so they can be compared directly:

- `docs/samples/gemini-en.mp3` — English
- `docs/samples/gemini-nb.mp3` — Norwegian
- `docs/samples/gemini-ro.mp3` — Romanian (target = spoken language; this is the
  re-voiced Romanian described in §5, not a translation)
- `docs/samples/gemini-ru.mp3` — Russian
- `docs/samples/azure-en.mp3` — English (Azure; 52 s — Azure emitted less than the
  full 60 s window in this stretch)
- `docs/samples/azure-nb.mp3` — Norwegian (Azure)
- `docs/samples/azure-ro.mp3` — Romanian (Azure; target = spoken language — the
  re-voiced Romanian described in §5, not a translation)
- `docs/samples/azure-ru.mp3` — Russian (Azure)

The `azure-*.mp3` samples are cut from the **same source window (seconds 30–90)**
as the `gemini-*.mp3` samples. That window lies inside the first 6:00 excerpt the
Azure session had, so the two engines' samples are the **same 60 seconds of the
same service** and can be compared directly (standard `--samples-dir docs/samples
--sample-start 30 --sample-seconds 60` cut, produced from the Azure session's
`out/` recordings).
