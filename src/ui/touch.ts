/** True on phones and tablets: a coarse primary pointer with touch support. */
export const isTouchDevice = (): boolean =>
  navigator.maxTouchPoints > 0 && window.matchMedia('(pointer: coarse)').matches;

export interface TouchHandlers {
  move(x: number, y: number): void;
  look(dx: number, dy: number): void;
  swingDown(): void;
  swingUp(): void;
  jump(): void;
  /** Second action button (detonate, outside view). */
  action2(): void;
  pause(): void;
}

const STICK_RADIUS = 56;
/** Touch look is coarser than a mouse: pixels dragged → mouse-equivalent pixels. */
const LOOK_SCALE = 2.4;

/**
 * On-screen controls for touch play: a floating move stick on the left half, drag anywhere
 * on the right half to look, and a hold-to-charge swing button that can also be dragged to aim.
 */
export class TouchControls {
  readonly root: HTMLElement;
  private stickBase: HTMLElement;
  private stickKnob: HTMLElement;
  private swingBtn: HTMLElement;
  private act2Btn: HTMLElement;
  private jumpBtn: HTMLElement;
  private stickId = -1;
  private stickOrigin = { x: 0, y: 0 };
  private lookIds = new Map<number, { x: number; y: number }>();
  private swingId = -1;

  constructor(private h: TouchHandlers) {
    this.root = document.createElement('div');
    this.root.id = 'touch';
    this.root.className = 'hidden';
    this.root.innerHTML = `
      <div id="stick-base"><div id="stick-knob"></div></div>
      <button id="t-swing" aria-label="Use tool">SWING</button>
      <button id="t-jump" aria-label="Jump">JUMP</button>
      <button id="t-act2" class="hidden" aria-label="Second action">BOOM</button>
      <button id="t-pause" aria-label="Pause">II</button>`;
    document.body.appendChild(this.root);
    this.stickBase = this.root.querySelector('#stick-base')!;
    this.stickKnob = this.root.querySelector('#stick-knob')!;
    this.swingBtn = this.root.querySelector('#t-swing')!;

    this.root.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.moveEv(e), { passive: false });
    window.addEventListener('pointerup', (e) => this.up(e));
    window.addEventListener('pointercancel', (e) => this.up(e));
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
    this.root.querySelector('#t-jump')!.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      h.jump();
    });
    this.act2Btn = this.root.querySelector('#t-act2')!;
    this.act2Btn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      h.action2();
    });
    this.jumpBtn = this.root.querySelector('#t-jump')!;
    this.root.querySelector('#t-pause')!.addEventListener('click', () => h.pause());
  }

  /** Label the buttons for the selected tool. */
  setTool(action: string, action2: string | undefined, onFoot: boolean): void {
    this.swingBtn.textContent = action;
    this.act2Btn.textContent = action2 ?? '';
    this.act2Btn.classList.toggle('hidden', !action2);
    this.jumpBtn.classList.toggle('hidden', !onFoot);
  }

  show(on: boolean): void {
    this.root.classList.toggle('hidden', !on);
    if (!on) this.reset();
  }

  reset(): void {
    this.stickId = -1;
    this.swingId = -1;
    this.lookIds.clear();
    this.stickBase.classList.remove('active');
    this.swingBtn.classList.remove('held');
    this.h.move(0, 0);
  }

  private down(e: PointerEvent): void {
    const t = e.target as HTMLElement;
    if (t.id === 't-jump' || t.id === 't-pause' || t.id === 't-act2') return;
    e.preventDefault();
    if (t.id === 't-swing') {
      if (this.swingId !== -1) return;
      this.swingId = e.pointerId;
      this.lookIds.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.swingBtn.classList.add('held');
      this.h.swingDown();
      return;
    }
    if (e.clientX < window.innerWidth * 0.45 && this.stickId === -1) {
      this.stickId = e.pointerId;
      this.stickOrigin = { x: e.clientX, y: e.clientY };
      this.stickBase.style.left = `${e.clientX}px`;
      this.stickBase.style.top = `${e.clientY}px`;
      this.stickBase.classList.add('active');
      this.setKnob(0, 0);
      return;
    }
    this.lookIds.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  private moveEv(e: PointerEvent): void {
    if (e.pointerId === this.stickId) {
      e.preventDefault();
      let dx = e.clientX - this.stickOrigin.x;
      let dy = e.clientY - this.stickOrigin.y;
      const d = Math.hypot(dx, dy);
      if (d > STICK_RADIUS) {
        dx *= STICK_RADIUS / d;
        dy *= STICK_RADIUS / d;
      }
      this.setKnob(dx, dy);
      this.h.move(dx / STICK_RADIUS, -dy / STICK_RADIUS);
      return;
    }
    const last = this.lookIds.get(e.pointerId);
    if (last) {
      e.preventDefault();
      this.h.look((e.clientX - last.x) * LOOK_SCALE, (e.clientY - last.y) * LOOK_SCALE);
      last.x = e.clientX;
      last.y = e.clientY;
    }
  }

  private up(e: PointerEvent): void {
    if (e.pointerId === this.stickId) {
      this.stickId = -1;
      this.stickBase.classList.remove('active');
      this.setKnob(0, 0);
      this.h.move(0, 0);
    }
    if (e.pointerId === this.swingId) {
      this.swingId = -1;
      this.swingBtn.classList.remove('held');
      this.h.swingUp();
    }
    this.lookIds.delete(e.pointerId);
  }

  private setKnob(dx: number, dy: number): void {
    this.stickKnob.style.transform = `translate(${dx}px, ${dy}px)`;
  }
}
