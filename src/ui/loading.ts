/** The loading screen in index.html: progress, what is being built. */

const el = (id: string) => document.getElementById(id)!;

export const loading = {
  start(): void {
    el('loading').classList.add('measuring');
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
    el('loading').classList.add('done');
  },

  fail(message: string): void {
    const l = el('loading');
    l.classList.add('measuring', 'failed');
    el('ld-step').textContent = message;
    el('ld-pct').textContent = '';
  },
};
