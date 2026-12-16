export const isTouchDevice = (): boolean => navigator.maxTouchPoints > 0 && window.matchMedia('(pointer: coarse)').matches;

export interface TouchHandlers {
  look(dx: number, dy: number): void;
  attack(): void;
  roll(): void;
  jump(): void;
  use(): void;
  potion(): void;
  pause(): void;
}

const STICK_R = 56;
const LOOK_SCALE = 2.3;

/** Floating move stick on the left, drag to look on the right, action buttons bottom-right. */
export class TouchControls {
  readonly root: HTMLElement;
  readonly move = { x: 0, y: 0 };
  sprint = false;
  private base: HTMLElement;
  private knob: HTMLElement;
  private useBtn: HTMLElement;
  private stickId = -1;
  private origin = { x: 0, y: 0 };
  private looks = new Map<number, { x: number; y: number }>();
  private attackHeld = -1;
  private attackRepeat = 0;

  constructor(private h: TouchHandlers) {
    const r = document.createElement('div');
    r.id = 'touch';
    r.className = 'hidden';
    r.innerHTML = `
      <div id="stick-base"><div id="stick-knob"></div></div>
      <button class="tbtn" id="t-attack" aria-label="Attack">STRIKE</button>
      <button class="tbtn" id="t-roll" aria-label="Dodge">DODGE</button>
      <button class="tbtn" id="t-jump" aria-label="Jump">JUMP</button>
      <button class="tbtn hidden" id="t-use" aria-label="Use">USE</button>
      <button class="tbtn" id="t-potion" aria-label="Drink a potion">POT</button>
      <button class="tbtn" id="t-pause" aria-label="Pause">II</button>`;
    document.body.appendChild(r);
    this.root = r;
    this.base = r.querySelector('#stick-base')!;
    this.knob = r.querySelector('#stick-knob')!;
    this.useBtn = r.querySelector('#t-use')!;
    const btn = (id: string, fn: () => void) =>
      r.querySelector(id)!.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        fn();
      });
    r.querySelector('#t-attack')!.addEventListener('pointerdown', (e) => {
      const pe = e as PointerEvent;
      e.stopPropagation();
      this.attackHeld = pe.pointerId;
      this.attackRepeat = 0;
      // The attack button also steers the view while held.
      this.looks.set(pe.pointerId, { x: pe.clientX, y: pe.clientY });
      h.attack();
    });
    btn('#t-roll', () => h.roll());
    btn('#t-jump', () => h.jump());
    btn('#t-use', () => h.use());
    btn('#t-potion', () => h.potion());
    btn('#t-pause', () => h.pause());
    r.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.moveEv(e), { passive: false });
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', (e) => this.up(e));
    r.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  showUse(label: string | null): void {
    this.useBtn.classList.toggle('hidden', !label);
    if (label) this.useBtn.textContent = label;
  }

  show(on: boolean): void {
    this.root.classList.toggle('hidden', !on);
    if (!on) {
      this.stickId = -1;
      this.move.x = this.move.y = 0;
      this.looks.clear();
      this.base.style.display = 'none';
    }
  }

  /** Holding STRIKE keeps the combo going. */
  update(dt: number): void {
    if (this.attackHeld < 0) return;
    this.attackRepeat += dt;
    if (this.attackRepeat > 0.2) {
      this.attackRepeat = 0;
      this.h.attack();
    }
  }

  private down(e: PointerEvent): void {
    if (e.pointerType === 'mouse') return;
    if (e.clientX < window.innerWidth * 0.42 && this.stickId < 0) {
      this.stickId = e.pointerId;
      this.origin = { x: e.clientX, y: e.clientY };
      this.base.style.display = 'block';
      this.base.style.left = `${e.clientX}px`;
      this.base.style.top = `${e.clientY}px`;
      this.knob.style.transform = '';
    } else {
      this.looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
  }

  private moveEv(e: PointerEvent): void {
    if (e.pointerId === this.stickId) {
      e.preventDefault();
      let dx = e.clientX - this.origin.x;
      let dy = e.clientY - this.origin.y;
      const l = Math.hypot(dx, dy);
      if (l > STICK_R) {
        dx = (dx / l) * STICK_R;
        dy = (dy / l) * STICK_R;
      }
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.move.x = dx / STICK_R;
      this.move.y = -dy / STICK_R;
      // Push the stick all the way to run.
      this.sprint = l > STICK_R * 1.25;
      return;
    }
    const prev = this.looks.get(e.pointerId);
    if (prev) {
      e.preventDefault();
      this.h.look((e.clientX - prev.x) * LOOK_SCALE, (e.clientY - prev.y) * LOOK_SCALE);
      prev.x = e.clientX;
      prev.y = e.clientY;
    }
  }

  private up(e: PointerEvent): void {
    if (e.pointerId === this.stickId) {
      this.stickId = -1;
      this.move.x = this.move.y = 0;
      this.sprint = false;
      this.base.style.display = 'none';
    }
    if (e.pointerId === this.attackHeld) this.attackHeld = -1;
    this.looks.delete(e.pointerId);
  }
}
