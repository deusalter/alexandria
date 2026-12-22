import { getState } from '../writes.mjs';
import { wrapState } from '../http.mjs';

// What the page needs before its first paint: the state as you left it, and your theme put on, so that
// a night theme does not open with a flash of day. With no light chosen for it, a theme's own first one shows.
const script = state => `{
  const state = window.ALEXANDRIA_STATE = ${JSON.stringify(state)}, page = document.documentElement.dataset;
  if (typeof state.theme === 'string') page.theme = state.theme; // else the first one, which the page names itself
  const light = state['light.computer'] === true ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day') : state['light.' + page.theme];
  if (typeof light === 'string') page.light = light; else delete page.light;
}
`;

export const routes = [
  {
    method: 'GET',
    path: '/api/start.js',
    async handler(_req, res, { archiveDir }) {
      const { state } = wrapState(await getState(archiveDir));
      const body = Buffer.from(script(state), 'utf8');
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Content-Length': String(body.length),
        'Cache-Control': 'no-store',
      });
      res.end(body);
    },
  },
];
