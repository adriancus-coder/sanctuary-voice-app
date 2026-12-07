# Engine test — live speech-to-speech interpretation

Status: **harness complete and unit-tested; live measurements not yet taken.**
The run that produces the measurements table, the side-by-side transcripts and
the listening samples needs (a) a Gemini API key and an Azure Speech key/region
in the environment and (b) a recording of a service. Neither was available in
the environment this branch was built in, so this document contains everything
that could be established from the providers' documentation and the test
design, and marks clearly what still has to be filled in by running

```bash
npm run engine-test -- --audio <service.wav> --targets nb,en,ro,ru --spoken ro,nb --samples-dir docs/samples
```

and pasting `out/summary.md` into the sections below.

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

**Not yet run** — no engine credentials and no recording were available where
this branch was built. The command exited cleanly with:

```
SKIP Google Gemini 4 Live Translate (gemini-4-live-translate): no credentials in the environment (set GEMINI_API_KEY or GOOGLE_API_KEY).
SKIP Azure AI Speech Live Interpreter: no credentials in the environment (set AZURE_SPEECH_KEY or SPEECH_KEY, plus AZURE_SPEECH_REGION or AZURE_SPEECH_ENDPOINT).
No engine has credentials; nothing to run. Exiting cleanly.
```

Pipeline check with the keyless mock engine on an 11.5 s synthetic file (three
tone bursts, configured 1.2 s delay):

| Engine | Target | First audio | Lag median | Lag p95 | Tail lag | Drops / reconnects | Longest output gap | Output audio | Detected source | Est. $/h |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| mock | en | 1.20 s | 1.20 s | 1.20 s (n=3) | 1.10 s | 0 / 0 | 1.60 s (speaker talking 6%) | 6.75 s for 7.50 s of speech | xx@1.20 s | $1.00 |

The real table, with the same columns, is produced in `out/summary.md` by the
command at the top of this document. Paste it here:

| Engine | Target | First audio | Lag median | Lag p95 | Tail lag | Drops / reconnects | Longest output gap | Output audio | Detected source | Est. $/h |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| gemini | nb | — | — | — | — | — | — | — | — | — |
| gemini | en | — | — | — | — | — | — | — | — | — |
| gemini | ro | — | — | — | — | — | — | — | — | — |
| gemini | ru | — | — | — | — | — | — | — | — | — |
| azure | nb | — | — | — | — | — | — | — | — | — |
| azure | en | — | — | — | — | — | — | — | — | — |
| azure | ro | — | — | — | — | — | — | — | — | — |
| azure | ru | — | — | — | — | — | — | — | — | — |

## 4. Transcripts side by side

To be filled from `out/<engine>/<target>/translation.txt` for the same three
minutes of speech (pick the window with `--sample-start`; the files carry
wall-clock stamps in `events.jsonl` so the same source window can be cut for
both engines).

## 5. Problems seen

- Only harness-level problems so far (no live run). Things the harness already
  guards against, from the documentation: Gemini connections end after about
  ten minutes with a `GoAway` message, so the client reconnects with the
  session-resumption handle and buffers audio meanwhile; Azure event-based
  synthesis refuses more than one target, so one recognizer per target is
  used; the Azure synthesis audio format is detected from the RIFF header and
  resampled to 16 kHz if needed.
- Open questions that only a live run answers: whether `sessionResumption`
  is honoured by `gemini-4-live-translate` (the Live Translate guide does not
  mention it); whether Gemini's `usageMetadata` is per turn or cumulative (the
  cost estimate therefore uses audio duration × 25 tokens/s, and prints the
  reported tokens only as a cross-check); what Azure does when the detected
  source equals the target.

## 6. Recommendation

Provisional, from the documentation only; to be confirmed by the measurements:

- Both engines cover all required pairs (nb/ro in, nb/en/ro/ru out), detect the
  source language automatically and can switch mid-session, so neither is
  ruled out on support.
- **Gemini 4 Live Translate** is the more attractive candidate on paper: a
  single purpose-built speech-to-speech model, "starting in under two
  seconds", keeps the speaker's voice without extra approval, explicit
  behaviour for same-language input (`echoTargetLanguage`), and about 10–15 %
  cheaper per target-hour at list price. Risks: connection lifetime (~10 min)
  and session limits require reconnect logic in production, and the model is
  days old (released 2 Dec 2026).
- **Azure Live Interpreter** is the safer operational choice: a GA, priced SKU
  with regional deployment (westeurope), clear per-hour billing and a mature
  SDK with standard neural voices; the voice is a fixed prebuilt voice unless
  personal-voice access is granted, and its same-language behaviour is
  undocumented. Its LLM-based variant is not usable for nb/ro/ru targets yet.
- Decision rule once the numbers are in: prefer the engine whose lag p95 stays
  under ~4 s with zero drops over a full service; if both do, pick Gemini for
  voice quality and price unless the transcripts show translation-quality
  problems for Norwegian or Romanian, in which case Azure.

## 7. Samples

`docs/samples/` will hold one 60-second MP3 per engine and target
(`<engine>-<target>.mp3`, translated speech only, same source window for all),
written by `--samples-dir docs/samples --sample-start <s> --sample-seconds 60`.
No samples exist yet because no live run has been made; the directory holds a
placeholder README.
