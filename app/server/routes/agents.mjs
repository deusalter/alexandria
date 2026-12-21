import { listAgents, handleSummon } from '../agents.mjs';
import { handleArrange } from '../arrange.mjs';
import { buildMcpCommands } from '../mcp/index.mjs';

export const routes = [
  {
    method: 'GET',
    path: '/api/agents',
    async handler(_req, res, { sendJson }) {
      const agents = await listAgents();
      sendJson(res, 200, agents);
    },
  },
  {
    method: 'GET',
    path: '/api/mcp/commands',
    async handler(_req, res, { archiveDir, sendJson }) {
      sendJson(res, 200, buildMcpCommands(archiveDir));
    },
  },
  {
    method: 'POST',
    path: '/api/summon',
    async handler(req, res, { archiveDir, readJsonBody }) {
      const body = await readJsonBody(req);
      await handleSummon(req, res, archiveDir, body);
    },
  },
  {
    method: 'POST',
    path: '/api/arrange',
    async handler(req, res, { archiveDir, readJsonBody }) {
      const body = await readJsonBody(req);
      await handleArrange(req, res, archiveDir, body);
    },
  },
];
