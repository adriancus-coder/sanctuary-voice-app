/**
 * Schema migrations. Each migration has a monotonically increasing `version`
 * and an `up` that runs inside a transaction. The runner reads and writes
 * `PRAGMA user_version` so the same database can be opened repeatedly and only
 * the outstanding migrations run; applying the whole list to a fresh database
 * builds the current schema.
 *
 * Every row that belongs to a church carries `church_id` from the very first
 * migration — the app is multi-church from commit one.
 *
 * Later stages append migrations to the end of this list; they never edit a
 * migration that has shipped.
 */
import type { Database } from 'better-sqlite3';

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly up: (db: Database) => void;
  /**
   * The migration rebuilds a table that others point at (SQLite cannot change
   * a CHECK in place). Foreign keys are switched off around it, as SQLite's
   * own procedure for this says, so dropping the old table does not cascade,
   * and every reference is checked before they are switched on again.
   */
  readonly rebuildsTables?: boolean;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'church',
    up: (db) => {
      db.exec(`
        CREATE TABLE church (
          id          TEXT PRIMARY KEY,
          slug        TEXT NOT NULL UNIQUE,
          name        TEXT NOT NULL,
          created_at  TEXT NOT NULL,
          updated_at  TEXT NOT NULL
        ) STRICT;
      `);
    },
  },
  {
    version: 2,
    name: 'accounts',
    up: (db) => {
      db.exec(`
        -- Team members. Listeners never have an account; only the team does.
        CREATE TABLE account (
          id            TEXT PRIMARY KEY,
          church_id     TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          email         TEXT NOT NULL,
          email_lower   TEXT NOT NULL UNIQUE,
          display_name  TEXT NOT NULL,
          role          TEXT NOT NULL CHECK (role IN ('owner', 'operator')),
          password_hash TEXT,
          created_at    TEXT NOT NULL,
          updated_at    TEXT NOT NULL,
          disabled_at   TEXT
        ) STRICT;
        CREATE INDEX idx_account_church ON account(church_id);

        -- WebAuthn passkeys. Several per account, each named and removable.
        CREATE TABLE passkey (
          id            TEXT PRIMARY KEY,
          account_id    TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
          credential_id TEXT NOT NULL UNIQUE,
          public_key    BLOB NOT NULL,
          counter       INTEGER NOT NULL,
          transports    TEXT,
          device_type   TEXT,
          backed_up     INTEGER NOT NULL DEFAULT 0,
          name          TEXT NOT NULL,
          created_at    TEXT NOT NULL,
          last_used_at  TEXT
        ) STRICT;
        CREATE INDEX idx_passkey_account ON passkey(account_id);

        -- Short, revocable sessions. Only the SHA-256 of the token is stored.
        CREATE TABLE session (
          id           TEXT PRIMARY KEY,
          account_id   TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
          token_hash   TEXT NOT NULL UNIQUE,
          created_at   TEXT NOT NULL,
          expires_at   TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          user_agent   TEXT,
          ip           TEXT,
          revoked_at   TEXT
        ) STRICT;
        CREATE INDEX idx_session_account ON session(account_id);

        -- Email invitations. No self-signup: an account is born from one of these
        -- or from the very first run.
        CREATE TABLE invitation (
          id          TEXT PRIMARY KEY,
          church_id   TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          email       TEXT NOT NULL,
          email_lower TEXT NOT NULL,
          role        TEXT NOT NULL CHECK (role IN ('owner', 'operator')),
          token_hash  TEXT NOT NULL UNIQUE,
          invited_by  TEXT REFERENCES account(id) ON DELETE SET NULL,
          created_at  TEXT NOT NULL,
          expires_at  TEXT NOT NULL,
          accepted_at TEXT
        ) STRICT;
        CREATE INDEX idx_invitation_church ON invitation(church_id);
        -- At most one pending invitation per email per church.
        CREATE UNIQUE INDEX idx_invitation_pending ON invitation(church_id, email_lower) WHERE accepted_at IS NULL;

        CREATE TABLE password_reset (
          id         TEXT PRIMARY KEY,
          account_id TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          used_at    TEXT
        ) STRICT;

        -- Transient WebAuthn challenges, referenced by an id kept in a cookie.
        CREATE TABLE webauthn_challenge (
          id         TEXT PRIMARY KEY,
          kind       TEXT NOT NULL CHECK (kind IN ('register', 'authenticate')),
          account_id TEXT REFERENCES account(id) ON DELETE CASCADE,
          challenge  TEXT NOT NULL,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL
        ) STRICT;
      `);
    },
  },
  {
    version: 3,
    name: 'listener',
    up: (db) => {
      db.exec(`
        -- The target languages a church offers listeners (screen 1's buttons).
        -- Ordered by position; native_name overrides the built-in label when set.
        CREATE TABLE church_language (
          church_id   TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          code        TEXT NOT NULL,
          native_name TEXT,
          position    INTEGER NOT NULL,
          created_at  TEXT NOT NULL,
          PRIMARY KEY (church_id, code)
        ) STRICT;
        CREATE INDEX idx_church_language_church ON church_language(church_id);

        -- Per-church live settings. One row per church; absent means defaults.
        CREATE TABLE church_settings (
          church_id      TEXT PRIMARY KEY REFERENCES church(id) ON DELETE CASCADE,
          voice_name     TEXT,
          listener_limit INTEGER,
          updated_at     TEXT NOT NULL
        ) STRICT;

        -- Reviewed interface strings for languages generated from English for a
        -- church (the owner edits these in settings). The built-in ro/nb/en/ru
        -- catalogs are code, not rows; only generated or overridden strings live
        -- here. reviewed = 0 until the owner has confirmed the machine draft.
        CREATE TABLE interface_string (
          church_id  TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          lang       TEXT NOT NULL,
          key        TEXT NOT NULL,
          value      TEXT NOT NULL,
          reviewed   INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (church_id, lang, key)
        ) STRICT;
        CREATE INDEX idx_interface_string_lang ON interface_string(church_id, lang);
      `);
    },
  },
  {
    version: 4,
    name: 'operator',
    up: (db) => {
      db.exec(`
        -- Devices an operator has blocked from listening, by their short code.
        CREATE TABLE blocked_device (
          church_id  TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          code       TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (church_id, code)
        ) STRICT;

        -- One row per device code per church: its history across services.
        CREATE TABLE device_history (
          church_id     TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          code          TEXT NOT NULL,
          name          TEXT,
          last_language TEXT,
          first_seen_at TEXT NOT NULL,
          last_seen_at  TEXT NOT NULL,
          services      INTEGER NOT NULL DEFAULT 1,
          PRIMARY KEY (church_id, code)
        ) STRICT;

        -- A church's own quick-signal list (overrides the built-in defaults when
        -- present). translations is a JSON object { lang: text }.
        CREATE TABLE church_signal (
          church_id    TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          id           TEXT NOT NULL,
          position     INTEGER NOT NULL,
          translations TEXT NOT NULL,
          created_at   TEXT NOT NULL,
          PRIMARY KEY (church_id, id)
        ) STRICT;
      `);
    },
  },
  {
    version: 5,
    name: 'signal_cue',
    up: (db) => {
      db.exec(`
        -- A quick signal prepared in advance for one language: its text (built in,
        -- or translated from the signal's source text) and its synthesized voice
        -- cue. source_hash ties the row to the source text it was made from, so an
        -- edited signal is prepared again. The cue is a synthesized fixed phrase,
        -- not a recording of anyone.
        CREATE TABLE signal_cue (
          church_id   TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          signal_id   TEXT NOT NULL,
          language    TEXT NOT NULL,
          source_hash TEXT NOT NULL,
          text        TEXT NOT NULL,
          wav         BLOB,
          duration_ms INTEGER NOT NULL DEFAULT 0,
          created_at  TEXT NOT NULL,
          PRIMARY KEY (church_id, signal_id, language)
        ) STRICT;
      `);
    },
  },
  {
    version: 6,
    name: 'listener_diagnostic',
    up: (db) => {
      db.exec(`
        -- One row each time a listener's phone disconnects: what the operator
        -- could see about it during that visit. This is the per-device history
        -- across services. Rows older than 30 days are deleted (see
        -- DiagnosticStore.prune); no audio and no translated text is here.
        CREATE TABLE listener_diagnostic (
          id              TEXT PRIMARY KEY,
          church_id       TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          code            TEXT NOT NULL,
          connected_at    TEXT NOT NULL,
          disconnected_at TEXT NOT NULL,
          language        TEXT,
          device          TEXT,
          status          TEXT NOT NULL,
          problem         INTEGER NOT NULL DEFAULT 0,
          weak            INTEGER NOT NULL DEFAULT 0,
          delay_samples   INTEGER NOT NULL DEFAULT 0,
          avg_delivery_ms INTEGER,
          max_delivery_ms INTEGER
        ) STRICT;
        CREATE INDEX listener_diagnostic_device ON listener_diagnostic (church_id, code, disconnected_at);
        CREATE INDEX listener_diagnostic_age ON listener_diagnostic (disconnected_at);
      `);
    },
  },
  {
    version: 7,
    name: 'worship_bridge',
    up: (db) => {
      db.exec(`
        -- The bridge to the church's worship app. Only hashes of codes and tokens
        -- are kept, never the values. No song text and no translated text is
        -- stored here (songs are translated in memory for the service only).

        -- A short code the team reads out or types into the worship app: 'pair'
        -- pairs the church once, 'connect' connects one event without pairing.
        CREATE TABLE bridge_code (
          code_hash  TEXT PRIMARY KEY,
          church_id  TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          kind       TEXT NOT NULL,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          used_at    TEXT
        ) STRICT;

        -- A worship-app church paired with this church (long-lived, revocable).
        CREATE TABLE bridge_pairing (
          id           TEXT PRIMARY KEY,
          church_id    TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          token_hash   TEXT NOT NULL UNIQUE,
          worship_name TEXT NOT NULL,
          created_at   TEXT NOT NULL,
          last_seen_at TEXT,
          revoked_at   TEXT
        ) STRICT;
        CREATE INDEX bridge_pairing_church ON bridge_pairing (church_id);

        -- One worship event's connection (about 12 hours, revocable from either side).
        CREATE TABLE bridge_token (
          id           TEXT PRIMARY KEY,
          church_id    TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          pairing_id   TEXT REFERENCES bridge_pairing(id) ON DELETE SET NULL,
          token_hash   TEXT NOT NULL UNIQUE,
          event_name   TEXT NOT NULL,
          created_at   TEXT NOT NULL,
          expires_at   TEXT NOT NULL,
          last_seen_at TEXT,
          revoked_at   TEXT
        ) STRICT;
        CREATE INDEX bridge_token_church ON bridge_token (church_id);

        -- Whether live translation text is also sent to the worship app's
        -- translation screens (which keeps every language translating while it
        -- is connected).
        ALTER TABLE church_settings ADD COLUMN bridge_text INTEGER NOT NULL DEFAULT 1;
      `);
    },
  },
  {
    version: 8,
    name: 'line_out_key',
    up: (db) => {
      db.exec(`
        -- The key inside the church's line-out links (the page a sound desk
        -- opens to feed the mixer). A share link, so it is kept as it is; the
        -- owner can replace it, which ends the old links.
        ALTER TABLE church_settings ADD COLUMN line_out_key TEXT;
      `);
    },
  },
  {
    version: 9,
    name: 'require_headphones',
    up: (db) => {
      db.exec(`
        -- "Cere căști pentru ascultare": the installed app plays translated
        -- sound only with headphones connected. On unless the church turns it off.
        ALTER TABLE church_settings ADD COLUMN require_headphones INTEGER NOT NULL DEFAULT 1;
      `);
    },
  },
  {
    version: 10,
    name: 'pause_at_songs',
    up: (db) => {
      db.exec(`
        -- The speech translation pauses while the worship app has a song on
        -- screen, and resumes a few seconds after. On unless the church turns it off.
        ALTER TABLE church_settings ADD COLUMN pause_at_songs INTEGER NOT NULL DEFAULT 1;
      `);
    },
  },
  {
    version: 11,
    name: 'speaker_languages',
    up: (db) => {
      db.exec(`
        -- The languages the church's speakers use, the usual one first, comma
        -- separated ("ro,nb"). NULL means the built-in default.
        ALTER TABLE church_settings ADD COLUMN speaker_languages TEXT;
      `);
    },
  },
  {
    version: 12,
    name: 'glossary',
    up: (db) => {
      db.exec(`
        -- The church's glossary: one row per concept (a biblical name, a
        -- theological or liturgical term, an expression of the church), with its
        -- agreed form in each language as JSON {"ro": "Duhul Sfânt", "en": …}.
        -- Fed to every translation prompt so the terms come out the same way.
        CREATE TABLE glossary_entry (
          id          TEXT PRIMARY KEY,
          church_id   TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          forms       TEXT NOT NULL,
          note        TEXT,
          created_at  TEXT NOT NULL,
          updated_at  TEXT NOT NULL
        ) STRICT;
        CREATE INDEX glossary_entry_church ON glossary_entry(church_id, created_at);
      `);
    },
  },
  {
    version: 13,
    name: 'show_flags',
    up: (db) => {
      db.exec(`
        -- "Arată steaguri la limbi": a small flag beside each language on the
        -- listener, line-out and team screens. On unless the church turns it off.
        ALTER TABLE church_settings ADD COLUMN show_flags INTEGER NOT NULL DEFAULT 1;
      `);
    },
  },
  {
    version: 14,
    name: 'text_usage',
    up: (db) => {
      db.exec(`
        -- Requests to the text model per day (Pacific time, when Google's daily quota resets).
        CREATE TABLE text_usage (
          day       TEXT PRIMARY KEY,
          requests  INTEGER NOT NULL
        ) STRICT;
      `);
    },
  },
  {
    version: 15,
    name: 'song_translation',
    up: (db) => {
      db.exec(`
        -- Song lyrics translated for the listeners, kept so a song sung again
        -- costs no request. The lyrics are the church's own content: stored
        -- with the church and deleted with it. Kept by the source text's
        -- SHA-256, the two languages, the model and the glossary terms used
        -- (a hash of the terms that occur in the text; '' for none), so a
        -- glossary change makes only the entries it touches stale.
        CREATE TABLE song_translation (
          church_id    TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          kind         TEXT NOT NULL CHECK (kind IN ('title', 'label', 'section')),
          text_hash    TEXT NOT NULL,
          source_lang  TEXT NOT NULL,
          target_lang  TEXT NOT NULL,
          model        TEXT NOT NULL,
          glossary     TEXT NOT NULL,
          translation  TEXT NOT NULL,
          created_at   TEXT NOT NULL,
          used_at      TEXT NOT NULL,
          PRIMARY KEY (church_id, kind, text_hash, source_lang, target_lang, model, glossary)
        ) STRICT;
        -- The language the church's songs are sung in, as the worship app last said.
        CREATE TABLE song_language (
          church_id  TEXT PRIMARY KEY REFERENCES church(id) ON DELETE CASCADE,
          lang       TEXT NOT NULL,
          updated_at TEXT NOT NULL
        ) STRICT;
      `);
    },
  },
  {
    version: 16,
    name: 'song_original',
    up: (db) => {
      db.exec(`
        -- "Sunetul original la cântări": while a song is on, listeners may also
        -- hear the operator's own sound (the mixer's music and singing) under
        -- the song voice. Off by default: streaming songs may need a licence.
        ALTER TABLE church_settings ADD COLUMN song_original INTEGER NOT NULL DEFAULT 0;
      `);
    },
  },
  {
    version: 17,
    name: 'account_sign_in',
    up: (db) => {
      db.exec(`
        -- Sign-in with the church account (cont.sanctuaryvoice.com). A team
        -- member is linked once to the account service's person (\`sub\`); after
        -- that the email is never used to find them again.
        ALTER TABLE account ADD COLUMN account_sub TEXT;
        CREATE UNIQUE INDEX idx_account_sub ON account(account_sub) WHERE account_sub IS NOT NULL;

        -- A session started through the account service remembers who it is
        -- there (sub, the provider's session id), the ID token for the sign-out
        -- and the newest refresh token, so the access is re-read in the
        -- background and a sign-out elsewhere ends it (back-channel logout).
        ALTER TABLE session ADD COLUMN account_sub TEXT;
        ALTER TABLE session ADD COLUMN account_sid TEXT;
        ALTER TABLE session ADD COLUMN id_token TEXT;
        ALTER TABLE session ADD COLUMN refresh_token TEXT;
        ALTER TABLE session ADD COLUMN refreshed_at TEXT;
        CREATE INDEX idx_session_account_sub ON session(account_sub) WHERE account_sub IS NOT NULL;
      `);
    },
  },
  {
    version: 18,
    name: 'account_autocreate',
    up: (db) => {
      db.exec(`
        -- A team member made at their first church-account sign-in (the
        -- account service gave them the app in this church). The owners see
        -- them as "new" until an owner has looked (or set their role).
        ALTER TABLE account ADD COLUMN joined_via_account_at TEXT;
        ALTER TABLE account ADD COLUMN newcomer_seen_at TEXT;
      `);
    },
  },
  {
    version: 19,
    name: 'role_guest',
    rebuildsTables: true,
    up: (db) => {
      db.exec(`
        -- A third team role, "guest" (Oaspete): may look, may not change
        -- anything. People made at their first church-account sign-in start
        -- as guests. The role's CHECK is rebuilt; every row and index is kept.
        CREATE TABLE account_new (
          id                    TEXT PRIMARY KEY,
          church_id             TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          email                 TEXT NOT NULL,
          email_lower           TEXT NOT NULL UNIQUE,
          display_name          TEXT NOT NULL,
          role                  TEXT NOT NULL CHECK (role IN ('owner', 'operator', 'guest')),
          password_hash         TEXT,
          created_at            TEXT NOT NULL,
          updated_at            TEXT NOT NULL,
          disabled_at           TEXT,
          account_sub           TEXT,
          joined_via_account_at TEXT,
          newcomer_seen_at      TEXT
        ) STRICT;
        INSERT INTO account_new (id, church_id, email, email_lower, display_name, role, password_hash, created_at, updated_at,
                                 disabled_at, account_sub, joined_via_account_at, newcomer_seen_at)
          SELECT id, church_id, email, email_lower, display_name, role, password_hash, created_at, updated_at,
                 disabled_at, account_sub, joined_via_account_at, newcomer_seen_at FROM account;
        DROP TABLE account;
        ALTER TABLE account_new RENAME TO account;
        CREATE INDEX idx_account_church ON account(church_id);
        CREATE UNIQUE INDEX idx_account_sub ON account(account_sub) WHERE account_sub IS NOT NULL;
      `);
    },
  },
  {
    version: 20,
    name: 'roles_from_account',
    up: (db) => {
      db.exec(`
        -- ROLES-SIMPLE: when the church account would take the owner role from
        -- a church's last owner, the owner role is kept here; these say which
        -- role the account asked for and since when, so the owners are told.
        ALTER TABLE account ADD COLUMN role_kept_wanted TEXT;
        ALTER TABLE account ADD COLUMN role_kept_at TEXT;
      `);
    },
  },
  {
    version: 21,
    name: 'demo_church',
    up: (db) => {
      db.exec(`
        -- DEMO-CHURCH: from the church account's claim church_info. demo_until is
        -- the demo's last day (YYYY-MM-DD, it ends at midnight Europe/Oslo).
        -- live_minutes_per_day: the daily limit of live translation, NULL = none.
        -- A church without a row is not a demo: every existing church stays as it is.
        CREATE TABLE church_demo (
          church_id            TEXT PRIMARY KEY REFERENCES church(id) ON DELETE CASCADE,
          demo_until           TEXT NOT NULL,
          live_minutes_per_day INTEGER
        ) STRICT;
        -- Seconds the live translation ran per church and day (Europe/Oslo).
        CREATE TABLE live_usage (
          church_id TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          day       TEXT NOT NULL,
          seconds   INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (church_id, day)
        ) STRICT;
      `);
    },
  },
  {
    version: 22,
    name: 'live_events',
    up: (db) => {
      db.exec(`
        -- LIVE-STATUS: what happened in a church's live translation (start, stop,
        -- microphone, LiveKit, each language's engine, songs, limits), for the
        -- operator's status card. The last 500 per church, for 7 days
        -- (live/event-log.ts). No audio, no transcript, no secrets: a kind, a
        -- code and a short technical detail.
        CREATE TABLE live_event (
          id        INTEGER PRIMARY KEY AUTOINCREMENT,
          church_id TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          at_ms     INTEGER NOT NULL,
          lang      TEXT,
          kind      TEXT NOT NULL,
          code      TEXT,
          detail    TEXT,
          ms        INTEGER
        ) STRICT;
        CREATE INDEX live_event_church ON live_event (church_id, id);
        CREATE INDEX live_event_at ON live_event (at_ms);
      `);
    },
  },
  {
    // GEMINI-SAVE: one stream per language, in the voice the team chose (null = the speaker's own).
    version: 23,
    name: 'language_voice',
    up: (db) => {
      db.exec('ALTER TABLE church_language ADD COLUMN voice TEXT');
    },
  },
  {
    // GEMINI-SAVE: what the live translation uses, and what the owner says it costs.
    version: 24,
    name: 'engine_usage',
    up: (db) => {
      db.exec(`
        -- Audio sent to the engine per church, day (Europe/Oslo) and language, in ms.
        CREATE TABLE engine_usage (
          church_id TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          day       TEXT NOT NULL,
          language  TEXT NOT NULL,
          ms        INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (church_id, day, language)
        ) STRICT;
        -- USD per engine-minute, for the estimate; NULL = no estimate.
        ALTER TABLE church_settings ADD COLUMN engine_minute_price REAL;
        -- Engine-minutes a month the owner wants to be warned about; NULL = no warning.
        ALTER TABLE church_settings ADD COLUMN engine_minutes_warning INTEGER;
      `);
    },
  },
  {
    // SILENCE-GENTLE: how much the church saves on silence.
    version: 25,
    name: 'silence_mode',
    up: (db) => {
      db.exec("ALTER TABLE church_settings ADD COLUMN silence_mode TEXT NOT NULL DEFAULT 'light' CHECK (silence_mode IN ('off', 'light', 'normal'))");
    },
  },
  {
    // CHURCH-ICON: which drawn icon set the participant app has on the home screen; NULL = the usual mark.
    version: 26,
    name: 'church_app_icon',
    up: (db) => {
      db.exec(`
        ALTER TABLE church ADD COLUMN app_icon TEXT;
        -- The owner asked for "BPMS translate" on their own church's icon only: its address on
        -- the main site, or the name their phone shows (perhaps from the test server).
        UPDATE church SET app_icon = 'bpms' WHERE slug = 'maranata-stavanger' OR name LIKE 'Maranata-Over%';
      `);
    },
  },
  {
    // NEXT-PROGRAM: the church's coming programs as its worship app sent them (JSON: name, date,
    // time), shown on the participant page. They live and end with the pairing.
    version: 27,
    name: 'bridge_programs',
    up: (db) => {
      db.exec('ALTER TABLE bridge_pairing ADD COLUMN programs TEXT');
    },
  },
  {
    // NEXT-START-NOTICE: the phones that asked to be told when the church's translation starts.
    version: 28,
    name: 'start_notice',
    up: (db) => {
      db.exec(`
        -- A phone's push address (made by its browser), with the language to write in.
        CREATE TABLE push_subscription (
          church_id   TEXT NOT NULL REFERENCES church(id) ON DELETE CASCADE,
          endpoint    TEXT NOT NULL,
          p256dh      TEXT NOT NULL,
          auth        TEXT NOT NULL,
          language    TEXT NOT NULL,
          device_code TEXT,
          created_at  TEXT NOT NULL,
          PRIMARY KEY (church_id, endpoint)
        ) STRICT;
        -- When the church's last announced event started or stopped (ms).
        CREATE TABLE push_notice (
          church_id TEXT PRIMARY KEY REFERENCES church(id) ON DELETE CASCADE,
          last_at   INTEGER NOT NULL
        ) STRICT;
        -- This server's key pair for the push services: one row, made when first needed.
        CREATE TABLE push_key (
          id          INTEGER PRIMARY KEY CHECK (id = 1),
          public_key  TEXT NOT NULL,
          private_key TEXT NOT NULL
        ) STRICT;
      `);
    },
  },
];

/** Highest version defined. The database is "current" when user_version equals this. */
export function latestVersion(migrations: readonly Migration[] = MIGRATIONS): number {
  return migrations.reduce((max, m) => Math.max(max, m.version), 0);
}

export interface MigrationResult {
  readonly from: number;
  readonly to: number;
  readonly applied: readonly string[];
}

/**
 * Applies every migration whose version is greater than the database's current
 * `user_version`, in order, each in its own transaction, then bumps the version.
 * Returns which migrations ran. Idempotent: a second call applies nothing.
 */
export function migrate(db: Database, migrations: readonly Migration[] = MIGRATIONS): MigrationResult {
  const ordered = [...migrations].sort((a, b) => a.version - b.version);
  for (let i = 0; i < ordered.length; i++) {
    const expected = i + 1;
    const got = ordered[i]?.version;
    if (got !== expected) {
      throw new Error(`Migrations must be numbered 1..n with no gaps; expected ${String(expected)} but found ${String(got)}.`);
    }
  }
  const row = db.pragma('user_version', { simple: true }) as number;
  const from = typeof row === 'number' ? row : 0;
  const applied: string[] = [];
  for (const m of ordered) {
    if (m.version <= from) continue;
    const run = db.transaction(() => {
      m.up(db);
    });
    if (m.rebuildsTables === true) {
      const wasOn = db.pragma('foreign_keys', { simple: true }) === 1;
      db.pragma('foreign_keys = OFF');
      try {
        run();
        const broken = db.pragma('foreign_key_check') as unknown[];
        if (broken.length > 0) throw new Error(`Migration ${String(m.version)} left ${String(broken.length)} broken references.`);
      } finally {
        if (wasOn) db.pragma('foreign_keys = ON');
      }
    } else {
      run();
    }
    db.pragma(`user_version = ${String(m.version)}`);
    applied.push(`${String(m.version)}:${m.name}`);
  }
  return { from, to: latestVersion(ordered), applied };
}
