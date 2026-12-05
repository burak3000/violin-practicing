// Preload script: the one place the renderer is given anything from the main
// process. It exposes a single, narrow function -- not ipcRenderer itself --
// so the page cannot send arbitrary IPC messages.
//
// See the Electron documentation for details on how to use preload scripts:
// https://www.electronjs.org/docs/latest/tutorial/process-model#preload-scripts
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('violinDesktop', {
  /**
   * Ask the main process to keep (true) or stop keeping (false) the display
   * awake. Used while audio capture is running, so the screen does not turn
   * off in the middle of a practice session. See main.ts and
   * src/keep-awake.ts.
   */
  setKeepScreenAwake: (on: boolean): void => {
    ipcRenderer.send('keep-screen-awake:set', on);
  },
});
