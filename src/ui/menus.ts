import { icon } from './icons';
import {
  CHARGE_COST,
  EQUIPMENT,
  UPGRADES,
  repairCost,
  toolPower,
  upgradeCost,
  JOBS,
  TWISTS,
  carePointCost,
  contractFor,
  equip,
  jobStatus,
  type JobDef,
  type JobResult,
  type Save,
  type ToolId,
} from '../game/career';

const $ = (id: string) => document.getElementById(id)!;
const PANELS = ['start', 'board', 'briefing', 'paused', 'results', 'settings'];

export function money(n: number): string {
  const s = '$' + Math.abs(Math.round(n)).toLocaleString('en-US');
  return n < 0 ? '−' + s : s;
}

export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export interface MenuHandlers {
  takeJob(job: JobDef): void;
  buy(id: ToolId): void;
  repair(id: ToolId): void;
  upgrade(id: ToolId): void;
  startJob(job: JobDef, bring: ToolId[]): void;
  board(): void;
}

/** The career screens: job board with the equipment shop, the job briefing and the results. */
export class Menus {
  constructor(private h: MenuHandlers) {
    $('brief-back-btn').addEventListener('click', () => h.board());
    $('retry-btn').addEventListener('click', () => h.board());
  }

  /** Show one full-screen panel (or none). */
  show(id: string | null): void {
    for (const p of PANELS) $(p).classList.toggle('hidden', p !== id);
  }

  showBoard(save: Save): void {
    $('cash').textContent = money(save.cash);
    $('cash').style.color = save.cash < 0 ? 'var(--bad)' : '';
    $('debt-note').classList.toggle('hidden', save.cash >= 0);
    const list = $('job-list');
    list.innerHTML = '';
    for (const base of JOBS) {
      const job = contractFor(base, save);
      const st = jobStatus(job, save);
      const tw = TWISTS[job.twist ?? 'none'];
      const best = save.best[job.id];
      const el = document.createElement('div');
      el.className = 'job' + (st.ok ? '' : ' locked');
      el.innerHTML = `
        <div class="t">${esc(job.title)}</div>
        <div class="m">${esc(job.location)}</div>
        <div class="fee"><b>${money(job.fee)}</b><span>${clock(job.timeLimit)}</span>${st.ok && tw.tag ? `<em class="twist t-${job.twist}" title="${esc(tw.note)}">${esc(tw.tag)}</em>` : ''}</div>
        <div class="m why">${st.ok ? 'Hazards: ' + esc(job.hazards) : '&#128274; ' + esc(st.why)}</div>
        ${best ? `<div class="badge g-${best.letter}">${best.letter}</div>` : ''}`;
      const b = document.createElement('button');
      b.textContent = st.ok ? (best ? 'Again' : 'View') : 'Locked';
      b.disabled = !st.ok;
      b.addEventListener('click', () => this.h.takeJob(job));
      el.appendChild(b);
      list.appendChild(el);
    }
    const shop = $('shop-list');
    shop.innerHTML = '';
    for (const e of EQUIPMENT) {
      const owned = save.owned.includes(e.id);
      const el = document.createElement('div');
      el.className = 'equip' + (!owned && save.cash < e.price ? ' locked' : '');
      const lvl = save.upgrades[e.id] ?? 0;
      const cond = Math.round(save.condition[e.id] ?? 100);
      const fitted = UPGRADES[e.id].slice(0, lvl).join(', ');
      const state = owned
        ? `Condition <b class="${cond < 60 ? 'neg' : ''}">${cond}%</b> &middot; power ${Math.round(toolPower(e.id, save) * 100)}%${fitted ? ' &middot; ' + esc(fitted) : ''}`
        : `${money(e.price)} &middot; ${money(e.perJob)} per job for fuel and transport`;
      el.innerHTML = `
        <div class="ico">${icon(e.id)}</div>
        <div class="t">${esc(e.name)}${owned ? '<span class="owned">Owned</span>' : ''}</div>
        <div class="m"><span class="pos">+</span> ${esc(e.good)} &nbsp; <span class="neg">&minus;</span> ${esc(e.weak)}</div>
        <div class="m">${state}</div>`;
      const acts = document.createElement('div');
      acts.className = 'acts';
      const btn = (text: string, enabled: boolean, f: () => void, title = '') => {
        const b = document.createElement('button');
        b.textContent = text;
        b.disabled = !enabled;
        if (title) b.title = title;
        b.addEventListener('click', f);
        acts.appendChild(b);
      };
      if (!owned) btn('Buy', save.cash >= e.price, () => this.h.buy(e.id));
      else {
        const rc = repairCost(e.id, save);
        if (e.id !== 'charges') btn(rc ? `Repair ${money(rc)}` : 'Like new', rc > 0 && save.cash >= rc, () => this.h.repair(e.id));
        if (lvl < 2) {
          const uc = upgradeCost(e.id, lvl);
          btn(`${UPGRADES[e.id][lvl]} ${money(uc)}`, save.cash >= uc, () => this.h.upgrade(e.id), '+20% power');
        } else btn('Fully upgraded', false, () => {});
      }
      el.appendChild(acts);
      shop.appendChild(el);
    }
    this.show('board');
  }

  showBriefing(job: JobDef, save: Save): void {
    $('brief-loc').textContent = job.location;
    $('brief-title').textContent = job.title;
    $('brief-text').textContent = job.brief;
    const care = carePointCost(job.fee);
    const tw = TWISTS[job.twist ?? 'none'];
    $('brief-terms').innerHTML = [
      ...(tw.tag ? [row(`<span class="twist t-${job.twist}">${esc(tw.tag)}</span>`, esc(tw.note))] : []),
      row('Fee (paid once at least half of it is down)', money(job.fee)),
      row('Time limit', clock(job.timeLimit)),
      row('Hazards', esc(job.hazards)),
      row('Client suggests', esc(job.suggest)),
      row('Grading', `50 demolished &middot; 40 no damage (&minus;1 per ${money(care)}) &middot; 10 on time; the last two scale with how much is down`),
    ].join('');
    const bring = $('bring');
    bring.innerHTML = '';
    const boxes: { id: ToolId; box: HTMLInputElement }[] = [];
    for (const id of save.owned) {
      const e = equip(id);
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = true;
      const extra = id === 'charges' ? ` + ${money(CHARGE_COST)} per charge` : '';
      label.append(box);
      const cond = Math.round(save.condition[id] ?? 100);
      const worn = id !== 'charges' && cond < 100 ? ` <small class="${cond < 60 ? 'neg' : ''}">(${cond}%)</small>` : '';
      label.insertAdjacentHTML('beforeend', `<span class="ico">${icon(id)}</span><span>${esc(e.name)}${worn}</span><span>${money(e.perJob)}${extra}</span>`);
      bring.appendChild(label);
      boxes.push({ id, box });
    }
    const start = $('job-start-btn') as HTMLButtonElement;
    const refresh = () => {
      const picked = boxes.filter((b) => b.box.checked);
      const cost = picked.reduce((n, b) => n + equip(b.id).perJob, 0);
      start.disabled = !picked.length;
      start.textContent = picked.length ? `Start the job (supplies ${money(cost)})` : 'Bring at least one tool';
    };
    boxes.forEach((b) => b.box.addEventListener('change', refresh));
    refresh();
    start.onclick = () => {
      const picked = boxes.filter((b) => b.box.checked).map((b) => b.id);
      if (picked.length) this.h.startJob(job, picked);
    };
    this.show('briefing');
  }

  showResults(r: JobResult): void {
    $('results-title').textContent = `${r.job.title} · job complete`;
    $('grade-letter').textContent = r.letter;
    $('grade-score').innerHTML = `${r.total} / 100<small>${r.newBest ? 'New best for this job · ' : ''}Finished in ${clock(r.elapsed)}</small>`;
    $('grade-table').innerHTML = [
      row(`Building demolished (${Math.floor(r.demolished * 100)}%)`, `${r.demolishPoints} / 50`),
      row('Nothing else damaged', `${r.carePoints} / 40`),
      row(`Within the time limit (${clock(r.job.timeLimit)})`, `${r.timePoints} / 10`),
    ].join('');
    const fee = r.demolished >= 0.5 ? r.job.fee : 0;
    const lines = [row(fee ? 'Contract fee' : 'Contract fee (less than half demolished: not paid)', money(fee), 'pos')];
    for (const e of r.extras) lines.push(row(esc(e.label), money(e.amount), 'pos'));
    for (const s of r.supplies) lines.push(row(esc(s.label), money(-s.cost), 'neg'));
    for (const d of r.damage) lines.push(row(`${esc(d.label)} (${d.voxels.toLocaleString('en-US')} voxels)`, money(-d.cost), 'neg'));
    if (!r.damage.length) lines.push(row('Damage', '$0'));
    lines.push(`<tr class="total"><td>Profit</td><td class="${r.profit < 0 ? 'neg' : 'pos'}">${money(r.profit)}</td></tr>`);
    lines.push(row('Cash now', money(r.cashAfter), r.cashAfter < 0 ? 'neg' : ''));
    for (const w of r.wear) lines.push(row(`${esc(w.name)} wear`, `${Math.round(w.from)}% \u2192 ${Math.round(w.to)}%`, w.to < 60 ? 'neg' : ''));
    $('bill-table').innerHTML = lines.join('');
    const notes: string[] = [];
    if (r.unlocked.length) notes.push(`Unlocked: ${r.unlocked.join(', ')}.`);
    if (r.cashAfter < 0) notes.push('You are in debt: only small jobs until you pay it off.');
    $('results-note').textContent = notes.join(' ');
    this.show('results');
  }
}

function row(a: string, b: string, cls = ''): string {
  return `<tr><td>${a}</td><td class="${cls}">${b}</td></tr>`;
}
