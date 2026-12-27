import type { NavDirection } from '../input/gamepadManager.ts';

/**
 * Spatial focus manager for full controller (D-pad / Left Stick / A / B) and
 * keyboard (Arrows / WASD / Enter / Space / Esc) navigation across every menu.
 */
export class MenuNavigator {
  private container: HTMLElement | null = null;
  private focusedEl: HTMLElement | null = null;

  setContainer(container: HTMLElement | null, preferredSelector?: string): void {
    this.clearFocusClass();
    this.container = container;
    this.focusedEl = null;

    if (!container) return;

    const items = this.getItems();
    if (items.length === 0) return;

    const preferred = preferredSelector
      ? container.querySelector<HTMLElement>(preferredSelector)
      : null;

    const initial =
      preferred && items.includes(preferred) ? preferred : items[0]!;
    this.focusElement(initial, false);
  }

  getItems(): HTMLElement[] {
    if (!this.container) return [];
    const nodes = Array.from(
      this.container.querySelectorAll<HTMLElement>('[data-focusable]'),
    );
    return nodes.filter((el) => {
      if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') {
        return false;
      }
      if (el.hidden) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
  }

  focusElement(el: HTMLElement, scroll: boolean = true): void {
    this.clearFocusClass();
    this.focusedEl = el;
    el.classList.add('is-focused');
    el.focus({ preventScroll: true });
    if (scroll) {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  move(direction: NavDirection): void {
    const items = this.getItems();
    if (items.length === 0) return;

    if (!this.focusedEl || !items.includes(this.focusedEl)) {
      this.focusElement(items[0]!);
      return;
    }

    const currentRect = this.focusedEl.getBoundingClientRect();
    const cx = currentRect.left + currentRect.width / 2;
    const cy = currentRect.top + currentRect.height / 2;

    let best: HTMLElement | null = null;
    let bestScore = Number.POSITIVE_INFINITY;

    for (const candidate of items) {
      if (candidate === this.focusedEl) continue;
      const r = candidate.getBoundingClientRect();
      const tx = r.left + r.width / 2;
      const ty = r.top + r.height / 2;
      const dx = tx - cx;
      const dy = ty - cy;

      let primary = 0;
      let cross = 0;

      if (direction === 'up') {
        if (dy >= -4) continue;
        primary = -dy;
        cross = Math.abs(dx);
      } else if (direction === 'down') {
        if (dy <= 4) continue;
        primary = dy;
        cross = Math.abs(dx);
      } else if (direction === 'left') {
        if (dx >= -4) continue;
        primary = -dx;
        cross = Math.abs(dy);
      } else {
        if (dx <= 4) continue;
        primary = dx;
        cross = Math.abs(dy);
      }

      // Strongly favor items aligned along the navigation axis
      const score = primary + cross * 2.6;
      if (score < bestScore) {
        bestScore = score;
        best = candidate;
      }
    }

    if (best) {
      this.focusElement(best);
      return;
    }

    // Wrap smoothly in DOM order when hitting top/bottom/left/right edge
    const idx = items.indexOf(this.focusedEl);
    if (direction === 'down' || direction === 'right') {
      this.focusElement(items[(idx + 1) % items.length]!);
    } else {
      this.focusElement(items[(idx - 1 + items.length) % items.length]!);
    }
  }

  confirm(): boolean {
    const items = this.getItems();
    if (items.length === 0) return false;
    const target =
      this.focusedEl && items.includes(this.focusedEl)
        ? this.focusedEl
        : items[0]!;
    target.click();
    return true;
  }

  private clearFocusClass(): void {
    if (this.focusedEl) {
      this.focusedEl.classList.remove('is-focused');
    }
  }
}
