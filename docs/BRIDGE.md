# The worship-app bridge

The church's worship app (`adriancus-coder/worship-app`) shows lyrics on the
main screen. Through the bridge it tells Sanctuary Voice which song section is
being sung, and receives the live translation as text for its own translation
screens. This page describes the Sanctuary Voice side. The worship app's side is
described in that repository's `docs/BRIDGE.md` (branch `dev`), which this side
was written against.

## What it does

- **Songs to listeners.** The worship app sends the setlist's sections ahead of
  time and then says which section is on screen. Listeners see that section in
  their language (the song screen) and, unless they turned it off, hear it read
  once. Nothing is produced for the language the song is sung in.
- **Speech text to the worship app.** While the service runs, the translated
  text of the speech goes to the worship app, per language, as partial and final
  lines.

## Connecting, for the team

1. In Sanctuary Voice: Team → Settings → **Worship app** → **Show a pairing
   code** (owner only). The code is 6–8 characters, valid for 10 minutes, and
   works once.
2. In the worship app: enter the code where it asks for the Sanctuary Voice
   connection. The two are now paired; this is done once per church.
3. On a service day the connection is started from the worship app, without a
   code: it picks the church's service from the list Sanctuary Voice gives it.
   Without pairing, **Show a code for one event** gives a code for the worship
   app's "Connect with a code".
4. The **Songs** card on the operator screen shows whether the worship app is
   connected, the song on screen and how many lyrics are translated.

A connection is valid for 12 hours, so it is made again for each service day.
**Unpair** ends the pairing and closes its connections; **Disconnect** closes
one open connection.

**Send the translation to the worship app's screens** (Songs → Connection
settings) decides whether speech text is sent. While it is on and the worship
app is connected, every event language is translated even with no listeners,
which costs engine time. With it off, the worship app still drives the songs
but receives no speech text.

## The wire

Server to server, called by the worship app's server. Answers are
`{ ok: true, … }` or `{ ok: false, error: '<code>' }`.

| Call | Authorisation | Purpose |
| --- | --- | --- |
| `POST /api/bridge/pair` `{ code, churchName }` | the pairing code | Returns a pairing token and the church's id and name |
| `GET /api/bridge/events` | pairing token | The church's single live service (`live` while it runs) |
| `POST /api/bridge/connect` `{ svEventId, worshipEventName }` | pairing token | Returns a bridge token for today's connection |
| `POST /api/bridge/exchange` `{ code }` | a typed connection code | Same result as connect |
| `GET /api/bridge/status` | bridge token | Whether the connection is still valid, and `songTranslation: { available, quotaSpentUntil }`: whether song lyrics can be translated now, and if the Google key's daily limit is spent, until when (ms) |
| `POST /api/bridge/revoke` | bridge token | Ends this connection |
| `POST /api/bridge/programs` `{ programs: [{ name, date, time, startsAt, timeZone }] }` | pairing token | The church's coming programs (at most 20), shown publicly on the participant page; replaces the last list, empty shows nothing |
| `POST /api/bridge/unpair` | pairing token | Ends the pairing |

Live events use Socket.IO, namespace `/bridge`, with the bridge token in the
handshake:

| Direction | Event | Content |
| --- | --- | --- |
| worship app → here | `setlist.sections` | Every section: `hash`, `text`, `title`, `label` (up to 600) |
| worship app → here | `song.current` | The section on screen, its language, and optionally the next section's label and hash |
| worship app → here | `song.clear` | No song on screen |
| worship app → here | `screen.language` | `{ lang }` or `{ lang: null }`: the language its translation screen shows, so songs are translated into it even with no listener in it (the worship app does not send this yet) |
| here → worship app | `bridge.ready` | The event id and the target languages |
| here → worship app | `translation.partial` | A line in progress: `{ entryId, partial: true, translations: { lang: text } }` |
| here → worship app | `translation.final` | A finished line: `{ id, translations: { lang: text } }` |

Listeners' phones fetch a prepared song voice from
`GET /api/churches/:slug/songs/:hash/:lang`.

## How songs are prepared

- One request to the text model per song: its title, its section labels
  ("Verse 1", "Chorus") and every section, into every target language at once.
  Only the setlist is translated ahead: the song on screen, then the next one,
  then the rest in order.
- Target languages are those of the listeners connected now, plus the
  worship app's screen language if it sent one; never the sung language. A
  listener in a new language gets the section on screen first (within about a
  second), then the next section, then the rest. A language nobody hears any
  more gets nothing new.
- Every title, label and section is kept in the database per church, keyed by
  a hash of its text, the two languages, the model and the glossary terms
  used, so the same text is never asked for twice, across a reconnect, a
  restart or a week. A glossary change makes only the affected entries stale.
  They are deleted with the church (`docs/PRIVACY.md`).
- Voice is prepared ahead: the first section of each song, then one step ahead
  of what is on screen, and only for languages someone is listening to. Voices
  are held in memory (within 48 MB) and dropped when the service stops.
- The setlist does not say which language a song is in. It is learned from
  `song.current` and kept per church; before that, the church's speaker
  language is assumed.
- When the Google key's daily limit is spent, no text is asked for until the
  time Google gave (or midnight Pacific). A section without a translation is
  shown to listeners as sung, marked "not translated", and the speech is not
  paused for it. The operator sees the reason and the time on the Live tab.

## What is stored

Only SHA-256 hashes of pairing codes, pairing tokens and bridge tokens, with the
church they belong to. The values themselves are held by the worship app.
Guessing a code is limited by a strict rate limit on the two calls that accept
one.

## When it does not work

| What you see | Likely cause | What to do |
| --- | --- | --- |
| The worship app rejects the pairing code | The code is older than 10 minutes or was already used | Make a new code |
| The Songs card says not connected on a service day | Yesterday's connection has expired (12 hours) | Connect the event again from the worship app |
| Lyrics are shown as sung, marked "not translated", and the Live tab says the daily limit is reached | The Google key's daily request limit (500 a day on the free tier) is spent | Wait until the time shown, or use a paid key; Settings shows today's requests |
| Songs appear but nothing is read aloud | The listener turned song voice off, or the voice was not ready in time | The text is still shown; the next section is prepared ahead |
| Listeners in one language see no song | The song is in that language | Expected |
| The worship app shows no speech text | Sending the translation is switched off, or the service is not started | Switch it on under Songs → Connection settings; start the translation |
| After moving to another address | The worship app still points at the old address | Change the address in the worship app and pair again |

## What has been tried

The worship app's own client code (unmodified, from its `dev` branch) was run
here against a local server: pair, events, connect, status, the socket, songs,
speech text, revoke and unpair. A deployed worship app talking to a deployed
Sanctuary Voice over https has not been tried.

## The speech pauses during songs

While the worship app has a song section on screen, the microphone is not
translated: singing translates badly, it competes with the song's translated
lyrics, and it is paid engine time. When `song.current` arrives the speech
translation pauses (after one second of silence to the engine, so a sentence cut
off is still finished); it resumes 3 seconds after `song.clear`, or after the
worship app disconnects. A new song within those 3 seconds keeps it paused. What
was already translated keeps playing to the end.

- The operator's **Songs** card shows the pause while a song is on and has
  **Resume now** (the lyrics were left on screen while someone speaks) or
  **Pause**; the choice lasts until the song ends (`POST /api/live/song-pause`
  `{ paused }`).
- **Pause the speech translation during songs** (Songs → Connection settings,
  on by default) turns the automatic pause off; the operator can still pause by
  hand.

## The mixer's sound at songs, with the translation over it

**Send the mixer's sound to listeners during songs** (Settings → worship app,
off by default; the setting reminds that streaming songs may need a licence
such as CCLI's). When it is on, from the first `song.current` until
`song.clear` (or the worship app leaving) the server's worker publishes the
operator's microphone as the track `song_original`; outside songs the track does
not exist, so nobody can subscribe to it. It leaves the room within about
0.3 s of `song.clear` (measured 227–279 ms against a local LiveKit server). The
live state tells phones and line-outs `songOriginal: true` while it is there;
the Songs card on the Live tab says "The mixer's sound is going to listeners".

On the phone (and the line-out page) the track goes into the same Web Audio
context as the song voice, through two gains (`src/lib/song-mix.ts`):

- the music fades in over 0.3 s and out over 0.25 s;
- while the voice reads a section, the music goes to 25 % of its level in
  0.15 s and back in 0.6 s (linear ramps from the current value: no clicks);
- the music is never delayed to wait for the voice;
- a balance slider (0–100, middle = both full) lowers one side towards 20 %.

The voice reads a section once per song, when it appears
(`src/lib/song-reading.ts`): the chorus sung again is not read again unless the
listener taps **Read again** on the lyrics card. The listener's choices ("Music
from the room at songs", on by default; the balance) are kept on the device;
the line-out keeps its own balance on its page. With text-only listening
nothing is played. If the operator's microphone is not sending, the track is
silent and the lyrics and voice work as before.
- The song title is translated like the section labels, once per language.
