/** The loading screen in index.html: progress, what is being built, and a few tips. */

const TIPS = [
  'Cut the supports and let gravity do the work.',
  'The torch melts steel. The jackhammer is for concrete.',
  'Cars, fences and the neighbours are billed if you hit them.',
  'Half the building down earns the fee. 95% earns full marks.',
  'A fussy client bills damage double, but pays more.',
  'Scrap metal pays, once it is on the ground.',
  'Hear creaking? Look up.',
  'Bring only the tools you need: each one costs fuel and transport.',
];

const el = (id: string) => document.getElementById(id)!;

let tipTimer = 0;
let tipIndex = 0;

export const loading = {
  start(): void {
    el('loading').classList.add('measuring');
    tipIndex = Math.floor(Math.random() * TIPS.length);
    el('ld-tip').textContent = TIPS[tipIndex];
    tipTimer = window.setInterval(() => {
      const t = el('ld-tip');
      t.classList.add('out');
      window.setTimeout(() => {
        tipIndex = (tipIndex + 1) % TIPS.length;
        t.textContent = TIPS[tipIndex];
        t.classList.remove('out');
      }, 400);
    }, 4200);
  },

  /** `frac` is 0..1 of the whole load. */
  set(frac: number, step: string): void {
    const pct = Math.round(Math.max(0, Math.min(1, frac)) * 100);
    (el('ld-fill') as HTMLElement).style.width = `${pct}%`;
    el('ld-pct').textContent = `${pct}%`;
    el('ld-step').textContent = step;
  },

  /** Let the browser paint the bar before the next heavy step. */
  paint(): Promise<void> {
    return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  },

  done(): void {
    window.clearInterval(tipTimer);
    el('loading').classList.add('done');
  },

  fail(message: string): void {
    window.clearInterval(tipTimer);
    const l = el('loading');
    l.classList.add('measuring', 'failed');
    el('ld-step').textContent = message;
    el('ld-pct').textContent = '';
  },
};
