import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { startServer } from '../server/index.mjs';

let failed = 0;
let activeToken = '';

const rawFetch = globalThis.fetch;
const fetch = (url, init = {}) => {
  const headers = new Headers(init.headers || {});
  if (activeToken && !headers.has('X-Alexandria-Token')) {
    headers.set('X-Alexandria-Token', activeToken);
  }
  return rawFetch(url, { ...init, headers });
};

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.stack ? err.stack : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

async function withServer(fn) {
  const archiveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-scholar-api-'));
  const srv = await startServer({ archiveDir, port: 0, host: '127.0.0.1' });
  const baseUrl = srv.url || `http://127.0.0.1:${srv.port}`;
  const prevToken = activeToken;
  activeToken = srv.token || '';
  try {
    await fn({ archiveDir, baseUrl, port: srv.port });
  } finally {
    activeToken = prevToken;
    await srv.close();
    await fs.rm(archiveDir, { recursive: true, force: true });
  }
}

async function seedLibraryBook(archiveDir) {
  const bookDir = path.join(archiveDir, 'books', 'w-phaedrus');
  await fs.mkdir(path.join(bookDir, 'text'), { recursive: true });
  await fs.writeFile(
    path.join(bookDir, 'meta.json'),
    JSON.stringify({
      id: 'w-phaedrus',
      title: 'Phaedrus',
      author: 'Plato',
      translator: 'Benjamin Jowett',
      year: -370,
      yearLabel: 'c. 370 BC',
    }, null, 2),
    'utf8'
  );
  await fs.writeFile(
    path.join(bookDir, 'text', '001.json'),
    JSON.stringify({
      id: 't-phaedrus-1',
      title: 'The Myth of Theuth',
      blocks: [
        {
          id: 't-phaedrus-1:1',
          n: 1,
          type: 'para',
          text: 'This discovery of yours will create forgetfulness in the learners’ souls, because they will not use their memories.',
        },
        {
          id: 't-phaedrus-1:2',
          n: 2,
          type: 'para',
          text: 'They will trust to the external written characters and not remember of themselves.',
        },
      ],
    }, null, 2),
    'utf8'
  );
}

function rawHttpGet(port, rawPath) {
  return new Promise((resolve, reject) => {
    const headers = activeToken ? { 'X-Alexandria-Token': activeToken } : {};
    const req = http.request({ host: '127.0.0.1', port, method: 'GET', path: rawPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

await check('Empty archive returns clean empty collections, built-in styles, and 404s', async () => {
  await withServer(async ({ baseUrl }) => {
    const sourcesRes = await fetch(`${baseUrl}/api/scholar/sources`);
    assert.equal(sourcesRes.status, 200);
    const sourcesBody = await sourcesRes.json();
    assert.deepEqual(sourcesBody.sources, []);
    assert.deepEqual(sourcesBody.picker, []);

    const stylesRes = await fetch(`${baseUrl}/api/scholar/styles`);
    assert.equal(stylesRes.status, 200);
    const stylesBody = await stylesRes.json();
    const ids = stylesBody.styles.map((s) => s.id);
    assert.ok(ids.includes('chicago-note-bibliography'));
    assert.ok(ids.includes('chicago-author-date'));
    assert.ok(ids.includes('mla'));
    assert.ok(ids.includes('apa'));

    const quotesRes = await fetch(`${baseUrl}/api/scholar/quotations`);
    assert.equal(quotesRes.status, 200);
    assert.deepEqual((await quotesRes.json()).quotations, []);

    const projRes = await fetch(`${baseUrl}/api/scholar/projects`);
    assert.equal(projRes.status, 200);
    assert.deepEqual((await projRes.json()).projects, []);

    assert.equal((await fetch(`${baseUrl}/api/scholar/sources/missing`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/scholar/projects/missing`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/scholar/projects/missing/notes`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/api/scholar/quotations/q-999`)).status, 404);
  });
});

await check('Sources CRUD, from-work linking, Studio picker ranking, and trash on delete', async () => {
  await withServer(async ({ archiveDir, baseUrl }) => {
    await seedLibraryBook(archiveDir);

    // Link real library book with empty body
    const fromWork = await fetch(`${baseUrl}/api/scholar/sources/from-work/w-phaedrus`, { method: 'POST' });
    assert.equal(fromWork.status, 201);
    const fwBody = await fromWork.json();
    assert.equal(fwBody.created, true);
    assert.equal(fwBody.source['x-alexandria'].workId, 'w-phaedrus');
    assert.equal(fwBody.source.issued, undefined, 'Translation without translationYear must not fabricate issued date');
    assert.deepEqual(fwBody.source['original-date'], { 'date-parts': [[-370]] });

    // Second call returns existing without duplicating
    const fromWork2 = await fetch(`${baseUrl}/api/scholar/sources/from-work/w-phaedrus`, { method: 'POST' });
    assert.equal(fromWork2.status, 200);
    assert.equal((await fromWork2.json()).created, false);

    // Manual source with non-ASCII citation-key
    const createRes = await fetch(`${baseUrl}/api/scholar/sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'melville-1851',
        type: 'book',
        title: 'Moby-Dick',
        author: [{ family: 'Melville', given: 'Herman' }],
        issued: { 'date-parts': [[1851]] },
      }),
    });
    assert.equal(createRes.status, 201);

    // Studio citation picker query
    const pickRes = await fetch(`${baseUrl}/api/scholar/sources?q=phaedrus`);
    assert.equal(pickRes.status, 200);
    const pickBody = await pickRes.json();
    assert.equal(pickBody.picker.length, 1);
    assert.equal(pickBody.picker[0].title, 'Phaedrus');
    assert.equal(pickBody.picker[0].author, 'Plato');
    assert.equal(pickBody.picker[0].workId, 'w-phaedrus');

    // Update and delete (moves to trash)
    const patchRes = await fetch(`${baseUrl}/api/scholar/sources/melville-1851`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ publisher: 'Harper & Brothers' }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).source.publisher, 'Harper & Brothers');

    const delRes = await fetch(`${baseUrl}/api/scholar/sources/melville-1851`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    const delBody = await delRes.json();
    assert.ok(delBody.trashedTo.startsWith('trash/scholar/sources/'));
    assert.equal((await fetch(`${baseUrl}/api/scholar/sources/melville-1851`)).status, 404);
  });
});

await check('BibTeX/RIS/Zotero ZIP import, safe attachment serving, and bibliography export', async () => {
  await withServer(async ({ archiveDir, baseUrl }) => {
    // BibTeX import via JSON with omitted format (auto-detect) and explicit format:"auto"
    const bibAutoRes = await fetch(`${baseUrl}/api/scholar/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: '@book{plato-phaedrus, author={Plato}, title={Phaedrus}, year={2011}, origdate={-370}}',
      }),
    });
    assert.equal(bibAutoRes.status, 200);
    const bibBody = await bibAutoRes.json();
    assert.equal(bibBody.imported.length, 1);

    // Plain-text RIS upload without ?format= also auto-detects, and octet-stream with ?format=bibtex parses BibTeX
    const risPlain = await fetch(`${baseUrl}/api/scholar/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'TY  - BOOK\nID  - aristotle-poetics\nTI  - Poetics\nAU  - Aristotle\nPY  - 1980\nER  - \n',
    });
    assert.equal(risPlain.status, 200);
    assert.equal((await risPlain.json()).imported.length, 1);

    const octBib = await fetch(`${baseUrl}/api/scholar/import?format=bibtex`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: '@book{oct-bib, author={Homer}, title={Odyssey}, year={1996}}',
    });
    assert.equal(octBib.status, 200);
    assert.equal((await octBib.json()).imported.length, 1);

    // Zotero ZIP upload with both a PDF and an HTML snapshot
    const zip = new AdmZip();
    zip.addFile(
      'export/export.bib',
      Buffer.from(
        '@article{reuss2019, author={Reuss, Tobias}, title={Phantom Reefs}, journal={JHG}, year={2019}, file={Paper:files/1/paper.pdf:application/pdf;Snapshot:files/1/snap.html:text/html}}',
        'utf8'
      )
    );
    zip.addFile('export/files/1/paper.pdf', Buffer.from('%PDF-1.4\nfake-pdf'));
    zip.addFile('export/files/1/snap.html', Buffer.from('<html><script>alert(1)</script></html>'));

    const zipRes = await fetch(`${baseUrl}/api/scholar/import?onDuplicate=overwrite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip', 'X-Filename': 'zotero.zip' },
      body: zip.toBuffer(),
    });
    assert.equal(zipRes.status, 200);
    const zipBody = await zipRes.json();
    assert.equal(zipBody.imported.length, 1);
    assert.equal(zipBody.imported[0]['x-alexandria'].attachments.length, 2);

    // Serve PDF inline with nosniff + sandbox CSP; serve HTML as forced download
    const pdfRes = await fetch(`${baseUrl}/api/scholar/files/reuss2019/paper.pdf`);
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
    assert.equal(pdfRes.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(pdfRes.headers.get('content-security-policy').includes('sandbox'));
    assert.ok(pdfRes.headers.get('content-disposition').startsWith('inline;'));
    assert.equal(await pdfRes.text(), '%PDF-1.4\nfake-pdf');

    const htmlRes = await fetch(`${baseUrl}/api/scholar/files/reuss2019/snap.html`);
    assert.equal(htmlRes.status, 200);
    assert.ok(htmlRes.headers.get('content-disposition').startsWith('attachment;'));

    // Hand-placed non-Latin attachment filename serves cleanly with RFC 5987 Content-Disposition
    const greekDir = path.join(archiveDir, 'scholar', 'files', 'reuss2019');
    await fs.writeFile(path.join(greekDir, 'Πλάτων.pdf'), Buffer.from('%PDF-1.4\ngreek'));
    const greekRes = await fetch(`${baseUrl}/api/scholar/files/reuss2019/${encodeURIComponent('Πλάτων.pdf')}`);
    assert.equal(greekRes.status, 200);
    assert.ok(greekRes.headers.get('content-disposition').includes("filename*=UTF-8''"));

    // Export as BibTeX JSON and raw download
    const expJson = await fetch(`${baseUrl}/api/scholar/export?format=bibtex`);
    assert.equal(expJson.status, 200);
    const expData = await expJson.json();
    assert.equal(expData.count, 4);
    assert.ok(expData.content.includes('@book{plato-phaedrus'));

    // Zotero directory import via JSON { dirPath }
    const zDir = await fs.mkdtemp(path.join(os.tmpdir(), 'alex-zdir-api-'));
    try {
      await fs.mkdir(path.join(zDir, 'files', '1'), { recursive: true });
      await fs.writeFile(path.join(zDir, 'files', '1', 'note.txt'), 'excerpt', 'utf8');
      await fs.writeFile(
        path.join(zDir, 'export.bib'),
        '@book{zdir1, author={Borges, Jorge Luis}, title={Ficciones}, year={1944}, file={Excerpt:files/1/note.txt:text/plain}}',
        'utf8'
      );
      const zDirRes = await fetch(`${baseUrl}/api/scholar/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dirPath: zDir }),
      });
      assert.equal(zDirRes.status, 200);
      const zDirBody = await zDirRes.json();
      assert.equal(zDirBody.imported.length, 1);
      assert.equal(zDirBody.imported[0]['x-alexandria'].attachments.length, 1);
    } finally {
      await fs.rm(zDir, { recursive: true, force: true });
    }

    const expDl = await fetch(`${baseUrl}/api/scholar/export?format=ris&download=1`);
    assert.equal(expDl.status, 200);
    assert.ok(expDl.headers.get('content-disposition').includes('alexandria-sources.ris'));
    assert.ok((await expDl.text()).includes('TY  - BOOK'));
  });
});

await check('Live citation rendering, multi-chapter note continuity, and custom CSL upload/delete', async () => {
  await withServer(async ({ archiveDir, baseUrl }) => {
    await fetch(`${baseUrl}/api/scholar/sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'plato-phaedrus',
        type: 'book',
        title: 'Phaedrus',
        author: [{ family: 'Plato' }],
        issued: { 'date-parts': [[2011]] },
      }),
    });

    // Create a 2-chapter manuscript so chapter 2 continues note numbering from chapter 1
    const msDir = path.join(archiveDir, 'manuscripts', 'ms-essay');
    await fs.mkdir(msDir, { recursive: true });
    await fs.writeFile(
      path.join(msDir, 'manuscript.json'),
      JSON.stringify({
        id: 'ms-essay',
        title: 'Essay',
        chapters: [
          { id: 'ms-essay/01', n: 1, title: 'One', file: '01-one.md' },
          { id: 'ms-essay/02', n: 2, title: 'Two', file: '02-two.md' },
        ],
      }),
      'utf8'
    );
    await fs.writeFile(path.join(msDir, '01-one.md'), 'Opening [@plato-phaedrus, 274b].\n', 'utf8');
    const ch2Md = 'Later [@plato-phaedrus, 275a].\n';
    await fs.writeFile(path.join(msDir, '02-two.md'), ch2Md, 'utf8');

    const renderRes = await fetch(`${baseUrl}/api/scholar/citations/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        markdown: ch2Md,
        style: 'chicago-note-bibliography',
        manuscriptId: 'ms-essay',
        chapterId: 'ms-essay/02',
      }),
    });
    assert.equal(renderRes.status, 200);
    const rendered = await renderRes.json();
    assert.equal(rendered.citations.length, 1);
    assert.equal(rendered.citations[0].noteNumber, 2);
    assert.equal(rendered.citations[0].label, '2');
    assert.equal(ch2Md.slice(rendered.citations[0].start, rendered.citations[0].end), '[@plato-phaedrus, 275a]');
    assert.ok(Array.isArray(rendered.citations[0].runs));
    assert.equal(rendered.bibliography.length, 1);

    // Upload a custom CSL style via raw XML, render with it, then delete it (built-in cannot be deleted)
    const customXml = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">
  <info><title>Mini Test Style</title><id>http://example.org/mini</id></info>
  <citation><layout prefix="[" suffix="]"><text variable="title"/></layout></citation>
  <bibliography><layout><text variable="title"/></layout></bibliography>
</style>`;
    const upStyle = await fetch(`${baseUrl}/api/scholar/styles?id=mini-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/xml' },
      body: customXml,
    });
    assert.equal(upStyle.status, 201);
    assert.equal((await upStyle.json()).style.id, 'mini-test');

    const customRender = await fetch(`${baseUrl}/api/scholar/citations/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: 'See [@plato-phaedrus].', style: 'mini-test' }),
    });
    assert.equal(customRender.status, 200);
    assert.equal((await customRender.json()).citations[0].label, '[Phaedrus]');

    // Studio shorthand endpoints: GET /api/sources, GET /api/styles, POST /api/works/:id/source, POST /api/manuscripts/:id/citations
    await seedLibraryBook(archiveDir);
    const shortSources = await (await fetch(`${baseUrl}/api/sources?q=plato`)).json();
    assert.ok(Array.isArray(shortSources) && shortSources.length === 1);
    assert.equal(shortSources[0].key, 'plato-phaedrus');

    const shortStyles = await (await fetch(`${baseUrl}/api/styles`)).json();
    assert.ok(Array.isArray(shortStyles) && shortStyles.some((s) => s.id === 'chicago-note-bibliography' && s.name));

    const workSrc = await fetch(`${baseUrl}/api/works/w-phaedrus/source`, { method: 'POST' });
    assert.equal(workSrc.status, 201);
    assert.equal((await workSrc.json()).source['x-alexandria'].workId, 'w-phaedrus');

    const liveCh2 = 'Later [@plato-phaedrus, 275a] and [@unknown-key].\n';
    const msCiteRes = await fetch(`${baseUrl}/api/manuscripts/ms-essay/citations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts: { '02': liveCh2 } }),
    });
    assert.equal(msCiteRes.status, 200);
    const msCite = await msCiteRes.json();
    assert.equal(msCite.style, 'chicago-note-bibliography');
    assert.equal(msCite.chapters['02'].length, 2);
    assert.equal(msCite.chapters['02'][0].text, '2');
    assert.equal(liveCh2.slice(msCite.chapters['02'][0].from, msCite.chapters['02'][0].to), '[@plato-phaedrus, 275a]');
    assert.ok(msCite.chapters['02'][0].note.includes('275a'));
    assert.equal(msCite.chapters['02'][1].missing, true);
    assert.equal(msCite.works.length, 1);
    assert.ok(msCite.works[0].html && msCite.works[0].text);

    // Cross-chapter footnote reading order: citation inside user footnote in chapter 1 must NOT steal Ibid. from later body citation
    await fetch(`${baseUrl}/api/scholar/sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'alpha', type: 'book', title: 'Alpha', author: [{ family: 'Abel', given: 'Ann' }] }),
    });
    await fetch(`${baseUrl}/api/scholar/sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'beta', type: 'book', title: 'Beta', author: [{ family: 'Berg', given: 'Bo' }] }),
    });
    const fnMsDir = path.join(archiveDir, 'manuscripts', 'ms-fn-order');
    await fs.mkdir(fnMsDir, { recursive: true });
    await fs.writeFile(
      path.join(fnMsDir, 'manuscript.json'),
      JSON.stringify({
        id: 'ms-fn-order',
        title: 'Footnote Order',
        chapters: [
          { id: 'ms-fn-order/01', n: 1, title: 'One', file: '01-one.md' },
          { id: 'ms-fn-order/02', n: 2, title: 'Two', file: '02-two.md' },
        ],
      }),
      'utf8'
    );
    await fs.writeFile(path.join(fnMsDir, '01-one.md'), 'One.[^a] Two [@beta, 2].\n\n[^a]: See [@alpha, 1].\n', 'utf8');
    await fs.writeFile(path.join(fnMsDir, '02-two.md'), 'Three [@alpha, 9].\n', 'utf8');

    const fnAlphaRes = await (await fetch(`${baseUrl}/api/manuscripts/ms-fn-order/citations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts: { '02': 'Three [@alpha, 9].\n' } }),
    })).json();
    assert.ok(!fnAlphaRes.chapters['02'][0].note.includes('Ibid.'), `Expected short note for alpha, got: ${fnAlphaRes.chapters['02'][0].note}`);
    assert.ok(fnAlphaRes.chapters['02'][0].note.includes('Alpha'));

    const fnBetaRes = await (await fetch(`${baseUrl}/api/manuscripts/ms-fn-order/citations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts: { '02': 'Three [@beta, 9].\n' } }),
    })).json();
    assert.ok(fnBetaRes.chapters['02'][0].note.includes('Ibid.'), `Expected Ibid. for beta, got: ${fnBetaRes.chapters['02'][0].note}`);

    // Issue #37: hard-wrapped unindented continuation lines & 1-3 space indented footnote definitions match citations.mjs
    await fs.writeFile(
      path.join(fnMsDir, '01-one.md'),
      'One.[^a] Two [@beta, 2].\n\n  [^a]: Note text wrapped\n1851. See [@alpha, 1].\n',
      'utf8'
    );
    const wrappedAlpha = await (await fetch(`${baseUrl}/api/manuscripts/ms-fn-order/citations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts: { '02': 'Three [@alpha, 9].\n' } }),
    })).json();
    assert.ok(!wrappedAlpha.chapters['02'][0].note.includes('Ibid.'), `Expected short note for alpha after wrapped footnote, got: ${wrappedAlpha.chapters['02'][0].note}`);
    const wrappedBeta = await (await fetch(`${baseUrl}/api/manuscripts/ms-fn-order/citations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ texts: { '02': 'Three [@beta, 9].\n' } }),
    })).json();
    assert.ok(wrappedBeta.chapters['02'][0].note.includes('Ibid.'), `Expected Ibid. for beta after wrapped footnote, got: ${wrappedBeta.chapters['02'][0].note}`);

    // Issue #37: custom style copied from a built-in style reports its saved custom style id
    const mlaCopyXml = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">
  <info><title>MLA Copy</title><id>http://www.zotero.org/styles/mla</id></info>
  <citation><layout prefix="(" suffix=")"><text variable="title"/></layout></citation>
  <bibliography><layout><text variable="title"/></layout></bibliography>
</style>`;
    const upMine = await fetch(`${baseUrl}/api/scholar/styles?id=mine`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/xml' },
      body: mlaCopyXml,
    });
    assert.equal(upMine.status, 201);
    const mineRender = await (await fetch(`${baseUrl}/api/scholar/citations/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: 'See [@plato-phaedrus].', style: 'mine' }),
    })).json();
    assert.equal(mineRender.style.id, 'mine');
    await fetch(`${baseUrl}/api/scholar/styles/mine`, { method: 'DELETE' });

    assert.equal((await fetch(`${baseUrl}/api/scholar/styles/apa`, { method: 'DELETE' })).status, 400);
    const delStyle = await fetch(`${baseUrl}/api/scholar/styles/mini-test`, { method: 'DELETE' });
    assert.equal(delStyle.status, 200);
    assert.ok((await delStyle.json()).trashedTo.startsWith('trash/scholar/styles/'));
  });
});

await check('Quotations copy, resolve back to #reader/<text>?at=<block>, verify exact & tampered, and delete', async () => {
  await withServer(async ({ archiveDir, baseUrl }) => {
    await seedLibraryBook(archiveDir);
    await fetch(`${baseUrl}/api/scholar/sources/from-work/w-phaedrus`, { method: 'POST' });

    const copyRes = await fetch(`${baseUrl}/api/scholar/quotations/copy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workId: 'w-phaedrus',
        textId: 't-phaedrus-1',
        blockId: 't-phaedrus-1:1',
        quote: 'This discovery of yours will create forgetfulness',
        page: '275a',
      }),
    });
    assert.equal(copyRes.status, 201);
    const copied = await copyRes.json();
    assert.match(copied.quotation.id, /^q-\d{16}$/);

    // Resolve by id and by marker
    const resById = await fetch(`${baseUrl}/api/scholar/quotations/${copied.quotation.id}`);
    assert.equal(resById.status, 200);
    const target = await resById.json();
    assert.equal(target.exists, true);
    assert.equal(target.route, '#reader/t-phaedrus-1?at=t-phaedrus-1:1');

    const resByMarker = await fetch(`${baseUrl}/api/scholar/quotations/resolve?marker=${encodeURIComponent(copied.marker)}`);
    assert.equal(resByMarker.status, 200);
    assert.equal((await resByMarker.json()).route, '#reader/t-phaedrus-1?at=t-phaedrus-1:1');

    // Verify exact and tampered
    const verifyOk = await fetch(`${baseUrl}/api/scholar/quotations/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: `Plato writes ${copied.markdown}` }),
    });
    assert.equal(verifyOk.status, 200);
    assert.equal((await verifyOk.json()).ok, true);

    const verifyBad = await fetch(`${baseUrl}/api/scholar/quotations/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: copied.markdown.replace('forgetfulness', 'clarity') }),
    });
    assert.equal(verifyBad.status, 200);
    const badReport = await verifyBad.json();
    assert.equal(badReport.ok, false);
    assert.equal(badReport.changed, 1);

    // Delete quotation -> trash
    const delQ = await fetch(`${baseUrl}/api/scholar/quotations/${copied.quotation.id}`, { method: 'DELETE' });
    assert.equal(delQ.status, 200);
    assert.ok((await delQ.json()).trashedTo.startsWith('trash/scholar/quotations/'));
  });
});

await check('Research projects & notes HTTP CRUD, filtering, and DOI/ISBN lookup disclosure & refusal', async () => {
  await withServer(async ({ baseUrl }) => {
    const pRes = await fetch(`${baseUrl}/api/scholar/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Writing & Memory', description: 'Phaedrus research' }),
    });
    assert.equal(pRes.status, 201);
    const { project } = await pRes.json();

    const nRes = await fetch(`${baseUrl}/api/scholar/projects/${project.id}/notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'claim',
        title: 'External marks weaken inner recall',
        tags: ['memory'],
        links: [{ ref: 't-phaedrus-1:1', workId: 'w-phaedrus', page: '275a', relation: 'supports' }],
        body: 'Thamus warns Theuth directly.',
      }),
    });
    assert.equal(nRes.status, 201);
    const { note } = await nRes.json();

    const listNotes = await fetch(`${baseUrl}/api/scholar/projects/${project.id}/notes?kind=claim&q=Thamus`);
    assert.equal(listNotes.status, 200);
    assert.equal((await listNotes.json()).notes.length, 1);

    const patchNote = await fetch(`${baseUrl}/api/scholar/projects/${project.id}/notes/${note.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'supported' }),
    });
    assert.equal(patchNote.status, 200);
    assert.equal((await patchNote.json()).note.status, 'supported');

    const delNote = await fetch(`${baseUrl}/api/scholar/projects/${project.id}/notes/${note.id}`, { method: 'DELETE' });
    assert.equal(delNote.status, 200);
    assert.ok((await delNote.json()).trashedTo.startsWith('trash/scholar/notes/'));

    const delProj = await fetch(`${baseUrl}/api/scholar/projects/${project.id}`, { method: 'DELETE' });
    assert.equal(delProj.status, 200);

    // Offline DOI & ISBN lookup info + refusal without confirm: true
    const doiInfo = await fetch(`${baseUrl}/api/scholar/lookup/info?doi=10.1016/j.jhg.2019.01.004`);
    assert.equal(doiInfo.status, 200);
    assert.equal((await doiInfo.json()).service.name, 'Crossref');

    const isbnInfo = await fetch(`${baseUrl}/api/scholar/lookup/info?isbn=978-0-521-84776-6`);
    assert.equal(isbnInfo.status, 200);
    assert.equal((await isbnInfo.json()).service.name, 'Open Library');

    const refused = await fetch(`${baseUrl}/api/scholar/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doi: '10.1016/j.jhg.2019.01.004', confirm: false }),
    });
    assert.equal(refused.status, 400);
    assert.ok((await refused.json()).error.includes('Crossref'));
  });
});

await check('A source that was looked up is taken in, once', async () => {
  await withServer(async ({ baseUrl }) => {
    // Crossref, without the network.
    const message = { type: 'journal-article', title: ['Phantom Reefs'], author: [{ given: 'Tobias', family: 'Reuss' }], issued: { 'date-parts': [[2019, 6, 1]] }, DOI: '10.1016/j.jhg.2019.01.004' };
    globalThis.fetch = async (url) => {
      assert.match(String(url), /^https:\/\/api\.crossref\.org\//);
      return new Response(JSON.stringify({ message }), { headers: { 'Content-Type': 'application/json' } });
    };
    try {
      const take = () => fetch(`${baseUrl}/api/scholar/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doi: '10.1016/j.jhg.2019.01.004', confirm: true, save: true, onDuplicate: 'skip' }),
      });
      const first = await take();
      const { saved, error } = await first.json();
      assert.deepEqual([first.status, error, saved?.title], [201, undefined, 'Phantom Reefs']);
      assert.equal((await take()).status, 409, 'it is there already');
      const { sources } = await (await fetch(`${baseUrl}/api/scholar/sources`)).json();
      assert.deepEqual(sources.map((s) => s.id), [saved.id]);
    } finally {
      globalThis.fetch = rawFetch;
    }
  });
});

await check('Bad inputs, path traversal, and wrong HTTP methods return clean 400/405 errors', async () => {
  await withServer(async ({ baseUrl, port }) => {
    const trav = await rawHttpGet(port, '/api/scholar/sources/..%2F..%2Fetc%2Fpasswd');
    assert.equal(trav.status, 400);

    const badDup = await fetch(`${baseUrl}/api/scholar/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '@book{a, title={A}}', onDuplicate: 'explode' }),
    });
    assert.equal(badDup.status, 400);

    const badRender = await fetch(`${baseUrl}/api/scholar/citations/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown: 'hi', firstNote: 0 }),
    });
    assert.equal(badRender.status, 400);

    const badIsbn = await fetch(`${baseUrl}/api/scholar/lookup/info?isbn=978-0-521-84776-0`);
    assert.equal(badIsbn.status, 400);

    const badResolve = await fetch(`${baseUrl}/api/scholar/quotations/resolve`);
    assert.equal(badResolve.status, 400);

    const badMethod = await fetch(`${baseUrl}/api/scholar/styles`, { method: 'PATCH' });
    assert.equal(badMethod.status, 405);
  });
});

if (failed > 0) {
  console.log(`scholar-api: ${failed} failed`);
  process.exit(1);
}
console.log('scholar-api: all passed');
