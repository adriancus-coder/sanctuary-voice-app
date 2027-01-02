# Deploying

Two parts. **Part A** puts the app on a new service at the test address,
without touching what runs today. **Part B** makes it production by pointing
the production service at the branch `main`; the public domain stays the same.

## Branches

- `main` is production (sanctuaryvoice.com).
- `dev` runs on dev.sanctuaryvoice.com and is kept identical to `main`.
- Checked work goes to `main` through a pull request, never on a Sunday (the
  full rule is in `CLAUDE.md`).
- The old app is preserved on `archive/main-old-app-2026-12` (its `main`) and
  `archive/dev-old-app-2026-12` (its `dev`).
- The branch `next` is gone; no Render service deploys it.

Since 2026-12-14 `render.yaml` describes production: `branch: main` and the
domain `sanctuaryvoice.com` (a test in `src/server/deploy.test.ts` checks the
file). The service and its disk keep the name they were created with,
`sanctuary-voice-next`. Part A below records how the first test service was
made, from the file as it then was (`branch: next`, the domain
`next.sanctuaryvoice.com`); to make a test service from the Blueprint again,
give it its own branch, domain and `PUBLIC_BASE_URL` first.

What these steps rest on: Render's pages could not be opened from the session
that wrote this (render.com was blocked), so the Blueprint fields come from
Render's own published reference files and the dashboard labels are from
memory. Where a label differs, the meaning is what counts. The build and start
commands themselves were run here on the pinned Node release and the service
answered on `/health`.

## What you need first

| Account | What to get | Where it goes |
| --- | --- | --- |
| Google AI Studio (Gemini API), paid tier | One API key | `GOOGLE_API_KEY` |
| LiveKit Cloud | A project: its address (`wss://…livekit.cloud`), an API key and its secret | `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` |
| Resend | An API key; the domain `sanctuaryvoice.com` verified for sending | `RESEND_API_KEY` |
| DNS for `sanctuaryvoice.com` | The right to add one CNAME record | Part A, step 6 |

The Gemini key must be on a paid tier: on the free tier Google may use the
content to improve its products, which the privacy notes rule out
(`PRIVACY.md`).

## Part A — the test address

1. **Open the Blueprint.** Render Dashboard → New → Blueprint. Choose the
   repository `adriancus-coder/sanctuary-voice-app` and the branch **`dev`**
   (the branch is chosen on that screen; it is not `main`).
2. **Create new, adopt nothing.** If Render asks whether to use or associate
   existing resources, choose to create new ones. The plan it shows must list
   exactly one web service, `sanctuary-voice-next`, with one disk, and no change
   to any existing service. If it lists anything else, stop and do not apply.
3. **Fill in the keys** it asks for: `GOOGLE_API_KEY`, `LIVEKIT_URL`,
   `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `RESEND_API_KEY`. Leave
   `ANDROID_APK_URL` and `ANDROID_APP_FINGERPRINTS` blank for now. A blank value
   only switches that feature off; it can be filled in later under the service's
   Environment.
4. **Apply** and wait for the first deploy to finish.
5. **Check it is up.** Open `https://<service>.onrender.com/health` (Render shows
   the address on the service page). It must answer
   `"status":"ok","db":"ok"` and, under `features`, `true` for `liveAudio`,
   `email` and `engine`. A `false` there means that key is missing.
6. **Point the test address at it.** The Blueprint already asks for the custom
   domain `next.sanctuaryvoice.com`. At your DNS provider add a CNAME record:
   name `next`, target `<service>.onrender.com`. Render verifies it and issues
   the certificate; the service's Custom Domains section shows when it is ready.
7. **Create the church straight away.** Open
   `https://next.sanctuaryvoice.com/team` (or the root of `TEAM_ORIGIN` when it
   is set, see "The team's own address" below). On a new installation the first
   visitor creates the church and its owner account, so do this before sharing
   the address with anyone. Then add a passkey under Settings.
8. **Set it up.** Add the event languages, check the microphone on the start
   screen, invite the rest of the team (they get an email), and open the
   church's address `https://next.sanctuaryvoice.com/<church>` on a phone.
9. **Run the test plan** in `TEST-PLAN.md` at least once on a weekday, then at a
   real service, before Part B.

Sign-in with a passkey works only on the `sanctuaryvoice.com` addresses, not on
the `onrender.com` address: passkeys are tied to the domain.

Do not print the QR sheet from the test address: it carries the address it was
made on. Print it after Part B.

### More churches

The first church is made in step 7. Each further church is added from the
service's Shell tab:

```bash
npm run add-church -- --name "Biserica Betel" --email owner@example.org --slug betel
```

It prints an invitation link for that church's owner, valid 7 days. Send it to
them yourself; no email is sent.

## Part B — replacing production

Production keeps its service and its domain; only what it runs changes. Do this
on a weekday, never near a service.

**Before you change anything, write down** the production service's current
branch, build command, start command and health check path. That is the way
back.

1. **Take a copy of the test data** (only if the church, team and settings made
   on the test address should carry over). In the test service's Shell:

   ```bash
   npm run backup -- /var/data/handover.db
   ```

   Download `handover.db` from the test service's disk and keep it. Render
   documents copying files from and to a disk over SSH (`scp`); that page could
   not be read here, so follow Render's current instructions for it.

   Starting fresh instead is also fine: skip this step and step 6, and repeat
   Part A steps 7–8 on production. Passkeys and invitations then have to be made
   again.
2. **Add a disk** to the production service: mount path `/var/data`, 1 GB. From
   then on each deploy of that service stops the old instance before starting
   the new one (a pause of roughly a minute), and the service runs as a single
   instance.
3. **Set the environment** of the production service to the same variables as
   the test service (`.env.example` explains each), with one difference:
   `PUBLIC_BASE_URL` is the production address, `https://…`, without a trailing
   slash. Include `NODE_VERSION`, `NODE_ENV=production`,
   `DATABASE_PATH=/var/data/sanctuary.db`, `RP_ID=sanctuaryvoice.com` and a new
   `COOKIE_SECRET`. Variables of the old app can stay; this app ignores names it
   does not know. Check the ones with the same name (for example a LiveKit or
   Gemini key) hold the values you mean.
4. **Change the commands** in the production service's settings: build command
   `npm ci --include=dev && npm run build:client`, start command `npm start`,
   health check path `/health`.
5. **Turn auto-deploy off** for production. Then a fast-forward of `main` never
   restarts production by surprise; you deploy by hand when no service is
   running.
6. **Put the data in place** (only if you did step 1): copy `handover.db` to the
   production disk as `/var/data/sanctuary.db` before the first start of the new
   app, with the production service suspended or not yet switched.
7. **Check the branch** of the production service is `main` and deploy.
8. **Check**: `https://<production address>/health` answers `ok` with all three
   features `true`; sign in at `/team`; open the church's address on a phone;
   run the "before" part of `TEST-PLAN.md`.
9. **Afterwards**:
   - Print the QR sheet from production (Team → the start screen).
   - Worship app: its connection to Sanctuary Voice must point at the production
     address. Pair again if you started fresh.
   - Android app: set the repository variable `SV_APP_URL` to the production
     address and build again (same signing key, so it installs as an update);
     set `ANDROID_APP_FINGERPRINTS` and `ANDROID_APK_URL` on production.
   - Suspend the test service `sanctuary-voice-next` once production has carried
     a real service. Its disk keeps its data while suspended.

### Going back

Switch the production service's branch to `archive/main-old-app-2026-12` (the
old app; `main` no longer holds it), restore the old build command, start
command and health check path, and deploy. The disk and
the new variables can stay; the old app does not use them.

### Things to know

- If production is itself managed by a Blueprint from another branch, that
  Blueprint may put the old settings back on its next sync. Check the service's
  page for a Blueprint label before Part B, and if there is one, change the
  settings there as well or turn its sync off.
- The service's region cannot be changed. `render.yaml` asks for Frankfurt for
  the new test service; production stays where it is.
- A deploy closes every open connection. Phones and the operator screen
  reconnect by themselves, but a running translation is stopped and must be
  started again. Never deploy during a service (`OPERATIONS.md`).

## The Android app

The app is built by GitHub, not by Render (`.github/workflows/android-apk.yml`).

1. Make a signing key once, on your own computer, and keep it safe; the same key
   must sign every later version:

   ```bash
   keytool -genkeypair -v -keystore sanctuary-voice.jks -alias sanctuary-voice -keyalg RSA -keysize 4096 -validity 10000
   ```

2. In the repository's Settings → Secrets and variables → Actions add the four
   secrets `ANDROID_KEYSTORE_BASE64` (the output of
   `base64 -w0 sanctuary-voice.jks`), `ANDROID_KEYSTORE_PASSWORD`,
   `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
3. Start a build by pushing a tag: `git tag app-v1 && git push origin app-v1`.
   (The "Run workflow" button appears only once the workflow file is on the
   repository's default branch.)
4. From the finished run download the artifact `sanctuary-voice-android` and
   copy the certificate fingerprint from the run's summary.
5. Host the APK at an https address of your choice and set `ANDROID_APK_URL` and
   `ANDROID_APP_FINGERPRINTS` on the service.

What Google currently requires of apps installed outside its store is in
`PROGRESS.md` (stage 7).


## The team's own address (TEAM_ORIGIN)

Since 2026-12-16 the team app can live at the root of its own host instead of
`<PUBLIC_BASE_URL>/team`. In production that host is
`https://app.sanctuaryvoice.com`, already attached to the production service as
a custom domain. To switch it on, set **one variable** on the production
service (Render → the service → Environment):

    TEAM_ORIGIN=https://app.sanctuaryvoice.com

and let it redeploy. Leave `PUBLIC_BASE_URL=https://sanctuaryvoice.com` and
`RP_ID=sanctuaryvoice.com` as they are: passkeys belong to
`sanctuaryvoice.com`, so the passkeys the team already has sign in on the new
host too. `render.yaml` does not set `TEAM_ORIGIN` (it is set by hand, like the
other values only the owner has); a test service without the subdomain leaves
it blank and keeps `/team`.

What changes when it is set (details in `HANDOFF.md`, section 18):

| Address | Answer |
|---------|--------|
| `https://app.sanctuaryvoice.com/` | the team app, Live tab |
| `…/members`, `…/glossary`, `…/settings`, `…/qr`, `…/invite?token=…`, `…/reset?token=…` | the team pages |
| `https://sanctuaryvoice.com/team…` | 301 to the same page on `app.sanctuaryvoice.com`, path and query kept |
| `https://app.sanctuaryvoice.com/team…` | 301 to the same page without `/team` |
| any other page on `app.sanctuaryvoice.com` (a church, a line-out page) | 301 to the same address on `sanctuaryvoice.com` |
| `/api/…`, `/socket.io/…`, `/health`, the app's files | served on both hosts as before |

The front page, the church pages for listeners, the line-out pages and the
worship app's bridge stay on `sanctuaryvoice.com`. Everyone on the team signs in
once more on the new host (the sign-in cookie belongs to one host); a passkey
does it in one tap.

## Sign-in with the church account (single sign-on)

Since 2026-12-16 the team can sign in with the church's one account at
`https://cont.sanctuaryvoice.com` (the account service, an OpenID Connect
provider). Listeners are not affected. It is **off** until the three settings
below are set; until then the team signs in exactly as before. It needs the
team's own address first (`TEAM_ORIGIN=https://app.sanctuaryvoice.com`, the
section above): every address below is on that host.

**1. Bring the team over (before switching).** On the production service
(Render → the service → Shell):

    npm run export-accounts -- --out team.json

It writes every active team member of every church as
`{ "email", "name", "app": "voice", "church": "<church slug>", "churchName", "role" }`
(`--church <slug>` for one church; `--app <id>` if the app id is not `voice`).
Import that file at the account service: Administration → Import (check first,
then import), or on its own server `npm run cli -- import team.json` (dry run)
and again with `--apply`. Everyone gets Sanctuary Voice in their church there;
new people are invited from its Invitations page.

**2. Add the app in the account service** (Administration → Apps → Add an app):

| Field | Value |
|-------|-------|
| Identifier (client id) | `voice` |
| Name | `Sanctuary Voice` |
| Home address | `https://app.sanctuaryvoice.com` (exactly, no `/` at the end) |
| Redirect addresses | `https://app.sanctuaryvoice.com/auth/callback` |
| Addresses after sign-out | `https://app.sanctuaryvoice.com` |
| Back-channel logout address | `https://app.sanctuaryvoice.com/auth/backchannel-logout` |
| Start sign-in address (optional) | `https://app.sanctuaryvoice.com/auth/login` |
| The app is given per church | yes |
| How the app proves who it is | Secret (server apps) |

Saving shows the **secret once**: copy it straight into Render (step 3).

**3. Set on the production service** (Render → Environment), then redeploy:

    ACCOUNT_ISSUER=https://cont.sanctuaryvoice.com
    ACCOUNT_CLIENT_ID=voice
    ACCOUNT_CLIENT_SECRET=<the secret from step 2>

The team sign-in page then shows **"Intră cu contul bisericii"** first, and
the passkey and password under it ("sau ca până acum").

**3b. Roles from the church account (ROLES-SIMPLE, optional):** once the
account service has the roles (its PRs 7 and 14), set `ROLES_FROM_ACCOUNT=true`.
From the next account sign-in, everyone who signs in with the church account gets
the role set there: Owner → Owner, the Translation tick → Operator, anyone else →
Member (looks; TEAM-ROLES, `HANDOFF.md` section 22). Echipă then shows those roles with "Schimbă în contul
bisericii" instead of the role buttons. Sessions opened before the setting was
turned on keep today's role until that person signs in again (their token was
issued without the roles). Remove it (or `false`) to go back to setting roles here.

**4. Later, when everyone signs in with the account:** set `LOCAL_SIGNIN=false`.
The passkey, password and reset routes then refuse and the sign-in page shows
only the account button. Set it back to `true` (or remove it) to bring them back.
While `LOCAL_SIGNIN` is on, the owner is never locked out: when the account
service cannot be reached, the page says so and offers the old sign-in.

How it behaves (details in `HANDOFF.md`, section 19): the first account sign-in
links the team member with the same email (their role stays); a person no team
member matches, whom the account service gave Sanctuary Voice in a church this
app knows, is **added to the team as Member** (internally `guest`: may look, not change anything; section 21; the owners see a notice of the
new people, with a way to set their role; no email is sent; section 20 of
`HANDOFF.md`), so people are added only at the account service; no confirmed
email, no church in the token or a church key this app does not know gets a
"no access" page; the access is re-read in the background about
every 45 minutes (the live service and the microphone never stop for it);
"Ieși din cont" also ends the account session, and signing out anywhere else
ends the team session here (back-channel logout). `render.yaml` does not set
these values: they are set by hand, like the other secrets.
