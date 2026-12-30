import { stickSpeed, stickTurn, type Caps } from "../shared/stick.ts";

/** Movement input: keyboard and mouse on desktop, a thumb stick and drag-to-look on touch screens. */
export class Controls {
  yaw = 0;
  pitch = 0;
  /** Multiplies how far a swipe or mouse move turns the view. */
  sensitivity = 1;
  /** While true nothing moves, for menus and shared pauses. */
  frozen = false;
  private keys = new Set<string>();
  private stick = { x: 0, y: 0 };
  /** Seconds to run on after the thumb leaves the stick; 0 stops at once. */
  coast = 0;
  private left = 0;
  get coasting() { return this.left > 0; }

  constructor(view: HTMLElement, pad: HTMLElement, ball: HTMLElement) {
    if (matchMedia("(pointer: coarse)").matches) document.body.classList.add("touch");
    addEventListener("keydown", (e) => this.keys.add(e.code));
    addEventListener("keyup", (e) => this.keys.delete(e.code));
    addEventListener("blur", () => this.keys.clear());
    const look = (dx: number, dy: number, k: number) => {
      if (this.frozen) return;
      this.yaw -= dx * k * this.sensitivity;
      this.pitch = Math.max(-1.3, Math.min(1.3, this.pitch - dy * k * this.sensitivity));
    };
    view.addEventListener("click", () => this.grab(view));
    addEventListener("mousemove", (e) => { if (document.pointerLockElement === view) look(e.movementX, e.movementY, 0.0022); });
    let finger: number | null = null, lx = 0, ly = 0;
    view.addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse" && finger === null) { finger = e.pointerId; lx = e.clientX; ly = e.clientY; } });
    addEventListener("pointermove", (e) => { if (e.pointerId === finger) { look(e.clientX - lx, e.clientY - ly, 0.005); lx = e.clientX; ly = e.clientY; } });
    const drop = (e: PointerEvent) => { if (e.pointerId === finger) finger = null; };
    addEventListener("pointerup", drop);
    addEventListener("pointercancel", drop);

    const move = (e: PointerEvent) => {
      const r = pad.getBoundingClientRect(), max = r.width / 2 - 18;
      let x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
      const d = Math.hypot(x, y);
      if (d > max) { x *= max / d; y *= max / d; }
      this.stick = { x: x / max, y: -y / max };
      ball.style.transform = `translate(${x}px, ${y}px)`;
    };
    const release = () => {
      // Running straight on, whichever way the thumb slid off.
      this.left = Math.hypot(this.stick.x, this.stick.y) > 0.5 ? this.coast : 0;
      this.stick = this.left ? { x: 0, y: 1 } : { x: 0, y: 0 }; ball.style.transform = ""; };
    pad.addEventListener("pointerdown", (e) => { pad.setPointerCapture(e.pointerId); this.left = 0; move(e); });
    pad.addEventListener("pointermove", (e) => { if (pad.hasPointerCapture(e.pointerId)) move(e); });
    pad.addEventListener("pointerup", release);
    pad.addEventListener("pointercancel", release);
  }

  /** Let the mouse steer the view. Browsers refuse this shortly after Esc; a click on the view works then. */
  grab(view: HTMLElement) {
    if (document.body.classList.contains("touch") || document.pointerLockElement) return;
    try { Promise.resolve(view.requestPointerLock?.()).catch(() => {}); } catch { /* not supported: arrow keys still turn */ }
  }

  /**
   * Direction relative to the view (length 1, or 0 when idle) and speed.
   * Steering with the stick or the arrow keys also turns the view.
   */
  read(dt: number, caps: Caps) {
    if (this.frozen) return { x: 0, y: 0, speed: 0 };
    if (this.left > 0 && ((this.left -= dt) <= 0 || !this.coast)) { this.left = 0; this.stick = { x: 0, y: 0 }; }
    const on = (...k: string[]) => (k.some((c) => this.keys.has(c)) ? 1 : 0);
    this.yaw += (on("ArrowLeft") - on("ArrowRight")) * 2.2 * dt;
    let x = on("KeyD") - on("KeyA"), y = on("KeyW", "ArrowUp") - on("KeyS", "ArrowDown");
    let speed = on("ShiftLeft", "ShiftRight") ? caps.run : caps.walk;
    if (caps.bike) speed = caps.bike;
    if (!x && !y) {
      ({ x, y } = this.stick);
      speed = stickSpeed(Math.hypot(x, y), caps);
      if (!speed) return { x: 0, y: 0, speed: 0 };
      this.yaw += stickTurn(x) * dt;
    }
    const len = Math.hypot(x, y);
    return { x: x / len, y: y / len, speed };
  }
}
