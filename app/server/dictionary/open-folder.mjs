// A folder shown in the computer's own file manager, when you ask for it.
import { spawn } from 'node:child_process';

/** An object, so that a test can stand in for it: a test must not open windows. */
export const system = {
  open(dir) {
    const program = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    // Explorer reads commas as separators unless the path is quoted; a Windows path cannot hold a quote.
    const args = process.platform === 'win32' ? [`"${dir}"`] : [dir];
    return new Promise((done) => {
      const child = spawn(program, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: true });
      child.once('error', () => done(false));
      child.once('spawn', () => { child.unref(); done(true); });
    });
  },
};
