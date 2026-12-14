import { icon } from './icons';

const $ = (id: string) => document.getElementById(id)!;
const SHORT: Record<string, string> = { hammer: 'Hammer', prybar: 'Pry bar', saw: 'Saw', jackhammer: 'Jackhammer', torch: 'Torch', charges: 'Charges' };

function money(n: number): string {
  const s = '$' + Math.abs(Math.round(n)).toLocaleString('en-US');
  return n < 0 ? '−' + s : s;
}

/** DOM overlays: briefing, HUD, pause and results. */
export class Hud {
  statsVisible = false;
  private hurtTimer = 0;

  ready(): void {
    ($('start-btn') as HTMLButtonElement).disabled = false;
    const c = $('career-btn') as HTMLButtonElement;
    c.disabled = false;
    c.textContent = 'Career: open the job board';
  }

  showPlaying(): void {
    $('hud').classList.remove('hidden');
  }

  hide(): void {
    $('hud').classList.add('hidden');
  }

  update(s: { demolished: number; damage: number; charge: number; status: string }): void {
    $('demolished').textContent = `${(s.demolished * 100).toFixed(s.demolished < 0.1 ? 1 : 0)}%`;
    const bar = $('demolished-bar');
    bar.style.width = `${Math.min(100, s.demolished * 100).toFixed(1)}%`;
    bar.classList.toggle('paid', s.demolished >= 0.5);
    bar.classList.toggle('full', s.demolished >= 0.95);
    $('damage').textContent = money(s.damage);
    $('damage').style.color = s.damage > 0 ? 'var(--bad)' : '';
    $('charge').style.setProperty('--c', s.charge.toFixed(3));
    const st = $('tool-status');
    if (st.textContent !== s.status) st.textContent = s.status;
  }

  /** Tool bar buttons; `pick` is called with the index when one is tapped or clicked. */
  buildToolbar(tools: { id: string; label: string }[], pick: (i: number) => void): void {
    const bar = $('toolbar');
    bar.innerHTML = '';
    tools.forEach((t, i) => {
      const b = document.createElement('button');
      b.title = t.label;
      b.innerHTML = `<kbd>${i + 1}</kbd>${icon(t.id)}<span>${SHORT[t.id] ?? t.label}</span>`;
      b.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        pick(i);
      });
      bar.appendChild(b);
    });
  }

  /** Show only the tools you have with you. */
  setAvailable(ok: boolean[]): void {
    $('toolbar').querySelectorAll('button').forEach((b, j) => b.classList.toggle('hidden', !ok[j]));
  }

  setTool(i: number, label: string, hint: string): void {
    $('toolbar').querySelectorAll('button').forEach((b, j) => b.classList.toggle('on', i === j));
    $('tool-label').textContent = label;
    $('hint').innerHTML = `${hint} &middot; <b>1-6</b> tools &middot; <b>F3</b> stats<span class="career-only"> &middot; <b>H</b> site labels</span>`;
  }

  /** Teleport buttons in the pause menu. */
  buildSites(names: string[], go: (i: number) => void): void {
    const el = $('sites');
    el.innerHTML = '';
    names.forEach((n, i) => {
      const b = document.createElement('button');
      b.className = 'secondary';
      b.textContent = n;
      b.addEventListener('click', () => go(i));
      el.appendChild(b);
    });
  }

  flashDamage(): void {
    const el = $('damage-stat');
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }

  toast(text: string, kind: 'bad' | 'info' = 'bad'): void {
    const el = document.createElement('div');
    el.className = 'toast' + (kind === 'info' ? ' info' : '');
    el.textContent = text;
    $('toasts').appendChild(el);
    setTimeout(() => el.remove(), 2300);
  }

  hurt(): void {
    const el = $('hurt');
    el.classList.add('on');
    clearTimeout(this.hurtTimer);
    this.hurtTimer = window.setTimeout(() => el.classList.remove('on'), 120);
  }

  toggleStats(): void {
    this.statsVisible = !this.statsVisible;
    $('stats').classList.toggle('hidden', !this.statsVisible);
  }

  setStats(text: string): void {
    $('stats').textContent = text;
  }

  /** Job clock: counts down, then shows time over in red. Null hides it. */
  setTimer(elapsed: number, limit: number): void {
    const left = limit - elapsed;
    const t = Math.floor(Math.abs(left));
    const txt = `${left < 0 ? '+' : ''}${Math.floor(t / 60)}:${(t % 60).toString().padStart(2, '0')}`;
    const el = $('timer');
    if (el.textContent !== txt) el.textContent = txt;
    el.classList.toggle('over', left < 0);
    el.style.color = left >= 0 && left < 30 ? 'var(--bad)' : '';
  }

  setDemolishedLabel(text: string): void {
    $('demolished-label').textContent = text;
  }
}
