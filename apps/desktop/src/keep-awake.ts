/**
 * Renderer side of "keep the screen on while practicing".
 *
 * The violin practice screen is mostly looked at, not touched: the player
 * is holding an instrument, so the mouse and keyboard stay idle for minutes
 * and the OS turns the display off at its normal timeout. The main process
 * (main.ts) can ask the OS not to, with Electron's powerSaveBlocker; this
 * module is how the renderer tells it when to start and stop. The bridge
 * itself is exposed by preload.ts.
 *
 * `window.violinDesktop` is absent when the renderer runs outside Electron
 * (a plain browser tab on the Vite dev server, or a test), so every call is
 * optional-chained and silently does nothing there.
 */

interface ViolinDesktopBridge {
  setKeepScreenAwake(on: boolean): void;
}

declare global {
  interface Window {
    violinDesktop?: ViolinDesktopBridge;
  }
}

let lastRequested = false;

/**
 * Keep the display awake (`true`) or let the OS sleep it as usual (`false`).
 * Only sends a message when the wanted state actually changes.
 */
export function setKeepScreenAwake(on: boolean): void {
  if (on === lastRequested) return;
  lastRequested = on;
  window.violinDesktop?.setKeepScreenAwake(on);
}
