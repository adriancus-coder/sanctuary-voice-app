import type { JSX } from 'preact';
import './design-guide.css';
import { useState } from 'preact/hooks';
import { Button, RoundButton, Card, Pill, Switch, TextField, LevelMeter, VoiceBars, Banner, Icon, BrandMark, Flag, type IconName } from '../ui/index.ts';
import { FLAG_IDS, flagFor } from '../../../src/lib/flags.ts';

/** One language code per drawn flag, found through the mapping itself. */
const FLAG_LANGUAGE: Readonly<Record<string, string>> = Object.fromEntries(
  ['ro', 'nb', 'en', 'en-us', 'ru', 'es', 'pt', 'pt-br', 'fr', 'de', 'it', 'nl', 'sv', 'da', 'fi', 'is', 'pl', 'uk', 'hu', 'cs', 'sk', 'bg', 'el', 'tr', 'zh', 'ko', 'ja', 'et', 'lv', 'lt', 'sr', 'hr', 'hy', 'ka', 'he', 'vi', 'th', 'id', 'hi'].map((code) => [flagFor(code) ?? code, code]),
);

/** The whole stroke icon set, so a new icon is checked against its family. */
const ICONS: readonly IconName[] = [
  'play', 'pause', 'mic', 'mic-off', 'language', 'note', 'check', 'alert', 'arrow-left', 'plus', 'qr', 'headphones', 'text', 'volume',
  'signal', 'close', 'print', 'refresh', 'message', 'block', 'church', 'stand', 'sit', 'pray', 'book', 'phone', 'settings', 'users',
  'link', 'copy', 'sign-out', 'key', 'voice', 'mail', 'info',
];

function Swatch({ name, varName, on }: { name: string; varName: string; on?: string }): JSX.Element {
  return (
    <div class="dg-swatch">
      <div class="dg-swatch__chip" style={{ background: `var(${varName})`, color: on ? `var(${on})` : undefined }}>
        {on ? 'Aa' : ''}
      </div>
      <div class="dg-swatch__meta">
        <span>{name}</span>
        <code>{varName}</code>
      </div>
    </div>
  );
}

function World({ theme, title, note }: { theme: 'dark' | 'light'; title: string; note: string }): JSX.Element {
  const [showText, setShowText] = useState(true);
  const [songVoice, setSongVoice] = useState(false);
  const [playing, setPlaying] = useState(theme === 'dark');

  return (
    <div data-theme={theme} class="dg-world">
      <header class="dg-world__head">
        <h2>{title}</h2>
        <p>{note}</p>
      </header>

      <section class="dg-section">
        <h4 class="dg-label">Colour</h4>
        <div class="dg-swatches">
          <Swatch name="Ground" varName="--sv-bg" />
          <Swatch name="Surface" varName="--sv-surface" />
          <Swatch name="Track" varName="--sv-surface-2" />
          <Swatch name="Text" varName="--sv-text" />
          <Swatch name="Muted" varName="--sv-text-muted" />
          <Swatch name="Accent" varName="--sv-accent" on="--sv-on-accent" />
          <Swatch name="Off" varName="--sv-off" />
          <Swatch name="OK" varName="--sv-ok" />
          <Swatch name="Problem" varName="--sv-problem" />
          <Swatch name="Warning" varName="--sv-warning" />
        </div>
      </section>

      <section class="dg-section">
        <h4 class="dg-label">Brand</h4>
        <div class="dg-row dg-row--mid">
          <BrandMark size={44} />
          <BrandMark size={28} />
          <strong>Sanctuary Voice</strong>
        </div>
      </section>

      <section class="dg-section">
        <h4 class="dg-label">Flags</h4>
        <div class="dg-flags">
          {FLAG_IDS.map((id) => (
            <span key={id} class="dg-flag" title={id}>
              <Flag code={FLAG_LANGUAGE[id] ?? id} />
            </span>
          ))}
          <Flag code="ar" />
          <Flag code="fa" />
          <Flag code="nb" show={false} />
        </div>
      </section>

      <section class="dg-section">
        <h4 class="dg-label">Icons</h4>
        <div class="dg-icons">
          {ICONS.map((name) => (
            <span key={name} class="dg-icon" title={name}>
              <Icon name={name} />
            </span>
          ))}
        </div>
      </section>

      <section class="dg-section">
        <h4 class="dg-label">Surfaces</h4>
        <div class="dg-tiles">
          <div class="dg-tile">
            <span>Raised</span>
            <code>--sv-surface-raised · --sv-hairline · --sv-raise</code>
          </div>
          <div class="dg-tile dg-tile--selected">
            <span>Selected</span>
            <code>--sv-glow</code>
          </div>
          <div class="dg-tile dg-tile--tint">
            <span>Tint</span>
            <code>--sv-accent-tint</code>
          </div>
        </div>
      </section>

      <section class="dg-section">
        <h4 class="dg-label">Type</h4>
        <p class="dg-display">Asculți traducerea</p>
        <p class="dg-heading">Traducerea merge de 42 de minute</p>
        <p class="sv-read dg-read">
          La început era Cuvântul, și Cuvântul era cu Dumnezeu, și Cuvântul era Dumnezeu. Textul tradus se citește cu Literata, cu mai mult aer
          între rânduri.
        </p>
      </section>

      <section class="dg-section">
        <h4 class="dg-label">Buttons</h4>
        <div class="dg-row">
          <Button variant="primary">Pornește traducerea</Button>
          <Button variant="secondary" icon="plus">
            Adaugă o limbă
          </Button>
          <Button variant="outline" icon="alert">
            Am o problemă
          </Button>
          <Button variant="danger" icon="mic-off">
            Oprește traducerea
          </Button>
          <Button variant="ghost">Ascunde textul</Button>
          <Button variant="primary" disabled>
            Indisponibil
          </Button>
        </div>
      </section>

      <section class="dg-section">
        <h4 class="dg-label">Controls</h4>
        <div class="dg-row dg-row--mid">
          <RoundButton icon={playing ? 'pause' : 'play'} label={playing ? 'Pune pe pauză' : 'Pornește sunetul'} onClick={() => { setPlaying((p) => !p); }} />
          <VoiceBars active={playing} label="Nivel traducere" />
          <div class="dg-stack">
            <Pill icon="language" active>
              Română
            </Pill>
            <Pill icon="headphones">Schimbă limba</Pill>
          </div>
        </div>
        <div class="dg-stack dg-stack--wide">
          <Switch checked={showText} onChange={setShowText} label="Arată și textul" />
          <Switch checked={songVoice} onChange={setSongVoice} label="Voce la cântări" hint="O dată, la începutul strofei" />
        </div>
      </section>

      <section class="dg-section">
        <h4 class="dg-label">Meters</h4>
        <div class="dg-stack dg-stack--wide">
          <div class="dg-meterrow">
            <Icon name="mic" size={20} />
            <LevelMeter level={0.62} label="Microfon" segments={24} />
          </div>
          <div class="dg-meterrow">
            <Icon name="signal" size={20} />
            <LevelMeter level={0.4} tone="ok" label="Line-out" />
          </div>
        </div>
      </section>

      <section class="dg-section">
        <h4 class="dg-label">Cards &amp; notices</h4>
        <div class="dg-cards">
          <Card title="Microfon" icon="mic">
            <p class="dg-muted">Se aude semnal. Vorbitorul vorbește acum în română.</p>
            <LevelMeter level={0.55} />
          </Card>
          <Card title="Română" icon="language">
            <p class="dg-muted">12 ascultători</p>
            <VoiceBars active={playing} size="sm" />
          </Card>
        </div>
        <div class="dg-stack dg-stack--wide">
          <Banner tone="accent" icon="volume" title="Vorbitorul vorbește acum în limba ta">
            Îl auzi direct. Textul de mai jos îți arată ce se spune.
          </Banner>
          <Banner tone="problem" icon="alert" title="Sunetul nu a pornit" role="alert">
            Apasă pe butonul mare ca să auzi. Căștile trebuie conectate la telefon.
          </Banner>
          <Banner tone="ok" icon="check" title="Primești sunetul normal" />
        </div>
      </section>

      <section class="dg-section">
        <h4 class="dg-label">Fields</h4>
        <div class="dg-cards">
          <TextField label="Numele bisericii" placeholder="Biserica Emanuel" />
          <TextField label="Adresă e-mail" type="email" error="Introdu o adresă validă." value="not-an-email" />
        </div>
      </section>
    </div>
  );
}

export function DesignGuide(): JSX.Element {
  return (
    <main class="dg">
      <div class="dg-intro" data-theme="light">
        <h1>Sanctuary Voice — design system</h1>
        <p>
          The two worlds the product lives in: the dark listener and line-out screens that stay on in the room, and the light team screens.
          Every component is themed only by its <code>data-theme</code>.
        </p>
      </div>
      <div class="dg-worlds">
        <World theme="dark" title="Listener &amp; line-out" note="Dark. The screen stays on in the room and the content glows." />
        <World theme="light" title="Team" note="Light. A calm working surface for the operator and settings." />
      </div>
    </main>
  );
}
