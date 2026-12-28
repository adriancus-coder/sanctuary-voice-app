# Test plan for a real service

Three parts: before, during, after. The first time through is a rehearsal on a
weekday with two or three people; the second is a real service with the usual
human interpretation still in place as the fallback.

Several things on this list have never run for real (they are marked **first
time**). They were built against the providers' current documentation and
tested with stand-ins, so the rehearsal is where they are proven or found
wrong. Write down what happens; the notes column is there for that.

## What you need

- The service deployed at the test address (`DEPLOY.md`, Part A), `/health`
  showing `liveAudio`, `email` and `engine` as `true`.
- The operator's device (a laptop is best) with the mixer feed as its
  microphone input, on mains power, on a wired or strong network.
- A second signed-in device as standby, on a different network (mobile data).
- Phones: at least one iPhone (Safari) and one Android (Chrome); if the Android
  app is built, one phone with it installed. Wired and Bluetooth headphones.
- For line-out: a device wired to the mixer.
- Someone to speak Romanian and Norwegian in turn, or a recording played into
  the mixer.

## Before

### The week before (once)

| # | Check | Expected | Notes |
| --- | --- | --- | --- |
| 1 | Open `/health` | `status: ok`, `db: ok`, the three features `true` | |
| 2 | Sign in with email and password, then add a passkey under Settings and sign in with it (**first time** on a real phone or laptop) | Both work | |
| 3 | Invite a second person (**first time**: real email) | The email arrives within a minute, from the church's sender, not in spam; the link opens the invitation page; the account works | |
| 4 | "Forgot password" for that person (**first time**: real email) | The link arrives, works once, and not a second time | |
| 5 | Add the event languages | They appear on the start screen | |
| 6 | Print the QR sheet and scan it with a phone | The phone opens the church's address | |
| 7 | Pair the worship app (if used) | The Worship app card shows the pairing | |
| 8 | Note the Google AI Studio and LiveKit usage figures | A starting point for the cost check afterwards | |

### Rehearsal, 30 minutes (once, then whenever something changed)

| # | Check | Expected | Notes |
| --- | --- | --- | --- |
| 9 | Start screen: choose the microphone, speak | The meter moves; **Signal detected** | |
| 10 | Press **Start the translation** (**first time**: LiveKit and the engine together) | The screen goes wide; **The microphone is being sent**; the running time counts | |
| 11 | Phone A (iPhone): open the address, choose English, start the sound | Translated speech within a few seconds of the speaker | |
| 12 | Phone B (Android): choose Norwegian | Same, in Norwegian; the operator sees two listeners, each **Listening** | |
| 13 | Speaker switches from Romanian to Norwegian | The Norwegian card shows **the speaker's language, no sound sent**; phone B is told the speaker is speaking its language; the Romanian card starts translating if someone listens in Romanian | |
| 14 | Turn text on on phone A | Paragraphs appear and follow the speech | |
| 14a | Phone A, text on: hold the phone at arm's length and read for a minute (**first time on a real phone**) | The text fills the screen between the church's name and the bottom bar, in the serif reading face, comfortable to read without bringing the phone closer. The sentence being spoken is white, earlier text dimmer, the newest words amber | |
| 14b | Press the large **A** until it greys out, then the small **A** until it greys out | Seven sizes in all. At the largest, on the narrowest phone you have, words wrap whole or are divided with a hyphen; nothing runs off the side. Reload the page: text is still on, at the size you left | |
| 14c | While the speaker talks, scroll the text back to re-read | The text stops moving and one button, **To the new text**, appears. New words do not pull you away. Press the button: you are at the live line again and the button is gone | |
| 14d | Text on: press the small play / stop button in the bottom bar | It starts and stops the sound exactly as the large button does with text off. The five small bars beside it move only while you hear the translation | |
| 14e | Text on: press **Options** | One sheet with: show the text, voice for songs, choose language, the phone's code, **I have a problem**. Open **I have a problem** from there. Turn the text off there: the screen with the large button is back, as it was | |
| 14f | Text on: turn the phone on its side | The text takes the whole height; the church, the text size, play / stop and **Options** stand in a column beside it. The live line is still in view | |
| 14g | Text on, phone B in Russian (or another non-Latin language) and one phone in Norwegian or German | Same as 14a to 14c; long compound words are divided with a hyphen, not cut mid-syllable | |
| 14h | Live screen, English card: choose another **Voice** (**first time**) | A moment of silence, then phone A hears English in that voice; no reload needed. The status card's details name the voice | |
| 14i | Speak, be quiet for 20 s, speak again (**first time**) | The status card's row "Economie la liniște" says the gate closed after 10 s and opened again; the first words after the pause are translated and the voice is not choppy | |
| 14i | Nobody speaks for 5 minutes, then somebody does | The phones say **Waiting for the speaker**; at the first words the translation comes back by itself within a few seconds, first sentence included | |
| 15 | Open phone A in the listeners list | State, delay split into translation and delivery, a chart after a short while. Total under 5 s is normal | |
| 16 | Send a quick signal | Both phones show it in their language within about a second, with its voice, and the translation is lowered while it plays | |
| 17 | Send a typed message to phone A | It arrives translated | |
| 18 | Remote actions on phone A: **Play a test tone**, **Reconnect**, **Switch to text**, **Change the language** | Each does what it says | |
| 19 | Lock phone A for two minutes | iPhone in Safari: note whether sound continues. Android app: sound must continue with the screen off (**first time**) | |
| 20 | Bluetooth headphones on phone B | Sound plays; note the extra delay by ear | |
| 20a | Android app, no headphones connected: choose a language (**first time**) | No sound and no play button; "Connect headphones to listen" in that language. The operator sees **No headphones** on that phone | |
| 20b | Android app: connect wired headphones, start the sound, then pull the plug | Sound in the headphones; on pulling the plug it stops at once, nothing comes out of the phone's speaker, and the operator's row turns red with **No headphones** | |
| 20c | Android app: lock the screen, then connect Bluetooth headphones | The sound comes back by itself with the screen locked; switch them off and it stops again | |
| 20d | Same phone in Chrome (not the app), no headphones | Plays from the speaker as before; the operator shows no headphone note | |
| 21 | Line-out: open the link at the mixer, tap to start (**first time**) | Sound at the mixer; the Line-out card counts one output | |
| 22 | Leave it running for 25 minutes of continuous speech (a recording is fine) | No gap longer than a few seconds; **reconnecting** appears briefly about every ten minutes and clears; the delay does not grow | |
| 23 | Worship app: put a song section on screen (if used) | Phones show the section in their language and read it once; nothing for the song's own language | |
| 23a | Same, on a phone with text on | The section is shown at the reading size, from the line start, above the same small bar; voice for songs is under **Options** | |
| 23b | During the service, open **Team**, **Glossary** and **Settings** from the top bar, then **Back to Live** (**first time**) | Listeners keep hearing all the time; the slim bar on each tab says the microphone is sending and its level moves | |
| 23c | During the service, try to reload the operator's page and choose to stay; then press **Sign out** and choose **Stay signed in** | The browser asks before leaving; the app asks before signing out and says the translation will stop; listeners keep hearing | |
| 24 | Close the operator's browser tab for 20 seconds, reopen the team app (`app.sanctuaryvoice.com`) | The microphone resumes without pressing Start; listeners hear again | |
| 25 | Turn the operator device's network off for 20 seconds | The microphone card reports the failure, then recovers or offers **Try again**; the standby device can take over | |
| 26 | Put a phone in flight mode for 30 seconds, then back | It reconnects and plays again without a reload | |
| 27 | Block a phone, then unblock it | It is disconnected, then can come back | |
| 28 | Press **Stop the translation** and confirm | Phones show the waiting screen | |

Stop here if 10, 11 or 22 failed. Those three are the service.

### On the day, 20 minutes before

| # | Check | Expected | Notes |
| --- | --- | --- | --- |
| 29 | `/health` | ok | |
| 30 | Operator device on power, screen will not sleep, mixer feed chosen, meter moves with the room microphone | **Signal detected** | |
| 31 | Standby device signed in, team page open | It says another device is sending the microphone once the service runs | |
| 32 | **Start the translation**; one phone, one language, 30 seconds of speech | Heard | |
| 33 | Line-out page open and started (if used) | Card counts it | |
| 34 | Worship app connected (if used) | Songs card says connected | |
| 35 | QR sheet at the entrance; someone ready to help people start the sound | | |
| 36 | No deploy pending; auto-deploy off or nobody pushing | | |

## During

One person watches the operator screen. Write down the time of anything
unusual; the listener diagnostics can be matched to it afterwards.

| # | Watch | Act when | Notes |
| --- | --- | --- | --- |
| 37 | Microphone card | No signal for more than a few seconds while someone speaks: see `OPERATIONS.md`, "Everyone has lost the sound" | |
| 38 | Language cards | **reconnecting** longer than half a minute | |
| 39 | **translation N s** on each card | Above 5 s for more than a minute: note the time and what the speaker was doing (fast speech, reading, music) | |
| 40 | Listeners list, filter for problems | Open each, follow the advice shown | |
| 41 | Number of listeners per language | Note the peak, for the cost check | |
| 42 | Quick signals at the usual moments (stand, sit, offering) | Arrive on a phone you can see | |
| 43 | Songs (if used) | The section on phones matches the main screen | |
| 44 | Ask two listeners at a pause | Can they follow? Is the voice clear? Is the delay bearable? | |

Do not change settings, languages or the server during the service unless
something is broken.

## After

| # | Check | Expected | Notes |
| --- | --- | --- | --- |
| 45 | Press **Stop the translation** | Phones show the waiting screen; language cards empty | |
| 46 | Reload a phone that had text on | The text of the service is gone | |
| 47 | Before stopping, open two or three listeners and look at their history | Their states and delay figures for the service are there (kept 30 days) | |
| 48 | Google AI Studio usage for the day | Close to service length × translated languages × $2.21 per hour (`COSTS.md`); much more means a language ran with nobody listening | |
| 49 | LiveKit dashboard | Participant minutes close to (peak listeners + 2) × minutes; nothing left connected after Stop | |
| 50 | Render: the service's CPU and memory over the service | Well under the plan's limits; this decides whether a smaller plan is enough | |
| 51 | Render logs for the service window | No repeated errors | |
| 52 | Ask the listeners | What was hard: starting the sound, the delay, the voice, the wording | |
| 53 | Ask the speaker and a bilingual listener | Was the meaning right? Names, Bible references, numbers | |
| 54 | Take a backup (`npm run backup`) | A file you downloaded | |

### Decide

Go to production (`DEPLOY.md`, Part B) when one rehearsal and one real service
have passed 10, 11, 22 and 37–39 without a break that listeners noticed, and
the delay stayed under 5 seconds for most listeners. Otherwise write down what
failed, with times, and fix that first.

## Never yet run for real

For honesty, the list of what this plan proves for the first time:

- The operator's microphone reaching LiveKit, the server's audio worker in a
  real room, and translated tracks reaching phones.
- The engine driven by the app during a live service (it has been run on
  recordings by the engine test).
- The measured delay with real audio and real phones.
- Sound, signals' voice and vibration on real iPhones and Android phones;
  the lock screen.
- Email delivery through Resend.
- Passkeys on real phones and laptops (they were tested with a browser's
  built-in virtual authenticator).
- The Android app on a device: installing, opening the church's address in the
  app, sound with the screen off, passkeys inside the app.
- The headphones rule of the Android app on a phone: reading the audio output,
  stopping "at once" on unplugging (the app is told by Android, then pauses the
  page's sound), and coming back with the screen locked. Only the page's side
  was exercised, in a browser with a stand-in for the phone.
- The listener's reading screen (text on) on a real phone: whether the default
  size reads well at arm's length, the hyphenation of long words in Safari,
  the side column when the phone is turned, and the small bars moving with
  real sound. It was checked in headless Chromium at 320, 390 and 430 px and
  in landscape, in Romanian, Russian and Norwegian.
- The worship app talking to a deployed server.
- The line-out page into a real mixer.
