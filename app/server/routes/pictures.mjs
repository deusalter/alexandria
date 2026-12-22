import { notifyArchiveChanged } from '../archive.mjs';
import { addPicture, getPicture, listPictures, MAX_PICTURE_BYTES } from '../manuscripts/pictures.mjs';
import { manuscriptDir } from '../manuscripts/paths.mjs';

export const routes = [
  {
    method: 'POST',
    path: '/api/manuscripts/:id/pictures',
    paramLabels: { id: 'manuscript id' },
    async handler(req, res, { archiveDir, params, query, readRawBody, sendJson }) {
      const kept = await addPicture(archiveDir, params.id, await readRawBody(req, MAX_PICTURE_BYTES), query.get('name') || '');
      await notifyArchiveChanged(archiveDir, [`manuscripts/${params.id}/${kept.src}`]).catch(() => {});
      sendJson(res, 201, kept);
    },
  },
  {
    method: 'GET',
    path: '/api/manuscripts/:id/pictures',
    paramLabels: { id: 'manuscript id' },
    async handler(_req, res, { archiveDir, params, sendJson }) {
      sendJson(res, 200, { pictures: await listPictures(manuscriptDir(archiveDir, params.id)) });
    },
  },
  {
    method: 'GET',
    path: '/api/manuscripts/:id/pictures/:name',
    paramLabels: { id: 'manuscript id', name: 'picture name' },
    async handler(_req, res, { archiveDir, params, httpError }) {
      const picture = await getPicture(manuscriptDir(archiveDir, params.id), params.name);
      if (!picture) throw httpError(404, 'This picture is not in the archive.');
      res.writeHead(200, { 'Content-Type': picture.mime, 'Content-Length': String(picture.data.length), 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
      res.end(picture.data);
    },
  },
];
