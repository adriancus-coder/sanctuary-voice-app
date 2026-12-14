/**
 * The front page's own script (client/front.html). Everything here is an
 * extra: the page reads and its links work without it. It runs the small demo
 * on the drawn phone, the light effects of the old landing page, the language
 * example, the "join a service" form and the memory of the chosen language.
 *
 * It imports nothing from the listener or team apps, so a visitor downloads
 * neither.
 */
import { churchSlugFromInput } from '../../../src/lib/church-address.ts';

// Tells the page's first script that this one arrived (see client/front.html).
document.documentElement.setAttribute('data-front-ready', '');

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const byId = (id: string): HTMLElement | null => document.getElementById(id);

/* ── the language switch: the choice is remembered on this device ── */
for (const link of document.querySelectorAll<HTMLAnchorElement>('.lang a[data-lang]')) {
  link.addEventListener('click', () => {
    try {
      localStorage.setItem('sv:front-lang', link.dataset['lang'] ?? '');
    } catch {
      /* private mode: the link still changes the language of this visit */
    }
  });
}

/* ── the phone in the hero: the speaker's sentence, then the three translations ── */
const SENTENCES = [
  {
    ro: 'Harul Domnului să fie cu voi cu toți.',
    nb: 'Herrens nåde være med dere alle.',
    en: 'The grace of the Lord be with you all.',
    ru: 'Благодать Господа да будет со всеми вами.',
  },
  {
    ro: 'Deschidem Scriptura la Matei, capitolul șase.',
    nb: 'Vi slår opp i Matteus, kapittel seks.',
    en: 'We open the Scriptures at Matthew, chapter six.',
    ru: 'Откроем Писание: Матфея, шестая глава.',
  },
  {
    ro: 'Nu vă adunați comori pe pământ.',
    nb: 'Samle dere ikke skatter på jorden.',
    en: 'Do not store up treasures on earth.',
    ru: 'Не собирайте себе сокровищ на земле.',
  },
] as const;

async function playPhone(): Promise<void> {
  const source = byId('srcLine');
  const lines = (['nb', 'en', 'ru'] as const).map((code) => {
    const row = byId(code === 'nb' ? 'trNo' : code === 'en' ? 'trEn' : 'trRu');
    return { code, row, text: row?.querySelector<HTMLElement>('.tr-text') ?? null };
  });
  if (!source) return;
  const first = SENTENCES[0];
  if (reduced) {
    // No typing and no fading: the finished example, standing still.
    source.textContent = first.ro;
    source.classList.add('settled');
    for (const line of lines) {
      if (line.text) line.text.textContent = first[line.code];
      line.row?.classList.add('show');
    }
    return;
  }
  for (let i = 0; ; i += 1) {
    const sentence = SENTENCES[i % SENTENCES.length] ?? first;
    source.classList.remove('settled');
    for (const line of lines) line.row?.classList.remove('show');
    let typed = '';
    for (const word of sentence.ro.split(' ')) {
      typed += (typed ? ' ' : '') + word;
      const caret = document.createElement('span');
      caret.className = 'caret';
      source.replaceChildren(`${typed} `, caret);
      await sleep(170 + Math.random() * 120);
    }
    await sleep(300);
    source.textContent = sentence.ro;
    source.classList.add('settled');
    // The translation follows the speaker; it does not arrive with them.
    await sleep(900);
    for (const line of lines) {
      if (line.text) line.text.textContent = sentence[line.code];
      line.row?.classList.add('show');
      await sleep(260);
    }
    await sleep(2600);
    // A tab in the background has nobody watching: wait there.
    while (document.hidden) await sleep(1000);
  }
}
void playPhone();

/* ── the phone and the cards lean towards the pointer ── */
function addTilt(el: HTMLElement | null, max: number): void {
  if (reduced || !el || !matchMedia('(hover:hover)').matches) return;
  el.addEventListener('pointermove', (event) => {
    const box = el.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    el.style.transform = `rotateY(${(x * max).toFixed(2)}deg) rotateX(${(-y * max).toFixed(2)}deg)`;
    const glare = el.querySelector<HTMLElement>('.glare');
    if (glare) {
      glare.style.background = `linear-gradient(${String(118 + x * 40)}deg, rgba(255,255,255,${String(0.11 + y * -0.04)}) 0%, rgba(255,255,255,.02) 30%, transparent 48%)`;
    }
  });
  el.addEventListener('pointerleave', () => {
    el.style.transform = '';
  });
}
addTilt(byId('phone'), 8);
for (const card of document.querySelectorAll<HTMLElement>('.fcard')) addTilt(card, 4);
addTilt(document.querySelector<HTMLElement>('.churches .card'), 4);

/* ── dust in the beams of light ── */
function dust(canvas: HTMLCanvasElement, hero: HTMLElement, ctx: CanvasRenderingContext2D): void {
  interface Mote {
    x: number;
    y: number;
    r: number;
    vx: number;
    vy: number;
    a: number;
    warm: boolean;
  }
  let width = 0;
  let height = 0;
  let motes: Mote[] = [];
  function size(): void {
    width = canvas.width = hero.offsetWidth;
    height = canvas.height = hero.offsetHeight;
    motes = Array.from({ length: Math.min(46, Math.floor(width / 26)) }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 0.6 + Math.random() * 1.7,
      vx: -0.06 - Math.random() * 0.1,
      vy: -0.12 - Math.random() * 0.16,
      a: Math.random() * Math.PI * 2,
      warm: Math.random() > 0.45,
    }));
  }
  size();
  addEventListener('resize', size);
  // The hero is the only place the dust shows: it rests once the hero is scrolled away.
  const shown = { visible: true };
  new IntersectionObserver((entries) => {
    shown.visible = entries.some((entry) => entry.isIntersecting);
  }).observe(hero);
  (function tick(): void {
    if (shown.visible && !document.hidden) {
      ctx.clearRect(0, 0, width, height);
      for (const mote of motes) {
        mote.x += mote.vx;
        mote.y += mote.vy;
        mote.a += 0.015;
        if (mote.y < -6) {
          mote.y = height + 6;
          mote.x = Math.random() * width;
        }
        if (mote.x < -6) mote.x = width + 6;
        const twinkle = 0.25 + (Math.sin(mote.a) + 1) * 0.26;
        ctx.beginPath();
        ctx.fillStyle = mote.warm ? `rgba(228,176,74,${String(twinkle * 0.5)})` : `rgba(214,222,236,${String(twinkle * 0.32)})`;
        ctx.arc(mote.x, mote.y, mote.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    requestAnimationFrame(tick);
  })();
}
const fx = byId('fx');
if (!reduced && fx instanceof HTMLCanvasElement) {
  const ctx = fx.getContext('2d');
  if (fx.parentElement && ctx) dust(fx, fx.parentElement, ctx);
}

/* ── one sentence in the four listening languages ──
   The speaker talks Romanian or Norwegian, so a Romanian listener is shown
   with a Norwegian speaker. */
const SAID = {
  ro: '„Și vreau să înțelegeți, dragii mei, că atitudinea noastră față de valorile materiale ne descoperă cel mai sincer.”',
  nb: '«Og jeg vil at dere skal forstå, kjære venner, at holdningen vår til materielle verdier er det som avslører oss mest ærlig.»',
  en: '“And I want you to understand, dear ones, that our attitude toward material things shows most honestly who we are.”',
  ru: '«И я хочу, чтобы вы поняли, дорогие мои: наше отношение к материальным ценностям честнее всего показывает, кто мы.»',
} as const;
type Listening = keyof typeof SAID;
const isListening = (value: string | undefined): value is Listening => value !== undefined && value in SAID;

function showListening(chip: HTMLElement): void {
  const listen = chip.dataset['listen'];
  if (!isListening(listen)) return;
  const panel = byId('listenPanel');
  const speaker = listen === 'ro' ? 'nb' : 'ro';
  for (const other of document.querySelectorAll<HTMLElement>('.chip[data-listen]')) {
    other.classList.toggle('on', other === chip);
    other.setAttribute('aria-pressed', String(other === chip));
  }
  const speakerLabel = byId('speakerLabel');
  const speakerLine = byId('speakerLine');
  const hearLabel = byId('hearLabel');
  const hearLine = byId('hearLine');
  if (speakerLabel) speakerLabel.textContent = panel?.dataset[speaker === 'ro' ? 'speakerRo' : 'speakerNb'] ?? '';
  if (speakerLine) {
    speakerLine.textContent = SAID[speaker];
    speakerLine.lang = speaker;
  }
  if (hearLabel) hearLabel.textContent = chip.dataset['hear'] ?? '';
  if (hearLine) {
    hearLine.textContent = SAID[listen];
    hearLine.lang = listen;
  }
}
for (const chip of document.querySelectorAll<HTMLElement>('.chip[data-listen]')) {
  chip.addEventListener('click', () => {
    showListening(chip);
  });
}
// The example starts in the language the page is read in.
const own = document.querySelector<HTMLElement>(`.chip[data-listen="${document.documentElement.lang}"]`);
if (own) showListening(own);

/* ── join a service: the church's address, checked before going there ── */
const form = byId('joinForm');
const address = byId('joinAddress');
const problem = byId('joinError');
if (form instanceof HTMLFormElement && address instanceof HTMLInputElement) {
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  const say = (message: string | undefined): void => {
    if (problem) problem.textContent = message ?? '';
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const slug = churchSlugFromInput(address.value);
    if (slug === null) {
      say(address.value.trim() === '' ? '' : form.dataset['notFound']);
      address.focus();
      return;
    }
    say('');
    const label = button?.textContent ?? '';
    if (button) {
      button.disabled = true;
      button.textContent = form.dataset['checking'] ?? label;
    }
    const failed = (message: string | undefined): void => {
      say(message);
      if (button) {
        button.disabled = false;
        button.textContent = label;
      }
      address.focus();
    };
    fetch(`/api/churches/${encodeURIComponent(slug)}`)
      .then((response) => {
        if (response.ok) location.href = `/${encodeURIComponent(slug)}`;
        else failed(response.status === 404 ? form.dataset['notFound'] : response.status === 429 ? form.dataset['busy'] : form.dataset['connection']);
      })
      .catch(() => {
        failed(form.dataset['connection']);
      });
  });
  // Back from a church's page, the button must not still say "Checking…".
  addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
  });
}

/* ── sections come in as they are reached ── */
const waiting = document.querySelectorAll<HTMLElement>('[data-reveal]');
if (!reduced && 'IntersectionObserver' in window) {
  const seen = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('in');
        seen.unobserve(entry.target);
      }
    },
    { threshold: 0.12 },
  );
  for (const el of waiting) seen.observe(el);
} else {
  for (const el of waiting) el.classList.add('in');
}
