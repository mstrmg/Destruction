import type { JobResult } from '../game/job';

const $ = (id: string) => document.getElementById(id)!;

function money(n: number): string {
  const s = '$' + Math.abs(Math.round(n)).toLocaleString('en-US');
  return n < 0 ? '−' + s : s;
}

/** DOM overlays: briefing, HUD, pause and results. */
export class Hud {
  statsVisible = false;
  private hurtTimer = 0;

  ready(): void {
    const b = $('start-btn') as HTMLButtonElement;
    b.disabled = false;
    b.textContent = 'Start';
  }

  showPlaying(): void {
    $('start').classList.add('hidden');
    $('paused').classList.add('hidden');
    $('hud').classList.remove('hidden');
  }

  showPaused(): void {
    $('paused').classList.remove('hidden');
  }

  update(s: { demolished: number; damage: number; charge: number; status: string }): void {
    $('demolished').textContent = `${(s.demolished * 100).toFixed(s.demolished < 0.1 ? 1 : 0)}%`;
    $('damage').textContent = money(s.damage);
    $('damage').style.color = s.damage > 0 ? 'var(--bad)' : '';
    $('charge').style.setProperty('--c', s.charge.toFixed(3));
    const st = $('tool-status');
    if (st.textContent !== s.status) st.textContent = s.status;
  }

  /** Tool bar buttons; `pick` is called with the index when one is tapped or clicked. */
  buildToolbar(labels: string[], pick: (i: number) => void): void {
    const bar = $('toolbar');
    bar.innerHTML = '';
    labels.forEach((l, i) => {
      const b = document.createElement('button');
      b.innerHTML = `<kbd>${i + 1}</kbd>${l}`;
      b.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        pick(i);
      });
      bar.appendChild(b);
    });
  }

  setTool(i: number, label: string, hint: string): void {
    $('toolbar').querySelectorAll('button').forEach((b, j) => b.classList.toggle('on', i === j));
    $('tool-label').textContent = label;
    $('hint').innerHTML = `${hint} &middot; <b>1-5</b> tools &middot; <b>T</b> next site &middot; <b>F3</b> stats`;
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

  showResults(r: JobResult): void {
    $('hud').classList.add('hidden');
    $('paused').classList.add('hidden');
    $('results').classList.remove('hidden');
    $('grade-letter').textContent = r.letter;
    const mm = Math.floor(r.elapsed / 60);
    const ss = Math.floor(r.elapsed % 60).toString().padStart(2, '0');
    $('grade-score').innerHTML = `${r.total} / 100<small>Finished in ${mm}:${ss}</small>`;
    $('grade-table').innerHTML = [
      row(`Shed demolished (${Math.floor(r.demolished * 100)}%)`, `${r.demolishPoints} / 50`),
      row('Nothing else damaged', `${r.carePoints} / 40`),
      row('Within time limit', `${r.timePoints} / 10`),
    ].join('');
    const lines = [row('Contract fee', money(r.fee), 'pos'), row('Supplies', money(-r.supplies), 'neg')];
    for (const d of r.damage) lines.push(row(`${d.label} (${d.voxels} voxels)`, money(-d.cost), 'neg'));
    if (!r.damage.length) lines.push(row('Damage', '$0'));
    lines.push(`<tr class="total"><td>Profit</td><td class="${r.profit < 0 ? 'neg' : 'pos'}">${money(r.profit)}</td></tr>`);
    $('bill-table').innerHTML = lines.join('');
  }
}

function row(a: string, b: string, cls = ''): string {
  return `<tr><td>${a}</td><td class="${cls}">${b}</td></tr>`;
}
