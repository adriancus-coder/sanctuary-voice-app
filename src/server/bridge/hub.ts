/**
 * The live side of the bridge: the Socket.IO `/bridge` namespace the worship
 * app's server connects to (its token in the handshake), and the link between
 * that socket and this church's live service.
 *
 * Worship app → here: `setlist.sections`, `song.current`, `song.clear`, and
 * `screen.language` ({ lang } or { lang: null }): the language its translation
 * screen shows, which songs are then translated into even with nobody
 * listening in it.
 * Here → worship app: `bridge.ready`, `translation.partial`, `translation.final`
 * — the live speech translation, and during a song the translated section, per
 * target language.
 *
 * A connected worship app counts as a consumer of every event language (its
 * translation screens may show any of them), unless the church switched that
 * off; then it still receives translated songs but no speech text.
 */
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { Server as Engine } from 'engine.io';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import type { Logger } from '../logger.ts';
import type { LiveServiceRegistry } from '../live/registry.ts';
import type { BridgeStore } from './store.ts';
import type { SongService } from './songs.ts';
import type { SongPause } from '../live/song-pause.ts';

const sectionSchema = z.object({
  hash: z.string().min(8).max(128),
  text: z.string().min(1).max(8000),
  title: z.string().max(300).default(''),
  label: z.string().max(120).default(''),
});
const setlistSchema = z.array(sectionSchema).max(600);
const screenSchema = z.object({ lang: z.string().regex(/^[a-zA-Z-]{2,8}$/).nullable() });
const currentSchema = sectionSchema.extend({
  lang: z.string().regex(/^[a-zA-Z-]{2,8}$/),
  nextLabel: z.string().max(120).optional(),
  nextHash: z.string().min(8).max(128).optional(),
});

interface SocketData {
  churchId: string;
  connectionId: string;
  /** The languages this socket is registered as a consumer of. */
  consuming: string[];
}
/** What this server sends to the worship app. */
interface ToWorship {
  'bridge.ready': (payload: { svEventId: string; targetLanguages: string[] }) => void;
  'translation.partial': (payload: { entryId: string; partial: true; translations: Record<string, string> }) => void;
  'translation.final': (payload: { id: string; translations: Record<string, string> }) => void;
}
/** What the worship app sends here; payloads are checked before use. */
interface FromWorship {
  'setlist.sections': (payload: unknown) => void;
  'song.current': (payload: unknown) => void;
  'song.clear': () => void;
  'screen.language': (payload: unknown) => void;
}
type NoEvents = Record<string, never>;
type BridgeSocket = Socket<FromWorship, ToWorship, NoEvents, SocketData>;
type BridgeServer = Server<FromWorship, ToWorship, NoEvents, SocketData>;

export interface BridgeHubDeps {
  readonly store: BridgeStore;
  readonly songs: SongService;
  readonly songPause: SongPause;
  readonly live: LiveServiceRegistry;
  readonly log: Logger;
  readonly languagesOf: (churchId: string) => string[];
  /** Whether this church sends speech text to the worship app (and so keeps every language translating). */
  readonly sendsText: (churchId: string) => boolean;
}

export class BridgeHub {
  readonly #d: BridgeHubDeps;
  #io: BridgeServer | null = null;
  #engine: Engine | null = null;
  readonly #sockets = new Map<string, Set<BridgeSocket>>();
  /** Per church: the last song section sent to the worship app, so it is sent once. */
  readonly #songSent = new Map<string, string>();

  constructor(deps: BridgeHubDeps) {
    this.#d = deps;
    deps.live.tap({
      onStarted: (churchId) => {
        this.#syncConsumers(churchId);
        // A setlist sent before the service: its translations were dropped when the last one ended.
        void deps.songs.relearn(churchId);
      },
      onStopped: (churchId) => {
        // The voices go with the service (translated lyrics stay on disk); consumers end with it.
        deps.songs.forgetTranslations(churchId);
        this.#songSent.delete(churchId);
        for (const socket of this.#sockets.get(churchId) ?? []) socket.data.consuming = [];
      },
      onText: (churchId, e) => {
        if (!this.#speechWanted(churchId)) return;
        this.#emitText(churchId, `${e.language}-${String(e.entry)}`, { [e.language]: e.text }, e.final);
      },
      onSourceText: (churchId, e) => {
        // A language equal to the speaker's is not translated: its screens get the speaker's own words.
        if (!this.#speechWanted(churchId)) return;
        const muted = deps.live
          .snapshot(churchId)
          .languages.filter((l) => l.muted)
          .map((l) => l.language);
        if (muted.length === 0) return;
        this.#emitText(churchId, `source-${String(e.entry)}`, Object.fromEntries(muted.map((l) => [l, e.text])), e.final);
      },
    });
  }

  /**
   * Opens the `/bridge` namespace. Socket.IO is not attached to the HTTP server
   * (Fastify's own websocket routes own its upgrades): the app hands the
   * `/socket.io/` upgrade requests to `handleUpgrade`. Websocket only, which is
   * what the worship app uses.
   */
  open(): void {
    const engine = new Engine({ transports: ['websocket'], maxHttpBufferSize: 2_000_000 });
    const io: BridgeServer = new Server({ serveClient: false });
    io.bind(engine);
    const nsp = io.of('/bridge');
    nsp.use((socket, next) => {
      const token: unknown = (socket.handshake.auth as Record<string, unknown>)['token'];
      const connection = typeof token === 'string' && token.length > 0 ? this.#d.store.connectionByToken(token) : undefined;
      if (!connection) {
        next(new Error('unauthorized'));
        return;
      }
      socket.data = { churchId: connection.churchId, connectionId: connection.id, consuming: [] };
      next();
    });
    nsp.on('connection', (socket) => {
      this.#onConnection(socket);
    });
    this.#io = io;
    this.#engine = engine;
  }

  /** A websocket upgrade request for `/socket.io/`, passed on by the app. */
  handleUpgrade(request: IncomingMessage, socket: Duplex): void {
    if (!this.#engine) {
      socket.destroy();
      return;
    }
    this.#engine.handleUpgrade(request, socket, Buffer.alloc(0));
  }

  async close(): Promise<void> {
    const io = this.#io;
    const engine = this.#engine;
    this.#io = null;
    this.#engine = null;
    if (io) io.of('/bridge').disconnectSockets(true);
    engine?.close();
    this.#sockets.clear();
    await Promise.resolve();
  }

  #group(churchId: string): Set<BridgeSocket> {
    let set = this.#sockets.get(churchId);
    if (!set) {
      set = new Set();
      this.#sockets.set(churchId, set);
    }
    return set;
  }

  #onConnection(socket: BridgeSocket): void {
    const { churchId, connectionId } = socket.data;
    this.#group(churchId).add(socket);
    this.#d.store.touchConnection(connectionId);
    this.#d.log.info('worship bridge connected', { churchId, connectionId });
    socket.emit('bridge.ready', this.readyPayload(churchId));
    this.#syncConsumers(churchId);

    /** A revoked or expired connection may still be open: stop listening to it. */
    const alive = (): boolean => {
      if (!this.#d.store.connection(connectionId)) {
        socket.disconnect(true);
        return false;
      }
      this.#d.store.touchConnection(connectionId);
      return true;
    };
    socket.on('setlist.sections', (payload) => {
      const sections = setlistSchema.safeParse(payload);
      if (!alive() || !sections.success) return;
      void this.#d.songs.learn(churchId, sections.data);
    });
    socket.on('song.current', (payload) => {
      const song = currentSchema.safeParse(payload);
      if (!alive() || !song.success) return;
      // The speech is paused for the song only once its lyrics reach the listeners: a section that
      // could not be translated (the daily quota is spent) leaves them the speech translation,
      // also when an earlier, translated section had paused it.
      void this.#d.songs.setCurrent(churchId, song.data).then(({ translated }) => {
        if (!translated) this.#d.songPause.songOff(churchId);
        else if (this.#d.songs.inSong(churchId)) this.#d.songPause.songOn(churchId);
        this.#emitSong(churchId);
      });
    });
    socket.on('screen.language', (payload) => {
      const screen = screenSchema.safeParse(payload);
      if (!alive() || !screen.success) return;
      void this.#d.songs.setScreenLanguage(churchId, screen.data.lang);
    });
    socket.on('song.clear', () => {
      if (!alive()) return;
      this.#d.songs.clear(churchId);
      this.#songSent.delete(churchId);
      this.#d.songPause.songOff(churchId);
    });

    socket.on('disconnect', () => {
      const group = this.#group(churchId);
      group.delete(socket);
      for (const lang of socket.data.consuming) this.#d.live.removeConsumer(churchId, lang, `bridge:${socket.id}`);
      socket.data.consuming = [];
      this.#d.log.info('worship bridge disconnected', { churchId, connectionId });
      if (group.size === 0) {
        this.#sockets.delete(churchId);
        this.#songSent.delete(churchId);
        // Nothing of the worship app's songs stays once it has left.
        this.#d.songs.forget(churchId);
        this.#d.songPause.songOff(churchId);
      }
    });
  }

  readyPayload(churchId: string): { svEventId: string; targetLanguages: string[] } {
    return { svEventId: churchId, targetLanguages: this.#d.languagesOf(churchId) };
  }

  /** Registers (or drops) each connected worship app as a consumer of the event languages. */
  #syncConsumers(churchId: string): void {
    const wanted = this.#d.sendsText(churchId) && this.#d.live.isRunning(churchId) ? this.#d.languagesOf(churchId) : [];
    for (const socket of this.#sockets.get(churchId) ?? []) {
      const id = `bridge:${socket.id}`;
      for (const lang of socket.data.consuming) if (!wanted.includes(lang)) this.#d.live.removeConsumer(churchId, lang, id);
      for (const lang of wanted) {
        if (socket.data.consuming.includes(lang)) continue;
        void this.#d.live.addConsumer(churchId, lang, id, 'worship').catch((err: unknown) => {
          this.#d.log.warn('worship bridge consumer failed', { churchId, lang, error: String(err) });
        });
      }
      socket.data.consuming = [...wanted];
    }
  }

  #speechWanted(churchId: string): boolean {
    // During a song the worship app shows the translated section, not the engine's attempt at the singing.
    return this.#sockets.has(churchId) && this.#d.sendsText(churchId) && !this.#d.songs.inSong(churchId);
  }

  #emitText(churchId: string, id: string, translations: Record<string, string>, final: boolean): void {
    for (const socket of this.#sockets.get(churchId) ?? []) {
      if (final) socket.emit('translation.final', { id, translations });
      else socket.emit('translation.partial', { entryId: id, partial: true, translations });
    }
  }

  /** During a song: the translated current section, once, for every target language. */
  #emitSong(churchId: string): void {
    const current = this.#d.songs.currentTranslations(churchId);
    if (!current || Object.keys(current.translations).length === 0) return;
    if (this.#songSent.get(churchId) === current.hash) return;
    this.#songSent.set(churchId, current.hash);
    this.#emitText(churchId, `song-${current.hash.slice(0, 16)}-${String(Date.now())}`, current.translations, true);
  }

  // ── For the team's side ─────────────────────────────────────────────────
  /** The event languages or the "send text" setting changed. */
  refresh(churchId: string): void {
    for (const socket of this.#sockets.get(churchId) ?? []) socket.emit('bridge.ready', this.readyPayload(churchId));
    this.#syncConsumers(churchId);
    void this.#d.songs.relearn(churchId);
  }

  isConnected(churchId: string, connectionId?: string): boolean {
    const group = this.#sockets.get(churchId);
    if (!group) return false;
    if (connectionId === undefined) return group.size > 0;
    for (const socket of group) if (socket.data.connectionId === connectionId) return true;
    return false;
  }

  /** Closes the sockets of connections that were revoked. */
  drop(churchId: string, connectionIds: readonly string[]): void {
    for (const socket of [...(this.#sockets.get(churchId) ?? [])]) {
      if (connectionIds.includes(socket.data.connectionId)) socket.disconnect(true);
    }
  }
}
