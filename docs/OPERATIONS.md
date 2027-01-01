# Operations

What to do when something fails during a service, and the routine around it.
The words in **bold** are what the team screen shows (in English; the screen
follows the team member's language).

## The ten-second version

1. Look at the **Microphone** card first. No signal there means nobody hears
   anything, in any language.
2. Then the language cards. **reconnecting** for a few seconds is normal; for
   longer than half a minute it is not.
3. One person with a problem: open them in the listeners list. The screen names
   the likely cause and what to do.
4. Never deploy, restart or change server settings during a service.

## Everyone has lost the sound

| What the screen shows | What it means | What to do |
| --- | --- | --- |
| Microphone: **Nothing heard yet** | The browser has a microphone but no signal is coming in | Check the feed from the mixer and the input chosen under **Microphone to use** |
| **The microphone is not reaching the sound server. Check the internet connection, then try again.** | The operator's device cannot reach LiveKit | Check that device's internet; press **Try again**. If it keeps failing, sign in on a second device on another network (mobile data): it sends the microphone instead |
| **The browser was not given access to the microphone.** | Permission was refused | Allow the microphone in the browser's page settings, then reload |
| **This device is not sending the microphone. Translation continues only if another device is.** | Another signed-in device was first and is the one sending | Nothing, if that other device is the one wired to the mixer. Otherwise close the team page on the other device |
| The operator's laptop closed, slept or crashed | The microphone stopped with it. The translation stays "running" but silent | Open the team app again (`app.sanctuaryvoice.com`, or `/team` where `TEAM_ORIGIN` is not set) on any device with the mixer feed; the microphone resumes without pressing Start (a new device asks for microphone permission once) |
| **The translation is stopped**, though you did not stop it | The server restarted (a deploy, a crash, the host moving it) | Press **Start the translation**. Phones reconnect by themselves |
| Every language card says **reconnecting** and stays so | The translation service is not answering: an outage at Google or an invalid key | Check Google AI Studio (usage and key). Press **Stop**, then **Start** once. If it does not recover, the service continues without translation; tell listeners with a signal |
| **Google's credit has run out.** | Google refuses because the prepaid credit is spent (or its spending cap is reached). Nothing is tried again by itself; listeners read that the translation is paused | Top up in Google AI Studio → Billing, then press **Restart** on that message. If Google still refuses, wait a minute and press again |
| The translation sounds choppy after pauses | The microphone is held back in silence. The status card's timeline shows when ("… s de liniște", "Sunetul se trimite din nou"); in the server log: `kind=silence_gate` | If the choppy moments match, the owner chooses a gentler mode or Oprit in Setări → Consum → Economie la liniște; it applies at once |
| **waiting for the speaker** on the language cards | Nobody has spoken for 5 minutes, so the paid sessions were closed | Nothing: they open by themselves at the next word. If somebody is speaking, check the microphone's level: speech under the silence threshold (`LIVE_SILENCE_THRESHOLD_DB`, −50) is taken for silence |
| **The translation cannot start: this server has no key for the translation service (Gemini).** | `GOOGLE_API_KEY` is missing on the server | Set it in the service's environment (this restarts the server) |
| **Live audio is not set up on this server (LiveKit).** | The three `LIVEKIT_…` values are missing | Set them in the service's environment |
| The team page itself does not load | The server is down or unreachable | Open `/health` in a browser. No answer: look at the service in the Render dashboard (Events, Logs) and at Render's status page |

Quick signals are translated and voiced when they are saved, so they depend
neither on the translation engine nor on LiveKit. While the server itself is up,
**a signal still reaches every phone** even when the sound does not. Use one to
tell people what is happening. A typed message needs Google's text translation
and is refused, with a reason, when that is not available.

## One language has a problem

| What the card shows | Meaning | What to do |
| --- | --- | --- |
| **listening** | Translating, with people connected | — |
| **waiting** | Nobody is using this language, so it is not being translated and costs nothing | — |
| **the speaker's language, no sound sent** | The speaker is speaking this language; its listeners are told so | — |
| **reconnecting**, a few seconds, about every ten minutes | The translation service renews its connection; queued sound keeps playing | — |
| **reconnecting** for more than half a minute, one language only | That language's session cannot be opened | Wait a minute. If it persists, **Stop** and **Start** |
| **translation N s** growing past 5 | The translation is falling behind the speaker | It catches up by itself: above about 4 seconds the sound plays slightly faster, above about 12 it jumps to the present. If it stays high, the speaker is very fast or the service is slow; nothing to do on the team side |

## One listener has a problem

Open the person in the listeners list. The screen says what state the phone is
in, the likely cause and the advice. The cases:

| State | Cause shown | What to do |
| --- | --- | --- |
| **Opened, not listening** | They have not started the sound | Send the **Start the sound** message: it puts a large button on their screen |
| **Left the app** | They left the app or locked the phone | Ask them to open the page again; the sound resumes by itself. In the Android app the sound continues with the screen off |
| **Weak connection** | Their internet keeps dropping | **Switch to text**: reading needs far less than sound. (**Low-bandwidth mode** currently only marks the phone; it does not yet lower the sound quality.) |
| **Audio is not arriving** | The sound is on but nothing reaches the phone | Press **Reconnect** |
| **No headphones** (red, installed app only) | No headphones are connected, so the app keeps the sound off | Hand them a pair of headphones, or send the headphones message. The sound starts by itself once they are connected |
| **Receiving audio normally**, yet they hear nothing | Volume or headphones | Send the volume or headphones message, or **Play a test tone** |
| No state yet | The phone has not reported | Wait a few seconds, or **Reconnect** |

What the app cannot do from a distance: start the sound, change the volume, or
connect headphones. Browsers do not allow it. For those, send a message.

**Headphones.** The installed Android app plays no translated sound from the
phone's own speaker: without wired or Bluetooth headphones it shows "Connect
headphones to listen" in the listener's language, stops at once when they are
pulled out, and starts again by itself when they are back. The listeners list
shows **No headphones** for such a phone; it turns red and counts as a problem
once the person has asked for sound. A test tone is not played on that phone
either (it reports "not played"). A phone in a browser is not checked and never
carries this note. The app cannot tell Bluetooth headphones from a Bluetooth
speaker, nor a USB audio adapter from USB headphones: both count as headphones.
The owner can turn the rule off in **Settings → Listening → Require headphones
for listening**; a phone picks the change up the next time the page is opened.
The line-out page is never held back.

**Delay.** The opened listener shows the total delay split in two.
**Translation** is the same for everyone in that language. **Delivery to the
phone** is that phone's own connection and buffer. High is from 5 seconds, too
high from 9. A high delivery figure on one phone is that phone's network; a
high translation figure is the same for all. The delay added by Bluetooth
headphones cannot be measured and is not included.

**Wrong language or a misbehaving phone.** **Change the language** switches the
phone. **Block this phone** disconnects it until it is unblocked; the operator
screen lists the blocked phones.

## Line-out (the feed to the mixer)

- The page must be opened on the device wired to the mixer and its sound started
  with one tap; a browser will not start sound by itself.
- The **Line-out** card on the operator screen counts connected outputs.
  **No audio output connected** means the page is closed or has lost its
  connection: reopen the link.
- Anyone with the link can start that output. If a link got out, press
  **Replace the links** and open the new link at the mixer.
- Keep that device plugged in and its screen from sleeping.

## Songs (worship app)

See `BRIDGE.md`. In short: the **Songs** card shows whether the worship app is
connected. A connection lasts 12 hours and is started from the worship app on
the day. If lyrics do not appear, check that card first.

## People and access

| Problem | What to do |
| --- | --- |
| A team member cannot sign in | **Forgot password** on the sign-in page sends a link valid for one hour. An owner can also remove the person's passkeys and let them start again from that link |
| A phone or laptop with a passkey was lost | Owner: Team → that person → sign them out everywhere and remove their passkeys |
| Someone left the team | Owner: Team → stop their access |
| The only owner is unavailable | There is no back door. Keep two owners |
| An invitation email did not arrive | The screen says so when the email could not be sent. Check `RESEND_API_KEY` and that the sending domain is verified in Resend; cancel the invitation and send it again. Invitations last 7 days |

## Before and after each service

Before: follow "Before" in `TEST-PLAN.md` (five minutes).

After: press **Stop the translation**. Nothing of the service is kept: no
audio, no text. Listener diagnostics stay for 30 days so that a complaint can be
looked into, then they are deleted.

## Server care

**Health.** `GET /health` answers `status: ok` and which features are set up
(`liveAudio`, `email`, `engine`). Render uses the same address to decide whether
the service is alive.

**Logs.** Render dashboard → the service → Logs. Lines are JSON. They contain
no audio, no translated text, no IP addresses and no link keys.

**Deploys.** With a disk, a deploy stops the server for about a minute and ends
a running translation. Deploy on weekdays. On production keep auto-deploy off
and deploy by hand.

Production runs the branch `main` (sanctuaryvoice.com) and the test address
runs `dev` (dev.sanctuaryvoice.com). Checked work goes to `main` through a pull
request and `dev` is kept identical; `main` does not move on a Sunday (the full
rule is in `CLAUDE.md`). To go back to the old
app, see "Going back" in `DEPLOY.md`: it is preserved on
`archive/main-old-app-2026-12` (the old `dev` is on
`archive/dev-old-app-2026-12`).

**Backups.** In the service's Shell:

```bash
npm run backup -- /var/data/backup-$(date +%F).db
```

This copies the database while the server runs. Download the file and delete
old copies from the disk; they contain everything the database does. To restore:
stop the service, put the copy in place of `/var/data/sanctuary.db`, start the
service. Take a backup before every deploy that follows a long gap.

**Keys.** To replace a key (Google, LiveKit, Resend), change the variable in the
service's environment; the server restarts with it. Changing `COOKIE_SECRET`
signs everyone on the team out. Phones are not affected.

**Another church.** `npm run add-church -- --name "…" --email owner@…` in the
service's Shell (see `DEPLOY.md`).

**Costs to watch.** Google AI Studio shows usage per day; LiveKit's dashboard
shows participant minutes. A language left running with nobody listening costs
nothing, except while the worship app is connected with "send the translation"
on (see `COSTS.md`).

## Not yet proven in a real room

The live path has been driven end to end with a stand-in engine and a stand-in
audio transport. The engine has been run for real on recordings, on its own.
LiveKit and email have not been called for real, and the whole chain (a real
microphone, LiveKit, the engine, real phones) has not yet run together. Until
the first full rehearsal (`TEST-PLAN.md`), treat every row above as the intended
behaviour, and have the usual human interpretation ready as the fallback.
