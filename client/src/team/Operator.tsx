/**
 * The operator screens (SPEC 5 and 6), light world. Before Start: microphone,
 * languages and the permanent QR address. Live: elapsed time, listener count,
 * quick signals, per-language status and the listeners table with per-device
 * remote actions. Live state and the listener roster arrive over the operator's
 * realtime connection; actions go over HTTP.
 */
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button, Card, Pill, Icon } from '../ui/index.ts';
import { RealtimeClient, type ServiceSnapshot, type ListenerInfo } from '../listener/realtime.ts';
import { api, type Account, type EventLanguage, type SignalDef } from './api.ts';

function minutesSince(ms: number | null): number {
  return ms === null ? 0 : Math.max(0, Math.floor((Date.now() - ms) / 60000));
}

/** Romanian count phrase: "un minut", "5 minute", "20 de minute" (the "de" rule). */
function roCount(n: number, one: string, many: string): string {
  if (n === 1) return one;
  const tail = n % 100;
  return n === 0 || (tail >= 1 && tail <= 19) ? `${String(n)} ${many}` : `${String(n)} de ${many}`;
}
const roMinutes = (n: number): string => (n === 0 ? 'mai puțin de un minut' : roCount(n, 'un minut', 'minute'));
const roListeners = (n: number): string => roCount(n, 'un ascultător', 'ascultători');

export function Operator({ account, onSignOut }: { account: Account; onSignOut: () => void }): JSX.Element {
  const [service, setService] = useState<ServiceSnapshot | null>(null);
  const [listeners, setListeners] = useState<readonly ListenerInfo[]>([]);
  const [languages, setLanguages] = useState<readonly EventLanguage[]>([]);
  const [signals, setSignals] = useState<readonly SignalDef[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [, forceTick] = useState(0);
  const startedAt = useRef<number | null>(null);
  const rt = useRef<RealtimeClient | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [langs, sigs, st] = await Promise.all([api.languages(), api.signals(), api.state()]);
        setLanguages(langs.languages);
        setSignals(sigs.signals);
        setService(st.state);
        if (st.state.running) startedAt.current = Date.now();
      } catch (e) {
        setError(String(e));
      }
    })();

    const slug = account.church?.slug ?? '';
    const client = new RealtimeClient(`/api/live/ws?church=${encodeURIComponent(slug)}&role=operator`, {
      onMessage: (m) => {
        if (m.t === 'state') {
          setService(m.service);
          if (m.service.running && startedAt.current === null) startedAt.current = Date.now();
          if (!m.service.running) startedAt.current = null;
        } else if (m.t === 'listeners') {
          setListeners(m.listeners);
        }
      },
    });
    client.start();
    rt.current = client;
    const tick = setInterval(() => {
      forceTick((n) => n + 1);
    }, 15000);
    return () => {
      client.close();
      clearInterval(tick);
    };
  }, [account.church?.slug]);

  async function start(): Promise<void> {
    try {
      const { state } = await api.start();
      setService(state);
      startedAt.current = Date.now();
    } catch (e) {
      setError(String(e));
    }
  }
  async function stop(): Promise<void> {
    try {
      const { state } = await api.stop();
      setService(state);
      startedAt.current = null;
    } catch (e) {
      setError(String(e));
    }
  }

  const running = service?.running ?? false;
  const address = `${location.host}/${account.church?.slug ?? ''}`;

  return (
    <main class="tm">
      <header class="tm-head">
        <div>
          <h1 class="tm-church">{account.church?.name ?? 'Sanctuary Voice'}</h1>
          <p class="tm-sub">{running ? `Traducerea merge de ${roMinutes(minutesSince(startedAt.current))}` : 'Traducerea este oprită'}</p>
        </div>
        <Pill icon="headphones" onClick={onSignOut}>
          {account.displayName}
        </Pill>
      </header>

      {error !== null ? <p class="tm-error">{error}</p> : null}

      {!running ? (
        <section class="tm-grid">
          <Card title="Microfon">
            <p class="tm-muted">Alege microfonul și pornește. Vorbitorul poate vorbi română sau norvegiană — limba se recunoaște singură.</p>
          </Card>
          <Card title="Limbi de traducere">
            <div class="tm-chips">
              {languages.map((l) => (
                <Pill key={l.code} active>
                  {l.displayName}
                </Pill>
              ))}
              {languages.length === 0 ? <p class="tm-muted">Nicio limbă încă. Adaugă limbi în setări.</p> : null}
            </div>
          </Card>
          <div class="tm-start">
            <Button variant="primary" size="lg" icon="play" onClick={() => {
                void start();
              }} disabled={languages.length === 0}>
              Pornește traducerea
            </Button>
          </div>
          <Card title="QR permanent">
            <p class="tm-address">{address}</p>
            <p class="tm-muted">Adresa nu se schimbă niciodată. Pagina de tipărire a codului QR vine în pasul următor.</p>
          </Card>
        </section>
      ) : (
        <Live
          service={service}
          listeners={listeners}
          signals={signals}
          churchName={account.church?.name ?? ''}
          languageName={(code) => languages.find((l) => l.code === code)?.displayName ?? code}
          onStop={() => {
            void stop();
          }}
          onSignal={(id) => {
            void api.fireSignal(id).catch((e: unknown) => {
              setError(String(e));
            });
          }}
          onResolve={(d) => {
            void api.resolve(d).catch((e: unknown) => {
              setError(String(e));
            });
          }}
          onBlock={(d) => {
            void api.block(d, true).catch((e: unknown) => {
              setError(String(e));
            });
          }}
          onReload={(d) => {
            void api.command(d, 'reload').catch((e: unknown) => {
              setError(String(e));
            });
          }}
        />
      )}
    </main>
  );
}

/** A listener's last diagnostics report says whether sound is actually playing. */
function isPlaying(diag: ListenerInfo['diag']): boolean {
  return diag !== null && (diag as { playing?: unknown }).playing === true;
}

function listenerCount(service: ServiceSnapshot | null): number {
  return service?.languages.reduce((n, l) => n + l.consumers, 0) ?? 0;
}

function Live(props: {
  service: ServiceSnapshot | null;
  listeners: readonly ListenerInfo[];
  signals: readonly SignalDef[];
  churchName: string;
  languageName: (code: string) => string;
  onStop: () => void;
  onSignal: (id: string) => void;
  onResolve: (device: string) => void;
  onBlock: (device: string) => void;
  onReload: (device: string) => void;
}): JSX.Element {
  const lagFor = (lang: string | null): number | null => props.service?.languages.find((l) => l.language === lang)?.lagMs ?? null;
  return (
    <section class="tm-live">
      <div class="tm-live-top">
        <span class="tm-count">{roListeners(listenerCount(props.service))}</span>
        <Button variant="danger" icon="pause" onClick={props.onStop}>
          Oprește traducerea
        </Button>
      </div>

      <Card title="Semnale rapide">
        <div class="tm-signals">
          {props.signals.map((s) => (
            <Button
              key={s.id}
              variant="secondary"
              onClick={() => {
                props.onSignal(s.id);
              }}
            >
              {s.translations['ro'] ?? s.translations['en'] ?? s.id}
            </Button>
          ))}
        </div>
      </Card>

      <Card title="Limbi">
        <div class="tm-langrows">
          {(props.service?.languages ?? []).map((l) => (
            <div key={l.language} class="tm-langrow">
              <span class="tm-langrow__name">{props.languageName(l.language)}</span>
              <span class="tm-muted">{l.consumers > 0 ? roListeners(l.consumers) : 'în așteptare'}</span>
              <span class={['tm-lag', l.lagMs > 4000 ? 'is-warn' : ''].filter(Boolean).join(' ')}>{l.muted ? 'mut' : `${String(Math.round(l.lagMs / 100) / 10)} s`}</span>
            </div>
          ))}
        </div>
      </Card>

      <Card title="Ascultători">
        <table class="tm-table">
          <thead>
            <tr>
              <th>Cod</th>
              <th>Limbă</th>
              <th>Stare</th>
              <th>Întârziere</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {props.listeners.map((d) => {
              const lag = lagFor(d.language);
              return (
                <tr key={d.connId} class={d.problem ? 'is-problem' : ''}>
                  <td>{d.deviceCode}</td>
                  <td>{d.language === null ? '—' : props.languageName(d.language)}</td>
                  <td>{d.problem ? 'Are nevoie de ajutor' : isPlaying(d.diag) ? 'Ascultă' : 'Conectat'}</td>
                  <td>{lag === null ? '—' : `${String(Math.round(lag / 100) / 10)} s`}</td>
                  <td class="tm-actions">
                    {d.problem ? (
                      <Button
                        variant="ghost"
                        onClick={() => {
                          props.onResolve(d.deviceCode);
                        }}
                      >
                        Rezolvat
                      </Button>
                    ) : null}
                    <Button
                      variant="ghost"
                      onClick={() => {
                        props.onReload(d.deviceCode);
                      }}
                    >
                      <Icon name="signal" size={16} />
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        props.onBlock(d.deviceCode);
                      }}
                    >
                      Blochează
                    </Button>
                  </td>
                </tr>
              );
            })}
            {props.listeners.length === 0 ? (
              <tr>
                <td colSpan={5} class="tm-muted">
                  Niciun ascultător conectat încă.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        <p class="tm-footnote">Întârzierea arată timpul de traducere pe limbă. Întârzierea de livrare pe telefon și cea a căștilor Bluetooth nu se pot măsura fără sunet real.</p>
      </Card>
    </section>
  );
}
