# Privacy notes

What Sanctuary Voice handles, where it goes, and how long it stays. Written from
the code as it is on this branch; it is not legal advice. The church decides
what it tells its congregation and whether it needs agreements with the
providers named below.

## In short

- **No audio is stored.** Not the speaker's voice, not the translation.
- **Translated speech is not stored after the service ends.** It exists in
  memory while the service runs. The one translated text that is kept is song
  lyrics (the church's own songs), so the same song is not translated again;
  they are deleted with the church.
- **Listeners have no account.** No name, email or phone number is asked for.
- **Listener diagnostics are kept 30 days**, then deleted.
- **Nothing personal is sent to the AI provider** except the speech and the song
  and message text being translated.

## Listeners

| What | Where it is | How long |
| --- | --- | --- |
| A short device code (random, made on the phone), the chosen language, text on/off, song voice on/off, text size, the last church opened | The phone's own storage (`localStorage`) | Until the person clears the site's data |
| The language chosen on the front page, if the visitor changed it | The browser's own storage (`localStorage`) | Until the person clears the site's data |
| The device code, the language last used, first and last time seen, number of services, and a name **if the team typed one** for that phone | The app's database (`device_history`) | Deleted 30 days after the phone was last seen |
| Per connection: device code, language, the kind of phone and browser, start and end time, last state (listening, reading, left), whether a problem was reported, whether the connection was weak, and the measured delivery delay (average, maximum, number of samples) | The app's database (`listener_diagnostic`) | Deleted after 30 days (a daily job) |
| Only if the person taps "Tell me when it starts": the phone's push address and keys (made by its browser), the language and the device code | The app's database (`push_subscription`) | Until the person turns it off, or the push service says the address is gone |
| The notification itself (the church's name and "the translation has started"), encrypted for that phone | Passes through the browser maker's push service (Apple, Google, Mozilla or Microsoft) | At most an hour, if the phone is off |
| A blocked phone's device code | The app's database (`blocked_device`) | Until the team unblocks it |
| Live state while connected (playing, visible, audio arriving, playback delay) | Memory only | Gone when the phone disconnects |

No cookies are set for listeners. The app's request log records the method and
the path of each request, not the IP address, the query string or any link key.

The name the team can give a phone ("Maria, row 3") is the only place a
listener's name can enter the system, and it is typed by the team. Leave it
empty to keep nothing that identifies a person.

## The team

| What | Where | How long |
| --- | --- | --- |
| Email address, display name, role | Database (`account`) | Until the owner removes the person |
| Password, as a salted scrypt hash (never the password) | Database | Until changed or removed |
| Passkeys: the public key and a name for the device | Database (`passkey`) | Until removed |
| Sessions: a hash of the session token, the browser's description and the IP address at sign-in | Database (`session`) | A session lasts 12 hours; the owner can end all of a person's sessions |
| Invitations and password-reset links: a hash of the link's token, the email | Database | Invitations 7 days, reset links 1 hour |

One signed cookie (`sv_session`) keeps a team member signed in; a second one
lives five minutes during a passkey ceremony.

## What the service itself produces

| What | Where | How long |
| --- | --- | --- |
| The speaker's audio | Passes through LiveKit to the server and on to Google; never written to disk | Not stored |
| Translated audio | From Google through the server and LiveKit to the phones; never written to disk | Not stored |
| The mixer's sound at songs (only when the team turned it on) | The operator's microphone, relayed live by the server's LiveKit worker to phones and line-outs, only while a song is on screen; never written to disk, not sent to Google. The operator's own microphone track can be heard by the worker only. | Not stored |
| Translated text (paragraphs) | Server memory, sent to phones that turned text on and to the worship app | Dropped when the service stops |
| Song lyrics from the worship app and their voice | Server memory | Voice dropped when the service stops; lyrics when the worship app disconnects |
| Translations of song lyrics (titles, section names such as "Refren", sections): the translation, the source and target language, the model, a hash of the glossary terms used, and a SHA-256 hash of the original text (not the text itself), with when it was made and the day it was last used | Database (`song_translation`), per church | Until the church is deleted (`ON DELETE CASCADE`); a glossary change makes the affected entries unused rather than deleting them |
| The language the church's songs are sung in | Database (`song_language`), per church | Until the church is deleted |
| The number of text translation requests sent to Google per day (no content, no church) | Database (`text_usage`) | Kept; one small row a day |
| The church's quick signals, their translations and their prepared voice | Database (they are the church's own fixed phrases, not recordings of anyone) | Until changed |
| Typed operator messages | Translated and sent; not stored | Not stored |
| The help guide on a listener's phone: the issue chosen and the fixes tried, and the messages between the listener and the team (as written, and translated for the team) | Server memory | Dropped when the service stops, or 6 hours after the last message; never written to disk. A free-text description of the problem and the listener's messages are sent to Google to be sorted or translated, without the device code, name or church |

## Who else is involved

| Provider | What it receives | Note |
| --- | --- | --- |
| **Google (Gemini API)** | The speaker's audio while a language is being translated; the text of signals, typed messages and song lyrics to translate or voice | Nothing about listeners or the team is sent. Use a **paid** key: Google's price list marks free-tier content as used to improve its products, and paid-tier content as not. |
| **LiveKit Cloud** | The microphone audio and the translated audio in transit; for each participant a random identity (a listener's device code) and, as with any network service, the IP address of the phone | No names, no text. |
| **Render** | Hosts the server and the database file; its platform sees network traffic to the service | The database is a single file on the service's disk. |
| **Resend** | The email address and the text of invitation and reset emails | Team members only. |
| **The church's worship app** | Translated speech text and translated songs, if connected | The church's own system; the text switch is in Settings. |

Fonts and QR codes are served by the app itself; no page loads anything from a
third party.

## The Android app

The Android app is a shell around the same site. It asks for no microphone, no
contacts, no location. It shows a notification while sound plays (Android
requires one for playback with the screen off) and may ask permission to show
it. It keeps no data of its own beyond what the site keeps in the phone's
storage.

So that translated sound does not play into the room, the app looks at which
kind of audio output is connected (the phone's speaker, wired, USB or Bluetooth)
and tells the page only "headphones: yes or no". Android needs no permission
for this, and the app does not read the names of Bluetooth devices. The team
sees that yes or no in the listeners list while the phone is connected; it is
not written to the stored diagnostics. A browser is never asked.

## Things the church should decide

- Tell the congregation that the service is translated by an AI service and that
  the speaker's voice is sent to Google for that purpose.
- Speakers and anyone whose voice reaches the microphone are the people whose
  data is processed; get the speakers' agreement in the way the church sees fit.
- Backups (`npm run backup`) contain everything in the database. Keep them as
  carefully as the database and delete old ones.
- Recordings: the branch still carries eight short benchmark samples under
  `docs/samples/` from the engine test. They are not used by the app. Remove
  them if they contain a real service.
