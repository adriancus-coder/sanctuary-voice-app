# What a service costs

Prices as read on 8 December 2026. **How each figure was obtained matters:**

- **Google (Gemini)**: read on Google's own price list and model pages.
- **Render, LiveKit, Resend**: their price pages could not be opened from the
  session that wrote this (blocked by its network). The figures below come from
  search results quoting those pages. Treat them as indications and check them
  on the provider's page before budgeting.

Amounts are in US dollars, before tax.

## The translation engine: per language, per hour

Model `gemini-4-live-translate`, paid tier. Audio is counted at 25 tokens per
second, in and out.

| | Price per 1M tokens | One hour (90,000 tokens) |
| --- | --- | --- |
| Audio in (the speaker) | $3.50 | $0.315 |
| Audio out (the translation) | $21.00 | $1.89 |
| **One language, one hour** | | **$2.21** |

That is the ceiling: it assumes translated speech fills the whole hour. Output
is billed only while the translation is speaking; input is billed for all the
audio sent, silence included (which is why the app can hold it back). Google's own summary is about $0.037 per minute.

What this means in the app:

- A language costs only while it has a consumer: a listener, a line-out page, or
  a connected worship app with "send the translation" on.
- The language the speaker is speaking produces no translated audio, so it costs
  the input side only, about **$0.32 per hour**.
- Each language has its own session, and each session is billed for its own
  input.
- **One session per language, whatever the voice** (GEMINI-SAVE). The team
  chooses each language's voice on the Live screen; listeners no longer do, so
  a language is never paid for twice.
- **Silence is not sent**, by the church's "Economie la liniște" (Setări →
  Consum): after 10 seconds (Ușor, the default) or 5 seconds (Normal) under the
  silence threshold (`LIVE_SILENCE_THRESHOLD_DB`) no audio goes to the engine.
  The sessions stay open and the last 3 or 2 seconds are sent first when voice
  returns. With Oprit everything is sent and paid for.
- **After 5 minutes without a voice** (not with Oprit; songs do not count) the sessions are
  closed, and opened again by themselves at the next word.
- **Engine-minutes** (audio sent, added up over the languages) are counted per
  church and day: Setări → Consum, and today's on the "Stare live" card. The
  cost shown there is those minutes times the price the owner enters.

Three languages for one hour, in engine-minutes:

| | Before | Now |
| --- | --- | --- |
| Speech without a pause, both voices asked for (as on 25 December) | 3 × 2 × 60 = 360 | 3 × 60 = 180 |
| The same hour with 15 minutes of silence in it | 360 | 3 × 45 = 135 |

At about $0.037 a minute that is at most $6.62 instead of $13.23 an hour. The
output side is billed only while the translation speaks, so a silent minute saves
less than $0.037 (the input side alone is about $0.005).

| Example (speaker in Romanian) | Engine cost |
| --- | --- |
| 1.5-hour service, 2 translated languages | up to $6.62 |
| 2-hour service, 2 translated languages | up to $8.82 |
| 2-hour service, 3 translated languages | up to $13.23 |
| 2-hour service, 3 translated languages, and Romanian listeners connected | up to $13.86 |

### Signals, messages and songs

| | Price | In practice |
| --- | --- | --- |
| Text translation (`gemini-3.5-flash-lite`) | $0.30 per 1M tokens in, $2.50 out | A whole setlist of 40 sections into 3 languages: a few cents |
| Voice (`gemini-3.8-flash-lite-tts`) until 31 December 2026 | $0.50 per 1M text tokens in, $6.00 per 1M audio tokens out | One minute of voice: $0.009 |
| Voice from 1 January 2027 | $1.00 in, $12.00 out | One minute of voice: $0.018 |

A setlist read aloud (40 sections of about 20 seconds, 3 languages) is about 40
minutes of voice: $0.36 now, $0.72 from January. Quick signals are voiced once
when they are saved, not at every service.

### Limits to know

- Tier 1 of the paid plan allows 100,000 input tokens per minute for this model;
  one session uses 1,500 per minute, so languages are not the limit.
- Google does not publish a limit on simultaneous sessions for this model.
- Tier 1 has a spending cap ($250 was the figure shown). Four services a month
  at the examples above stay well under it.

## LiveKit Cloud: 30 and 100 listeners

LiveKit counts every connected participant by the minute and data sent to
participants by the gigabyte. During a service the participants are the
listeners, the operator's browser (the microphone), the server's audio worker,
and each line-out page.

For a 2-hour service with listeners connected throughout:

| | 30 listeners | 100 listeners |
| --- | --- | --- |
| Participants (listeners + operator + worker) | 32 | 102 |
| Participant minutes | 3,840 | 12,240 |
| Audio sent to phones (32 kbit/s per listener) | about 0.9 GB | about 2.9 GB |

Against the plans (unconfirmed figures, see the top of this page):

| Plan | Included each month | 30 listeners | 100 listeners |
| --- | --- | --- | --- |
| Build, $0 | 5,000 participant minutes, 50 GB, 100 connections at once | One 2-hour service fits. A second in the same month does not (7,680 minutes). | Does not fit: more minutes than the month includes in one service, and 102 connections against a limit of 100. |
| Ship, $50 a month | 150,000 participant minutes, 250 GB, 1,000 connections at once | Five services a month use 19,200 minutes: covered, no extra charge. | Five services a month use 61,200 minutes and about 15 GB: covered, no extra charge. |

So for weekly services LiveKit costs **$50 a month for 30 listeners and the same
$50 for 100 listeners**: about $10–12.50 per service at four or five services a
month. Priced by the minute at the quoted overage rate ($0.0005), the same
services would be $1.92 (30 listeners) and $6.12 (100 listeners) each; that is
what each extra service costs once a month's allowance is used up.

Whether the free plan stops a service when its minutes run out was not
confirmed. Do not run a real service on it without checking.

### The mixer's sound at songs (when the church turns it on)

The original is one more subscribed track for each phone and line-out, at
Opus 64 kbit/s, and only while a song is on screen. It adds no participants
and no participant minutes (the same phone, the same worker).

| | Per listener-hour of songs | 100 listeners, 30 min of songs, 5 services a month |
| --- | --- | --- |
| Data sent | about 28.8 MB (0.03 GB; 0.035–0.04 GB with packet headers) | about 7.2 GB |
| Participant minutes | 0 more | 0 more |
| Cost on Ship | $0 while the month stays inside 250 GB | $0: with the speech's 15 GB, about 22 GB of 250 GB |

Past the included gigabytes, LiveKit's per-GB rate was not confirmed (its
pricing page cannot be opened from here; a 2025 LiveKit post gave $0.12 per GB,
decreasing with volume). At that rate one listener-hour of songs would cost
about $0.004.

## Hosting and email

| | Figure (unconfirmed) |
| --- | --- |
| Render web service, Standard plan (1 CPU, 2 GB), as in `render.yaml` | $25 a month |
| Render persistent disk, 1 GB | $0.25 a month |
| Render Starter plan (0.5 CPU, 512 MB), if a real service shows it is enough | $7 a month |
| Resend, free plan | 3,000 emails a month, 100 a day: more than a team's invitations need |

Whether the Starter plan is enough has not been measured. The server decodes
the microphone and encodes one audio track per language, so start on Standard
and look at the service's CPU and memory after the first real service.

## A month, added up

Four 2-hour services a month, speaker in Romanian, three translated languages:

| | 30 listeners | 100 listeners |
| --- | --- | --- |
| Engine (4 × up to $13.23) | up to $52.92 | up to $52.92 |
| Songs and signals | under $3 | under $3 |
| LiveKit (Ship) | $50 | $50 |
| Render (Standard + disk) | $25.25 | $25.25 |
| Resend | $0 | $0 |
| **Total** | **about $131** | **about $131** |

The number of listeners barely changes the bill; the number of languages and
the length of the service do. Each extra translated language adds up to $4.41
per 2-hour service.

## Sources

- Gemini prices and token rates: `ai.google.dev/gemini-api/docs/pricing` and the
  model page for `gemini-4-live-translate` (updated December 2026), read
  directly.
- Gemini rate limits: `ai.google.dev/gemini-api/docs/rate-limits`, read
  directly.
- LiveKit, Render, Resend: search-result summaries of `livekit.io/pricing`,
  `render.com/pricing` and `resend.com/pricing`; the pages themselves were not
  read.
- The 32 kbit/s figure is this app's own setting for the translated tracks
  (`src/server/live/transport-livekit.ts`).
