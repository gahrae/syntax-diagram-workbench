// Drag handles that resize parts of the page. Each handle works with the
// mouse (drag), the keyboard (arrow keys when focused) and double-click
// (back to the default size), and remembers its size in localStorage.

export interface SplitterOptions {
  /** The handle element (role="separator"). */
  handle: HTMLElement;
  /** 'x' for a handle between columns, 'y' for one between rows. */
  axis: 'x' | 'y';
  /** localStorage key for the size. */
  key: string;
  /** Size for a pointer position (clientX or clientY), before clamping. */
  fromPointer(pos: number): number;
  /** Smallest and largest sizes allowed right now. */
  limits(): [number, number];
  /** Current size, and how to apply one (or undefined for the default). */
  get(): number;
  set(size: number | undefined): void;
  /** Change per arrow-key press. */
  step: number;
  /** Arrow key that makes the size bigger: right for columns, up for the bottom panel. */
  growKey: 'ArrowRight' | 'ArrowLeft' | 'ArrowUp' | 'ArrowDown';
}

export function makeSplitter(o: SplitterOptions) {
  const clamp = (v: number) => {
    const [min, max] = o.limits();
    return Math.min(Math.max(v, min), Math.max(min, max));
  };
  const saved = Number(localStorage.getItem(o.key));
  if (saved) o.set(clamp(saved));

  const save = () => localStorage.setItem(o.key, String(Math.round(o.get() * 10) / 10));
  let dragging = false;
  let moved = false;
  let lastClick = 0;
  o.handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    moved = false;
    o.handle.setPointerCapture(e.pointerId);
    document.body.classList.add(o.axis === 'x' ? 'resizing-x' : 'resizing-y');
    e.preventDefault();
  });
  o.handle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    moved = true;
    o.set(clamp(o.fromPointer(o.axis === 'x' ? e.clientX : e.clientY)));
  });
  const stop = () => {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove('resizing-x', 'resizing-y');
    if (moved) {
      save();
      lastClick = 0;
      return;
    }
    // a double-click resets the size (detected here because preventing the
    // default on pointerdown stops the browser sending dblclick)
    const now = performance.now();
    if (now - lastClick < 400) {
      o.set(undefined);
      localStorage.removeItem(o.key);
      lastClick = 0;
    } else lastClick = now;
  };
  o.handle.addEventListener('pointerup', stop);
  o.handle.addEventListener('pointercancel', stop);
  o.handle.addEventListener('keydown', (e) => {
    const opposite = { ArrowRight: 'ArrowLeft', ArrowLeft: 'ArrowRight', ArrowUp: 'ArrowDown', ArrowDown: 'ArrowUp' }[o.growKey];
    const dir = e.key === o.growKey ? 1 : e.key === opposite ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    o.set(clamp(o.get() + dir * o.step));
    save();
  });
  // keep within limits when the window changes size
  window.addEventListener('resize', () => {
    if (localStorage.getItem(o.key)) o.set(clamp(o.get()));
  });
}
