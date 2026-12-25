import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import { startServer } from '../server/index.mjs';
import { importEpubBuffer, importEpubFile } from '../server/epub.mjs';
import {
  IMPORT_LIMITS,
  resolveSafeImportPath,
  validateEpubZip,
  safeReadZipEntry,
  decodeXmlBuffer,
  assertSafeXml,
  inspectImageDimensions,
  validateEpubImages,
  sanitizeSvg,
  assertSafeSvg,
} from '../server/import-guard.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_DIR = path.resolve(__dirname, '..');

let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err && err.message ? err.message.replace(/\s+/g, ' ').trim() : String(err);
    console.log(`FAIL: ${name} — ${msg}`);
  }
}

async function expectStatusError(fn, allowedStatuses, label) {
  let caught = null;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, `${label}: expected error, but succeeded`);
  const statuses = Array.isArray(allowedStatuses) ? allowedStatuses : [allowedStatuses];
  assert.ok(
    statuses.includes(caught.statusCode),
    `${label}: expected status ${statuses.join('/')}, got ${caught.statusCode} (${caught.message})`
  );
  return caught;
}

function buildEpub({
  title = 'Security Test Book',
  opfPath = 'OEBPS/content.opf',
  containerXml = null,
  opfXml = null,
  ch1Xml = null,
  ncxXml = null,
  extraEntries = [],
} = {}) {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));

  const defaultContainer = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="${opfPath}" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
  zip.addFile('META-INF/container.xml', Buffer.from(containerXml ?? defaultContainer, 'utf8'));

  const opfDir = path.posix.dirname(opfPath);
  const ch1Path = opfDir && opfDir !== '.' ? `${opfDir}/ch1.xhtml` : 'ch1.xhtml';
  const ncxPath = opfDir && opfDir !== '.' ? `${opfDir}/toc.ncx` : 'toc.ncx';

  const ncxManifestItem = ncxXml
    ? '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
    : '';
  const spineTocAttr = ncxXml ? ' toc="ncx"' : '';

  const defaultOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="bookid" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>Test Author</dc:creator>
    <dc:language>en</dc:language>
    <dc:identifier id="bookid">urn:uuid:11111111-2222-3333-4444-555555555555</dc:identifier>
  </metadata>
  <manifest>
    ${ncxManifestItem}
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine${spineTocAttr}>
    <itemref idref="ch1"/>
  </spine>
</package>`;
  zip.addFile(opfPath, Buffer.from(opfXml ?? defaultOpf, 'utf8'));

  const defaultCh1 = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter One</title></head>
  <body>
    <h1>Chapter One</h1>
    <p>Benign literary prose recorded cleanly for testing.</p>
  </body>
</html>`;
  zip.addFile(ch1Path, Buffer.from(ch1Xml ?? defaultCh1, 'utf8'));

  if (ncxXml) {
    zip.addFile(ncxPath, Buffer.from(ncxXml, 'utf8'));
  }

  for (const extra of extraEntries) {
    const data = Buffer.isBuffer(extra.data) ? extra.data : Buffer.from(String(extra.data), 'utf8');
    zip.addFile(extra.name, data);
    if (extra.rawName) {
      const entry = zip.getEntries()[zip.getEntries().length - 1];
      entry.entryName = extra.rawName;
    }
    if (extra.stored) {
      const entry = zip.getEntries()[zip.getEntries().length - 1];
      entry.header.method = 0; // STORED
    }
  }

  return zip.toBuffer();
}

function makeFakePng(width, height) {
  const buf = Buffer.alloc(33);
  // PNG signature
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  // IHDR length = 13
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8; // bit depth
  buf[25] = 2; // color type RGB
  return buf;
}

function makeFakeJpeg(width, height) {
  // SOI + SOF0 (length 11: 2 len + 1 precision + 2 height + 2 width + 1 components + 3 comp) + EOI
  const buf = Buffer.alloc(17);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xc0; // SOF0
  buf.writeUInt16BE(11, 4);
  buf[6] = 8; // precision
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 1;
  buf[15] = 0xff;
  buf[16] = 0xd9;
  return buf;
}

function makeFakeGif(width, height) {
  const buf = Buffer.alloc(13);
  buf.write('GIF89a', 0, 'ascii');
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  return buf;
}

function makeFakeWebpVp8x(width, height) {
  const buf = Buffer.alloc(30);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(22, 4);
  buf.write('WEBP', 8, 'ascii');
  buf.write('VP8X', 12, 'ascii');
  buf.writeUInt32LE(10, 16);
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  buf[24] = wMinus1 & 0xff;
  buf[25] = (wMinus1 >> 8) & 0xff;
  buf[26] = (wMinus1 >> 16) & 0xff;
  buf[27] = hMinus1 & 0xff;
  buf[28] = (hMinus1 >> 8) & 0xff;
  buf[29] = (hMinus1 >> 16) & 0xff;
  return buf;
}

function makeFakeAvif(width, height) {
  function box(type, payload) {
    const out = Buffer.alloc(8 + payload.length);
    out.writeUInt32BE(out.length, 0);
    out.write(type, 4, 'ascii');
    payload.copy(out, 8);
    return out;
  }
  const ftyp = box('ftyp', Buffer.from('avif\0\0\0\0mif1avif', 'ascii'));
  const ispePayload = Buffer.alloc(12);
  ispePayload.writeUInt32BE(width, 4);
  ispePayload.writeUInt32BE(height, 8);
  const ispe = box('ispe', ispePayload);
  const ipco = box('ipco', ispe);
  const iprp = box('iprp', ipco);
  const meta = box('meta', Buffer.concat([Buffer.alloc(4), iprp]));
  return Buffer.concat([ftyp, meta]);
}

const BILLION_LAUGHS_DOCTYPE = `<!DOCTYPE lolz [
  <!ENTITY lol "lol">
  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
  <!ENTITY lol9 "&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;&lol3;">
]>`;

async function bootServer(archiveDir) {
  const res = await startServer({
    archiveDir,
    archive: archiveDir,
    port: 0,
    host: '127.0.0.1',
  });
  const server = res?.server || res;
  const addr = server && typeof server.address === 'function' ? server.address() : null;
  const port = res?.port ?? (addr && typeof addr === 'object' ? addr.port : null);
  assert.ok(port, 'Server did not bind to a port');
  const baseUrl = res?.url || `http://127.0.0.1:${port}`;
  const close = async () => {
    if (typeof res?.close === 'function') {
      await res.close();
    } else if (server && typeof server.close === 'function') {
      await new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  };
  return { baseUrl, token: res?.token || '', close };
}

async function run() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'alexandria-import-sec-'));
  const archiveDir = path.join(tmpRoot, 'archive');
  const outsideDir = path.join(tmpRoot, 'outside');
  await fs.mkdir(path.join(archiveDir, 'inbox'), { recursive: true });
  await fs.mkdir(outsideDir, { recursive: true });

  let srv = null;

  try {
    srv = await bootServer(archiveDir);

    // 1. Zip bomb defenses
    await check('Zip bomb: highly compressed large zero buffer rejected fast with 413', async () => {
      const bombData = Buffer.alloc(25 * 1024 * 1024, 0);
      const buf = buildEpub({
        extraEntries: [{ name: 'OEBPS/bomb.txt', data: bombData }],
      });
      // Confirm the compressed ZIP itself is tiny (real zip bomb!)
      assert.ok(buf.length < 200 * 1024, `Expected tiny compressed bomb, got ${buf.length} bytes`);

      const t0 = Date.now();
      await expectStatusError(
        () => importEpubBuffer(archiveDir, buf, 'bomb.epub'),
        [400, 413],
        'zip bomb direct'
      );
      assert.ok(Date.now() - t0 < 15_000, `Zip bomb rejection took too long (${Date.now() - t0} ms)`);

      const res = await fetch(`${srv.baseUrl}/api/import`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/epub+zip',
          'x-filename': 'bomb.epub',
          'X-Alexandria-Token': srv.token,
        },
        body: buf,
      });
      assert.ok(
        res.status === 413 || res.status === 400,
        `Expected 413/400 over HTTP for zip bomb, got ${res.status}`
      );
    });

    await check('Zip bomb: extreme compression ratio below single-entry cap rejected with 413', async () => {
      const ratioBomb = Buffer.alloc(5 * 1024 * 1024, 0x41);
      const buf = buildEpub({
        extraEntries: [{ name: 'OEBPS/ratio.txt', data: ratioBomb }],
      });
      await expectStatusError(
        () => importEpubBuffer(archiveDir, buf, 'ratio-bomb.epub'),
        413,
        'compression ratio bomb'
      );
    });

    await check('Zip bomb: spoofed central-directory size header caught on decompression', async () => {
      const zip = new AdmZip();
      const big = Buffer.alloc(256 * 1024, 0x42);
      zip.addFile('payload.txt', big);
      const buf = zip.toBuffer();

      // Patch the uncompressed size (256 KB) in both local header and central directory down to 64 bytes.
      const patched = Buffer.from(buf);
      const target = Buffer.alloc(4);
      target.writeUInt32LE(big.length, 0);
      let patchCount = 0;
      let idx = 0;
      while ((idx = patched.indexOf(target, idx)) !== -1) {
        patched.writeUInt32LE(64, idx);
        patchCount++;
        idx += 4;
      }
      assert.ok(patchCount >= 2, `Expected to patch local & central size headers, patched ${patchCount}`);

      const spoofedZip = new AdmZip(patched);
      const entry = spoofedZip.getEntry('payload.txt');
      assert.equal(entry.header.size, 64, 'Spoofed declared size should be 64');
      await expectStatusError(
        () => safeReadZipEntry(entry, IMPORT_LIMITS.maxEntryBytes),
        [400, 413],
        'spoofed size header'
      );
    });

    await check('Zip bomb: excessive entry count rejected with 413', async () => {
      const extraEntries = [];
      for (let i = 0; i < 15; i++) {
        extraEntries.push({ name: `OEBPS/f${i}.txt`, data: 'x' });
      }
      const buf = buildEpub({ extraEntries });
      const zip = new AdmZip(buf);
      await expectStatusError(
        () => validateEpubZip(buf, zip, { maxEntries: 10 }),
        413,
        'too many entries'
      );
    });

    // 2. Zip slip defenses
    await check('Zip slip: ../, leading /, deep traversal, drive letter, %2e%2e, NUL rejected with 400', async () => {
      const evilNames = [
        '../../escape.xhtml',
        '/etc/passwd',
        'OEBPS/../../../evil.xhtml',
        'C:\\evil.xhtml',
        '%2e%2e/%2e%2e/encoded.xhtml',
        'OEBPS/nul\0name.xhtml',
      ];
      for (const evil of evilNames) {
        const buf = buildEpub({
          extraEntries: [{ name: 'placeholder.txt', rawName: evil, data: 'evil' }],
        });
        const verifyZip = new AdmZip(buf);
        assert.ok(
          verifyZip.getEntries().some((e) => e.entryName === evil),
          `Test fixture did not preserve raw ZIP entry name ${JSON.stringify(evil)}`
        );
        await expectStatusError(
          () => importEpubBuffer(archiveDir, buf, 'slip.epub'),
          400,
          `zip slip ${JSON.stringify(evil)}`
        );
      }
    });

    // 3. OPF / manifest / container path escapes
    await check('OPF/manifest/container path escapes rejected with 400', async () => {
      // Manifest ../../outside.xhtml escaping archive root from OEBPS/content.opf
      const opfEscape1 = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Escape</dc:title></metadata>
  <manifest><item id="ch1" href="../../outside.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
      await expectStatusError(
        () => importEpubBuffer(archiveDir, buildEpub({ opfXml: opfEscape1 }), 'opf-escape-1.epub'),
        400,
        'manifest ../../outside.xhtml from OEBPS'
      );

      // Manifest ../outside.xhtml escaping archive root from root content.opf
      const opfEscapeRoot = opfEscape1.replace('../../outside.xhtml', '../outside.xhtml');
      await expectStatusError(
        () =>
          importEpubBuffer(
            archiveDir,
            buildEpub({ opfPath: 'content.opf', opfXml: opfEscapeRoot }),
            'opf-escape-root.epub'
          ),
        400,
        'manifest ../outside.xhtml from root'
      );

      // container.xml full-path escape
      const containerEscape = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="../../etc/passwd" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
      await expectStatusError(
        () => importEpubBuffer(archiveDir, buildEpub({ containerXml: containerEscape }), 'container-escape.epub'),
        400,
        'container full-path escape'
      );

      // Manifest file:// URI scheme
      const opfFileUri = opfEscape1.replace('../../outside.xhtml', 'file:///etc/passwd');
      await expectStatusError(
        () => importEpubBuffer(archiveDir, buildEpub({ opfXml: opfFileUri }), 'opf-file-uri.epub'),
        400,
        'manifest file:// URI'
      );
    });

    // 4. XML entity expansion (Billion Laughs) & XXE
    await check('XML entity expansion (Billion Laughs) rejected in container.xml, content.opf, ch1.xhtml, toc.ncx', async () => {
      const evilContainer = `<?xml version="1.0" encoding="UTF-8"?>
${BILLION_LAUGHS_DOCTYPE}
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
      await expectStatusError(
        () => importEpubBuffer(archiveDir, buildEpub({ containerXml: evilContainer }), 'lol-container.epub'),
        400,
        'Billion Laughs in container.xml'
      );

      const evilOpf = `<?xml version="1.0" encoding="UTF-8"?>
${BILLION_LAUGHS_DOCTYPE}
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>&lol9;</dc:title></metadata>
  <manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
      await expectStatusError(
        () => importEpubBuffer(archiveDir, buildEpub({ opfXml: evilOpf }), 'lol-opf.epub'),
        400,
        'Billion Laughs in content.opf'
      );

      const evilCh1 = `<?xml version="1.0" encoding="UTF-8"?>
${BILLION_LAUGHS_DOCTYPE}
<html xmlns="http://www.w3.org/1999/xhtml">
  <body><h1>Chapter 1</h1><p>&lol9;</p></body>
</html>`;
      await expectStatusError(
        () => importEpubBuffer(archiveDir, buildEpub({ ch1Xml: evilCh1 }), 'lol-ch1.epub'),
        400,
        'Billion Laughs in ch1.xhtml'
      );

      const evilNcx = `<?xml version="1.0" encoding="UTF-8"?>
${BILLION_LAUGHS_DOCTYPE}
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap><navPoint id="n1"><navLabel><text>&lol9;</text></navLabel><content src="ch1.xhtml"/></navPoint></navMap>
</ncx>`;
      await expectStatusError(
        () => importEpubBuffer(archiveDir, buildEpub({ ncxXml: evilNcx }), 'lol-ncx.epub'),
        400,
        'Billion Laughs in toc.ncx'
      );
    });

    await check('XXE, DOCTYPE internal subsets, and excessive entity counts rejected with 400', async () => {
      const xxeOpf = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>&xxe;</dc:title></metadata>
  <manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
      await expectStatusError(
        () => importEpubBuffer(archiveDir, buildEpub({ opfXml: xxeOpf }), 'xxe.epub'),
        400,
        'XXE in content.opf'
      );

      await expectStatusError(
        () => assertSafeXml('<!DOCTYPE html [ <!ELEMENT foo ANY> ]><html/>', 'test'),
        400,
        'DOCTYPE internal subset without ENTITY'
      );

      await expectStatusError(
        () => assertSafeXml('<p>' + '&customent;'.repeat(IMPORT_LIMITS.maxXmlEntityRefs + 5) + '</p>', 'test'),
        400,
        'excessive custom named entity count'
      );
    });

    // 5. Huge image defenses
    await check('Huge image dimensions rejected for PNG, JPEG, GIF, WebP, SVG, and disguised PNG', async () => {
      const cases = [
        { name: 'OEBPS/huge.png', data: makeFakePng(50000, 50000), label: 'PNG 50000x50000' },
        { name: 'OEBPS/pixels.png', data: makeFakePng(10000, 10000), label: 'PNG 100M pixels' },
        { name: 'OEBPS/disguised.jpg', data: makeFakePng(50000, 50000), label: 'PNG disguised as .jpg' },
        { name: 'OEBPS/huge.jpg', data: makeFakeJpeg(20000, 20000), label: 'JPEG 20000x20000' },
        { name: 'OEBPS/huge.gif', data: makeFakeGif(20000, 20000), label: 'GIF 20000x20000' },
        { name: 'OEBPS/huge.webp', data: makeFakeWebpVp8x(20000, 20000), label: 'WebP VP8X 20000x20000' },
        {
          name: 'OEBPS/huge-attr.svg',
          data: '<svg xmlns="http://www.w3.org/2000/svg" width="50000" height="50000"><rect width="10" height="10"/></svg>',
          label: 'SVG width/height 50000x50000',
        },
        {
          name: 'OEBPS/huge-in.svg',
          data: '<svg xmlns="http://www.w3.org/2000/svg" width="300in" height="300in"><rect width="10" height="10"/></svg>',
          label: 'SVG width/height 300in x 300in',
        },
      ];

      for (const c of cases) {
        const buf = buildEpub({ extraEntries: [{ name: c.name, data: c.data }] });
        await expectStatusError(
          () => importEpubBuffer(archiveDir, buf, `${c.label}.epub`),
          413,
          c.label
        );
      }
    });

    await check('Oversized image buffer (> 15 MB) rejected with 413', async () => {
      // Incompressible random bytes stored uncompressed so it bypasses compression-ratio check and hits image-size check.
      const hugeBuf = Buffer.concat([makeFakePng(100, 100), crypto.randomBytes(15 * 1024 * 1024 + 1024)]);
      const buf = buildEpub({
        extraEntries: [{ name: 'OEBPS/giant.png', data: hugeBuf, stored: true }],
      });
      await expectStatusError(
        () => importEpubBuffer(archiveDir, buf, 'giant-image.epub'),
        413,
        'oversized >15MB image'
      );

      // Also verify custom limit on validateEpubImages directly.
      const smallZip = new AdmZip(
        buildEpub({ extraEntries: [{ name: 'OEBPS/small.png', data: Buffer.concat([makeFakePng(10, 10), Buffer.alloc(2048)]) }] })
      );
      await expectStatusError(
        () => validateEpubImages(smallZip, { maxImageBytes: 512 }),
        413,
        'custom maxImageBytes'
      );
    });

    // 6. SVG sanitization & active-content defenses
    await check('sanitizeSvg removes scripts, foreignObject, iframe/object/embed, external <use>, on*, dangerous URLs, href animations', async () => {
      const dirtySvg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="evilRoot()" viewBox="0 0 100 100">
        <defs><rect id="safe-box" width="10" height="10"/></defs>
        <script>alert("xss1")</script>
        <svg:script>alert("xss2")</svg:script>
        <foreignObject><div xmlns="http://www.w3.org/1999/xhtml">html</div></foreignObject>
        <iframe src="https://evil.example"></iframe>
        <object data="https://evil.example/a.swf"></object>
        <embed src="https://evil.example/a.swf"/>
        <use href="#safe-box"/>
        <use href="https://evil.example/sprite.svg#a"/>
        <use xlink:href="data:image/svg+xml,<svg/>"/>
        <g onclick="steal()" onmouseover="hover()">
          <a href="javascript:alert(3)" xlink:href="&#x6a;avascript:alert(4)">link</a>
          <a href="vbscript:msgbox(1)">vb</a>
          <a href="data:text/html,&lt;script&gt;alert(5)&lt;/script&gt;">data</a>
          <animate attributeName="href" to="javascript:alert(6)"/>
          <set attributeName="xlink:href" to="javascript:alert(7)"/>
          <circle cx="50" cy="50" r="20"/>
        </g>
      </svg>`;

      const clean = sanitizeSvg(dirtySvg);
      assert.ok(!/<script/i.test(clean), `Expected <script> stripped: ${clean}`);
      assert.ok(!/foreignObject/i.test(clean), `Expected <foreignObject> stripped: ${clean}`);
      assert.ok(!/<iframe|<object|<embed/i.test(clean), `Expected iframe/object/embed stripped: ${clean}`);
      assert.ok(!/\bonload\b|\bonclick\b|\bonmouseover\b/i.test(clean), `Expected on* attrs stripped: ${clean}`);
      assert.ok(!/javascript:|vbscript:|data:text\/html/i.test(clean), `Expected dangerous URLs stripped: ${clean}`);
      assert.ok(!/<animate\b|<set\b/i.test(clean), `Expected href-targeting animate/set stripped: ${clean}`);
      assert.ok(!/evil\.example/i.test(clean), `Expected external <use> stripped: ${clean}`);
      assert.ok(clean.includes('#safe-box'), `Expected safe local <use href="#safe-box"/> preserved: ${clean}`);
      assert.ok(clean.includes('<circle'), `Expected benign <circle> preserved: ${clean}`);

      // And the sanitized output must now pass assertSafeSvg!
      assertSafeSvg(clean, 'sanitized SVG');
    });

    await check('Inline SVG/script in XHTML chapters and footnotes never survives into extracted text', async () => {
      const ch1WithSvg = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:svg="http://www.w3.org/2000/svg">
  <head><title>Chapter One</title></head>
  <body>
    <h1>Chapter One</h1>
    <p onclick="evilPara()">First clean paragraph before inline vector graphic.<a href="#fn1" class="noteref">1</a></p>
    <svg xmlns="http://www.w3.org/2000/svg" onload="evilSvg()">
      <script>alert("inlineSvgXss")</script>
      <g onload="evilGroup()">hiddenSvgPayloadText</g>
    </svg>
    <svg:svg><svg:script>nsScriptPayload()</svg:script><svg:text>nsHiddenText</svg:text></svg:svg>
    <p>Second clean paragraph after inline vector graphic.</p>
    <aside id="fn1" class="footnote">
      <p>1. Safe footnote note.<svg><script>footnoteXss()</script><text>fnSvgText</text></svg></p>
    </aside>
  </body>
</html>`;
      const buf = buildEpub({ title: 'Inline SVG Strip Test', ch1Xml: ch1WithSvg });
      const { work, texts } = await importEpubBuffer(archiveDir, buf, 'inline-svg.epub');
      assert.ok(texts.length === 1, `Expected 1 chapter, got ${texts.length}`);

      const chapterJson = JSON.parse(
        await fs.readFile(path.join(archiveDir, 'books', work.id, 'text', '001.json'), 'utf8')
      );
      const serialized = JSON.stringify({ blocks: chapterJson.blocks, footnotes: chapterJson.footnotes });
      assert.ok(serialized.includes('First clean paragraph'), 'Missing first clean paragraph');
      assert.ok(serialized.includes('Second clean paragraph'), 'Missing second clean paragraph');
      assert.ok(serialized.includes('Safe footnote note.'), 'Missing clean footnote');
      for (const forbidden of [
        'inlineSvgXss',
        'evilSvg',
        'evilGroup',
        'evilPara',
        'hiddenSvgPayloadText',
        'nsScriptPayload',
        'nsHiddenText',
        'footnoteXss',
        'fnSvgText',
        '<script',
        'onload=',
      ]) {
        assert.ok(!serialized.includes(forbidden), `Leaked forbidden SVG/script string "${forbidden}"`);
      }
    });

    await check('Hostile standalone .svg entries rejected by assertSafeSvg/validateEpubImages and allowlist-sanitized on extraction', async () => {
      const hostileSvgs = [
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><g onload="evil()"><rect width="10" height="10"/></g></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div/></foreignObject><rect width="10" height="10"/></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><rect width="10" height="10"/></a><circle cx="5" cy="5" r="4"/></svg>',
      ];
      for (let i = 0; i < hostileSvgs.length; i++) {
        await expectStatusError(
          () => assertSafeSvg(hostileSvgs[i], `hostile-${i}.svg`),
          400,
          `assertSafeSvg rejects hostile svg #${i}`
        );
        const buf = buildEpub({
          title: `Hostile SVG ${i}`,
          ch1Xml: `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter One</h1><p>Before image.</p><img src="evil-${i}.svg" alt="diagram"/></body></html>`,
          extraEntries: [{ name: `OEBPS/evil-${i}.svg`, data: hostileSvgs[i] }],
        });
        await expectStatusError(
          () => validateEpubImages(new AdmZip(buf)),
          400,
          `validateEpubImages rejects hostile svg #${i}`
        );
        const res = await importEpubBuffer(archiveDir, buf, `hostile-svg-${i}.epub`);
        const ch = JSON.parse(
          await fs.readFile(path.join(archiveDir, 'books', res.work.id, 'text', '001.json'), 'utf8')
        );
        const imgBlock = ch.blocks.find((b) => b.kind === 'image');
        assert.ok(imgBlock && imgBlock.src, `Expected sanitized image block for hostile svg #${i}`);
        const diskSvg = await fs.readFile(path.join(archiveDir, 'books', res.work.id, imgBlock.src), 'utf8');
        assert.ok(!/<script|onload=|foreignObject|javascript:/i.test(diskSvg), `Active payload survived in ${imgBlock.src}: ${diskSvg}`);
        assertSafeSvg(diskSvg, `extracted ${imgBlock.src}`);
      }

      const benignSvg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200"><circle cx="100" cy="100" r="80"/></svg>';
      const benignBuf = buildEpub({
        title: 'Benign SVG Book',
        extraEntries: [{ name: 'OEBPS/figure.svg', data: benignSvg }],
      });
      const res = await importEpubBuffer(archiveDir, benignBuf, 'benign-svg.epub');
      assert.ok(res.work?.id && res.texts.length > 0, 'Benign SVG EPUB should import cleanly');
    });

    await check('A picture addressed from the root of the book is found there', async () => {
      const ch1Xml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter One</title></head>
<body><h1>Chapter One</h1><p>Before the picture.</p><p><img src="/OEBPS/pier.png" alt="the pier"/></p></body></html>`;
      const res = await importEpubBuffer(archiveDir, buildEpub({ title: 'Pictures From The Root', ch1Xml, extraEntries: [{ name: 'OEBPS/pier.png', data: makeFakePng(100, 80) }] }), 'root.epub');
      const ch = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', res.work.id, 'text', '001.json'), 'utf8'));
      const img = ch.blocks.find((b) => b.kind === 'image');
      assert.ok(img?.src, 'the picture is not there');
      await fs.access(path.join(archiveDir, 'books', res.work.id, img.src));
    });

    await check('A picture whose address leads out of the book is left out; the book and its words come in', async () => {
      const addresses = ['/pictures/a.png', '../../../a.png', '%2e%2e/%2e%2e/a.png', 'file:///c/a.png', 'C:/a.png'];
      const ch1Xml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter One</title></head>
<body><h1>Chapter One</h1><p>Before the pictures.</p>${addresses.map((src, i) => `<p><img src="${src}" alt="p${i}"/></p>`).join('')}<figure><img src="../../../b.png" alt="b"/><figcaption>Fig. 1. The pier at low water.</figcaption></figure><p>After the pictures.</p></body></html>`;
      const res = await importEpubBuffer(archiveDir, buildEpub({ title: 'Pictures Elsewhere', ch1Xml }), 'pictures.epub');
      const text = await fs.readFile(path.join(archiveDir, 'books', res.work.id, 'text', '001.json'), 'utf8');
      assert.ok(text.includes('Before the pictures.') && text.includes('After the pictures.'), 'the words are there');
      assert.ok(!text.includes('assets/'), 'no picture was taken from outside the book');
      assert.ok(text.includes('Fig. 1. The pier at low water.'), 'the caption of a left-out picture is still there');
    });

    // 7. POST /api/import { path } & importEpubFile path hardening
    await check('POST /api/import { path } & importEpubFile reject traversal, outside absolute paths, symlinks, non-epub, non-zip, directories, NUL bytes, oversized files', async () => {
      const validBuf = buildEpub({ title: 'Local Path Valid Book' });
      const insideValid = path.join(archiveDir, 'inbox', 'valid.epub');
      const outsideValid = path.join(outsideDir, 'secret.epub');
      await fs.writeFile(insideValid, validBuf);
      await fs.writeFile(outsideValid, validBuf);
      await fs.writeFile(path.join(archiveDir, 'inbox', 'notes.txt'), validBuf);
      await fs.writeFile(path.join(archiveDir, 'inbox', 'fake.epub'), 'not a zip file at all');

      // Create directory symlink/junction inside archive pointing outside archive
      const dirLink = path.join(archiveDir, 'inbox', 'escape-dir');
      await fs.symlink(outsideDir, dirLink, process.platform === 'win32' ? 'junction' : 'dir');

      // Also attempt a file symlink if the OS permits non-elevated file symlinks
      let hasFileLink = false;
      const fileLink = path.join(archiveDir, 'inbox', 'escape-file.epub');
      try {
        await fs.symlink(outsideValid, fileLink, 'file');
        hasFileLink = true;
      } catch {
        // Windows without Developer Mode / admin may deny file symlinks; junction above covers symlink escape.
      }

      const postPath = async (p) => {
        const res = await fetch(`${srv.baseUrl}/api/import`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Alexandria-Token': srv.token },
          body: JSON.stringify({ path: p }),
        });
        return { status: res.status, text: await res.text() };
      };

      // Relative path escape
      const rRel = await postPath('../outside/secret.epub');
      assert.equal(rRel.status, 403, `Expected 403 for relative escape, got ${rRel.status}: ${rRel.text}`);

      const rRelPkg = await postPath('../../package.json');
      assert.equal(rRelPkg.status, 403, `Expected 403 for ../package.json, got ${rRelPkg.status}`);

      // Absolute path outside archive
      const rAbs = await postPath(outsideValid);
      assert.equal(rAbs.status, 403, `Expected 403 for outside absolute path, got ${rAbs.status}`);

      // Directory symlink/junction escape
      const rDirLink = await postPath('inbox/escape-dir/secret.epub');
      assert.equal(rDirLink.status, 403, `Expected 403 for directory symlink escape, got ${rDirLink.status}: ${rDirLink.text}`);

      if (hasFileLink) {
        const rFileLink = await postPath('inbox/escape-file.epub');
        assert.equal(rFileLink.status, 403, `Expected 403 for file symlink escape, got ${rFileLink.status}`);
      }

      // Non-.epub file (even with valid ZIP contents)
      const rNonEpub = await postPath('inbox/notes.txt');
      assert.equal(rNonEpub.status, 400, `Expected 400 for non-.epub extension, got ${rNonEpub.status}`);

      // .epub with non-ZIP magic bytes
      const rFakeZip = await postPath('inbox/fake.epub');
      assert.equal(rFakeZip.status, 400, `Expected 400 for non-ZIP .epub, got ${rFakeZip.status}`);

      // Directory paths
      const rDir1 = await postPath('inbox');
      assert.equal(rDir1.status, 400, `Expected 400 for directory 'inbox', got ${rDir1.status}`);
      const rDir2 = await postPath('.');
      assert.equal(rDir2.status, 400, `Expected 400 for directory '.', got ${rDir2.status}`);

      // NUL byte in path
      const rNul = await postPath('inbox/valid.epub\0.txt');
      assert.equal(rNul.status, 400, `Expected 400 for NUL byte path, got ${rNul.status}`);

      // Missing file
      const rMissing = await postPath('inbox/does-not-exist.epub');
      assert.equal(rMissing.status, 404, `Expected 404 for missing file, got ${rMissing.status}`);

      // Oversized file checked before reading
      await expectStatusError(
        () => resolveSafeImportPath(archiveDir, 'inbox/valid.epub', { maxBytes: 64 }),
        413,
        'maxBytes pre-read check'
      );

      // Valid local path inside archive succeeds
      const rOk = await postPath('inbox/valid.epub');
      assert.equal(rOk.status, 200, `Expected 200 for valid inbox EPUB, got ${rOk.status}: ${rOk.text}`);
      const okJson = JSON.parse(rOk.text);
      assert.equal(okJson?.work?.title, 'Local Path Valid Book');
    });

    // 8. Benign XHTML DOCTYPE & entities + all 10 real starter EPUBs
    await check('Benign EPUB with standard XHTML DOCTYPE and XML entities imports cleanly', async () => {
      const buf = buildEpub({ title: 'Pride &amp; Prejudice' });
      const { work, texts } = await importEpubBuffer(archiveDir, buf, 'benign-doctype.epub');
      assert.equal(work.title, 'Pride & Prejudice');
      assert.equal(texts.length, 1);
    });

    await check('All 10 real starter-library EPUBs import cleanly with hardening enabled', async () => {
      const starterDir = path.join(APP_DIR, 'starter-library');
      const epubs = (await fs.readdir(starterDir)).filter((f) => f.endsWith('.epub')).sort();
      assert.equal(epubs.length, 10, `Expected 10 starter EPUBs, found ${epubs.length}`);

      const seedArchive = path.join(tmpRoot, 'starter-archive');
      const seedInbox = path.join(seedArchive, 'inbox');
      await fs.mkdir(seedInbox, { recursive: true });

      for (const f of epubs) {
        await fs.copyFile(path.join(starterDir, f), path.join(seedInbox, f));
        const res = await importEpubFile(seedArchive, path.join('inbox', f));
        assert.ok(res?.work?.id, `${f}: missing work.id`);
        assert.ok(Array.isArray(res?.texts) && res.texts.length > 0, `${f}: no extracted chapters`);
      }
    });

    // 9. Regression tests for blind review findings (PR #23)

    await check('Spine repetition bomb: 60k <p> repeated 600x, aliased manifest ids, 1MB x 200 refs, and excessive spine/blocks', async () => {
      // (a) 60,000 <p> tags repeated 600 times via <itemref idref="c1"/>
      const manyPs = Array.from(
        { length: 60000 },
        (_, i) => `<p>p${i.toString(36)} ${crypto.randomBytes(2).toString('hex')}</p>`
      ).join('');
      const opf600 = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Spine Repeat 600</dc:title></metadata>
  <manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine>${'<itemref idref="c1"/>'.repeat(600)}</spine>
</package>`;
      const buf600 = buildEpub({
        opfXml: opf600,
        ch1Xml: `<html><body>${manyPs}</body></html>`,
      });
      const t0 = Date.now();
      const res600 = await importEpubBuffer(archiveDir, buf600, 'spine-repeat-600.epub');
      const elapsed600 = Date.now() - t0;
      assert.ok(elapsed600 < 30_000, `Spine repeat 600 took too long (${elapsed600} ms)`);
      assert.equal(res600.texts.length, 1, 'Repeated spine refs must deduplicate to 1 document');
      const chJson600 = JSON.parse(
        await fs.readFile(path.join(archiveDir, 'books', res600.work.id, 'text', '001.json'), 'utf8')
      );
      assert.equal(chJson600.blocks.length, 60000, 'Deduplicated spine should contain 60,000 blocks, not 36M');

      // (b) Multiple manifest IDs pointing at the same file via relative/case/encoded aliases
      const aliasItems = [
        '<item id="a0" href="ch1.xhtml" media-type="application/xhtml+xml"/>',
        '<item id="a1" href="./ch1.xhtml" media-type="application/xhtml+xml"/>',
        '<item id="a2" href="CH1.XHTML" media-type="application/xhtml+xml"/>',
        '<item id="a3" href="sub/../ch1.xhtml" media-type="application/xhtml+xml"/>',
        '<item id="a4" href="ch1%2exhtml" media-type="application/xhtml+xml"/>',
        ...Array.from(
          { length: 200 },
          (_, i) => `<item id="m${i}" href="ch1.xhtml" media-type="application/xhtml+xml"/>`
        ),
      ].join('');
      const aliasRefs = [
        '<itemref idref="a0"/><itemref idref="a1"/><itemref idref="a2"/><itemref idref="a3"/><itemref idref="a4"/>',
        ...Array.from({ length: 200 }, (_, i) => `<itemref idref="m${i}"/>`),
      ].join('');
      const opfAliases = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Spine Aliases</dc:title></metadata>
  <manifest>${aliasItems}</manifest>
  <spine>${aliasRefs}</spine>
</package>`;
      const oneMbPara = `<p>${crypto.randomBytes(512 * 1024).toString('hex')}</p>`;
      const bufAliases = buildEpub({
        opfXml: opfAliases,
        ch1Xml: `<html><body>${oneMbPara}</body></html>`,
      });
      const t1 = Date.now();
      const resAliases = await importEpubBuffer(archiveDir, bufAliases, 'spine-aliases.epub');
      assert.ok(Date.now() - t1 < 20_000, `Aliased 1MB x 205 refs took too long (${Date.now() - t1} ms)`);
      const chJsonAlias = JSON.parse(
        await fs.readFile(path.join(archiveDir, 'books', resAliases.work.id, 'text', '001.json'), 'utf8')
      );
      assert.equal(chJsonAlias.blocks.length, 1, 'Aliased manifest items must deduplicate to 1 block');

      // (c) Excessive raw <itemref> count (> maxRawSpineRefs) rejected with 413
      const opfTooManyRefs = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Too Many Refs</dc:title></metadata>
  <manifest><item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine>${'<itemref idref="c1"/>'.repeat(IMPORT_LIMITS.maxRawSpineRefs + 10)}</spine>
</package>`;
      await expectStatusError(
        () => importEpubBuffer(archiveDir, buildEpub({ opfXml: opfTooManyRefs }), 'too-many-refs.epub'),
        413,
        'excessive raw itemref count'
      );

      // (d) Excessive extracted block count across distinct spine files rejected with 413
      const chunkPs = Array.from(
        { length: 55000 },
        (_, i) => `<p>b${i}</p>`
      ).join('');
      const chunkHtml = `<html><body>${chunkPs}</body></html>`;
      // Add incompressible padding so compression ratio stays well under 100:1
      const pad = crypto.randomBytes(12000).toString('hex');
      const chunkHtmlPadded = `<html><body><p>${pad}</p>${chunkPs}</body></html>`;
      const multiItems = [1, 2, 3, 4]
        .map((n) => `<item id="c${n}" href="part${n}.xhtml" media-type="application/xhtml+xml"/>`)
        .join('');
      const multiRefs = [1, 2, 3, 4].map((n) => `<itemref idref="c${n}"/>`).join('');
      const opfBlocks = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Block Cap</dc:title></metadata>
  <manifest>${multiItems}</manifest>
  <spine>${multiRefs}</spine>
</package>`;
      const bufBlocks = buildEpub({
        opfXml: opfBlocks,
        extraEntries: [1, 2, 3, 4].map((n) => ({
          name: `OEBPS/part${n}.xhtml`,
          data: chunkHtmlPadded,
        })),
      });
      assert.ok(chunkHtml.length > 0);
      await expectStatusError(
        () => importEpubBuffer(archiveDir, bufBlocks, 'block-cap.epub'),
        413,
        'excessive extracted block count across distinct files'
      );
    });

    await check('Huge images rejected regardless of missing or unusual extension (cover, .jfif, .dat, .avif, real AVIF, disguised .otf)', async () => {
      const hugePng = makeFakePng(100000, 100000);
      const hugeAvif = makeFakeAvif(50000, 50000);
      const cases = [
        { name: 'OEBPS/cover', data: hugePng, label: 'extensionless PNG' },
        { name: 'OEBPS/cover.jfif', data: hugePng, label: 'PNG as .jfif' },
        { name: 'OEBPS/x.dat', data: hugePng, label: 'PNG as .dat' },
        { name: 'OEBPS/a.avif', data: hugePng, label: 'PNG as .avif' },
        { name: 'OEBPS/real.avif', data: hugeAvif, label: 'real AVIF 50000x50000' },
        { name: 'OEBPS/avif-blob.dat', data: hugeAvif, label: 'real AVIF as .dat' },
        {
          name: 'OEBPS/huge-png.otf',
          data: Buffer.concat([makeFakePng(100, 100), crypto.randomBytes(15 * 1024 * 1024 + 1024)]),
          stored: true,
          label: 'oversized >15MB PNG disguised as .otf',
        },
      ];
      for (const c of cases) {
        const buf = buildEpub({
          extraEntries: [{ name: c.name, data: c.data, stored: Boolean(c.stored) }],
        });
        await expectStatusError(
          () => importEpubBuffer(archiveDir, buf, `${c.label}.epub`),
          [400, 413],
          c.label
        );
      }
    });

    await check('Active SVG bypasses blocked/sanitized: UTF-16LE/BE (BOM and BOM-less), non-.svg filenames, CDATA in <style>, and <?xml-stylesheet?> PIs', async () => {
      const evilSvgStr = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>';
      const utf16leNoBom = Buffer.from(evilSvgStr, 'utf16le');
      const utf16leBom = Buffer.concat([Buffer.from([0xff, 0xfe]), utf16leNoBom]);
      const utf16beNoBom = Buffer.alloc(utf16leNoBom.length);
      for (let i = 0; i < utf16leNoBom.length; i += 2) {
        utf16beNoBom[i] = utf16leNoBom[i + 1];
        utf16beNoBom[i + 1] = utf16leNoBom[i];
      }
      const utf16beBom = Buffer.concat([Buffer.from([0xfe, 0xff]), utf16beNoBom]);

      assert.equal(decodeXmlBuffer(utf16leBom), evilSvgStr);
      assert.equal(decodeXmlBuffer(utf16beBom), evilSvgStr);
      assert.equal(decodeXmlBuffer(utf16leNoBom), evilSvgStr);
      assert.equal(decodeXmlBuffer(utf16beNoBom), evilSvgStr);

      // (a) UTF-16LE/BE with and without BOM: rejected by validateEpubImages, and strictly sanitized on extraction
      for (const [label, data] of [
        ['UTF-16LE BOM .svg', utf16leBom],
        ['UTF-16BE BOM .svg', utf16beBom],
        ['UTF-16LE no-BOM .svg', utf16leNoBom],
        ['UTF-16BE no-BOM .svg', utf16beNoBom],
      ]) {
        const buf = buildEpub({
          title: label,
          ch1Xml: '<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Ch</h1><p>Text.</p><img src="a.svg" alt="vec"/></body></html>',
          extraEntries: [{ name: 'OEBPS/a.svg', data }],
        });
        await expectStatusError(() => validateEpubImages(new AdmZip(buf)), 400, label);
        const res = await importEpubBuffer(archiveDir, buf, `${label}.epub`);
        const ch = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', res.work.id, 'text', '001.json'), 'utf8'));
        const imgBlock = ch.blocks.find((b) => b.kind === 'image');
        assert.ok(imgBlock && imgBlock.src, `${label}: expected sanitized image block`);
        const diskSvg = await fs.readFile(path.join(archiveDir, 'books', res.work.id, imgBlock.src), 'utf8');
        assert.ok(!/<script/i.test(diskSvg), `${label}: <script> survived on disk: ${diskSvg}`);
        assertSafeSvg(diskSvg, `${label} disk SVG`);
      }

      // (b) Non-.svg filename: declared image/svg+xml in manifest (a.xml) and undeclared (pic.dat, utf16.xml)
      const opfSvgXml = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>SVG as XML</dc:title></metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="s" href="a.xml" media-type="image/svg+xml"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
      const bufSvgXml = buildEpub({
        opfXml: opfSvgXml,
        ch1Xml: '<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Ch</h1><p>Text.</p><img src="a.xml" alt="vec"/></body></html>',
        extraEntries: [{ name: 'OEBPS/a.xml', data: evilSvgStr }],
      });
      await expectStatusError(
        () => validateEpubImages(new AdmZip(bufSvgXml), {}, { mediaTypesByPath: new Map([['oebps/a.xml', 'image/svg+xml']]) }),
        400,
        'active SVG declared image/svg+xml as a.xml'
      );
      const resSvgXml = await importEpubBuffer(archiveDir, bufSvgXml, 'svg-as-xml-manifest.epub');
      const chSvgXml = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', resSvgXml.work.id, 'text', '001.json'), 'utf8'));
      const imgSvgXml = chSvgXml.blocks.find((b) => b.kind === 'image');
      assert.ok(imgSvgXml && imgSvgXml.src.endsWith('.svg'), 'Expected sanitized .svg asset for a.xml');
      const diskSvgXml = await fs.readFile(path.join(archiveDir, 'books', resSvgXml.work.id, imgSvgXml.src), 'utf8');
      assert.ok(!/<script/i.test(diskSvgXml), `a.xml <script> survived: ${diskSvgXml}`);
      assertSafeSvg(diskSvgXml, 'a.xml disk SVG');

      for (const [label, entryName, data] of [
        ['active SVG disguised as pic.dat', 'OEBPS/pic.dat', evilSvgStr],
        ['UTF-16 active SVG disguised as .xml', 'OEBPS/utf16.xml', utf16leBom],
      ]) {
        const refName = path.posix.basename(entryName);
        const bufDisguised = buildEpub({
          title: label,
          ch1Xml: `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Ch</h1><p>Text.</p><img src="${refName}" alt="vec"/></body></html>`,
          extraEntries: [{ name: entryName, data }],
        });
        await expectStatusError(() => validateEpubImages(new AdmZip(bufDisguised)), 400, label);
        const resD = await importEpubBuffer(archiveDir, bufDisguised, `${refName}.epub`);
        const chD = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', resD.work.id, 'text', '001.json'), 'utf8'));
        const imgD = chD.blocks.find((b) => b.kind === 'image');
        assert.ok(imgD && imgD.src.endsWith('.svg'), `${label}: expected sanitized .svg asset`);
        const diskD = await fs.readFile(path.join(archiveDir, 'books', resD.work.id, imgD.src), 'utf8');
        assert.ok(!/<script/i.test(diskD), `${label}: <script> survived on disk: ${diskD}`);
        assertSafeSvg(diskD, `${label} disk SVG`);
      }

      // (c) CDATA inside <style>
      const cdataStyleSvg =
        '<svg xmlns="http://www.w3.org/2000/svg"><style><![CDATA[@import url(http://evil.example/x.css);]]></style><rect width="10" height="10"/></svg>';
      const bufCdata = buildEpub({
        title: 'CDATA Style SVG',
        ch1Xml: '<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Ch</h1><p>Text.</p><img src="cdata.svg" alt="vec"/></body></html>',
        extraEntries: [{ name: 'OEBPS/cdata.svg', data: cdataStyleSvg }],
      });
      await expectStatusError(() => validateEpubImages(new AdmZip(bufCdata)), 400, 'SVG CDATA @import inside <style>');
      const resCdata = await importEpubBuffer(archiveDir, bufCdata, 'svg-cdata-style.epub');
      const chCdata = JSON.parse(await fs.readFile(path.join(archiveDir, 'books', resCdata.work.id, 'text', '001.json'), 'utf8'));
      const imgCdata = chCdata.blocks.find((b) => b.kind === 'image');
      assert.ok(imgCdata && imgCdata.src, 'CDATA style SVG should extract sanitized image');
      const diskCdata = await fs.readFile(path.join(archiveDir, 'books', resCdata.work.id, imgCdata.src), 'utf8');
      assert.ok(!/@import|evil\.example/i.test(diskCdata), `CDATA @import survived: ${diskCdata}`);
      assertSafeSvg(diskCdata, 'CDATA disk SVG');

      // (d) Processing instruction <?xml-stylesheet ...?> rejected at import time with 400
      const piSvg =
        '<?xml-stylesheet href="javascript:alert(1)"?><svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>';
      await expectStatusError(
        () =>
          importEpubBuffer(
            archiveDir,
            buildEpub({ extraEntries: [{ name: 'OEBPS/pi.svg', data: piSvg }] }),
            'svg-pi.epub'
          ),
        400,
        'SVG <?xml-stylesheet?> PI'
      );
      await expectStatusError(
        () =>
          importEpubBuffer(
            archiveDir,
            buildEpub({ extraEntries: [{ name: 'OEBPS/pi.xml', data: piSvg }] }),
            'svg-pi-xml.epub'
          ),
        400,
        'SVG <?xml-stylesheet?> PI in .xml'
      );

      // Verify sanitizeSvg strips all of these vectors and produces clean SVG passing assertSafeSvg
      for (const dirty of [utf16leBom, cdataStyleSvg, piSvg]) {
        const clean = sanitizeSvg(dirty);
        assert.ok(!/<script/i.test(clean), `sanitizeSvg left <script>: ${clean}`);
        assert.ok(!/@import/i.test(clean), `sanitizeSvg left @import: ${clean}`);
        assert.ok(!/xml-stylesheet/i.test(clean), `sanitizeSvg left xml-stylesheet: ${clean}`);
        assertSafeSvg(clean, 'sanitized SVG');
      }
    });

    await check('Ordinary books accepted: remote manifest media, ../Images inside archive, tel:/ftp:/urn: TOC links, >20MB font, >50k numeric entities', async () => {
      // (a) Remote audio/video in manifest (EPUB 3)
      const opfRemote = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Remote Media Book</dc:title></metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="v" href="https://example.org/v.mp4" media-type="video/mp4"/>
    <item id="a" href="http://example.org/a.mp3" media-type="audio/mpeg"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
      const rRemote = await importEpubBuffer(archiveDir, buildEpub({ opfXml: opfRemote }), 'remote-media.epub');
      assert.equal(rRemote.texts.length, 1);

      // (b) File outside OPF directory (../Images/c.jpg) but inside archive root
      const opfSiblingImg = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Sibling Images Book</dc:title></metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="img1" href="../Images/c.jpg" media-type="image/jpeg"/>
  </manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
      const rImg = await importEpubBuffer(
        archiveDir,
        buildEpub({
          opfXml: opfSiblingImg,
          extraEntries: [{ name: 'Images/c.jpg', data: makeFakeJpeg(100, 100) }],
        }),
        'sibling-img.epub'
      );
      assert.equal(rImg.texts.length, 1);

      // (c) External/non-file links in EPUB3 nav.xhtml, toc.ncx, and chapter HTML
      const opfTocLinks = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>External TOC Links Book</dc:title></metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="n" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
  </manifest>
  <spine toc="ncx"><itemref idref="ch1"/></spine>
</package>`;
      const navWithExternal = `<html><body><nav epub:type="toc"><ol>
        <li><a href="ch1.xhtml">Chapter One</a></li>
        <li><a href="tel:123">Call</a></li>
        <li><a href="ftp://example.org/pub">FTP</a></li>
        <li><a href="urn:isbn:0451450523">ISBN</a></li>
        <li><a href="mailto:author@example.org">Email</a></li>
        <li><a href="https://example.org">Web</a></li>
      </ol></nav></body></html>`;
      const ncxWithExternal = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="n1"><navLabel><text>Chapter One</text></navLabel><content src="ch1.xhtml"/></navPoint>
    <navPoint id="n2"><navLabel><text>Phone</text></navLabel><content src="tel:123"/></navPoint>
    <navPoint id="n3"><navLabel><text>URN</text></navLabel><content src="urn:isbn:0451450523"/></navPoint>
  </navMap>
</ncx>`;
      const chWithLinks = `<html><body><h1>Chapter One</h1><p>Call <a href="tel:123">us</a> or visit <a href="urn:example:1">ref</a>.</p></body></html>`;
      const rToc = await importEpubBuffer(
        archiveDir,
        buildEpub({
          opfXml: opfTocLinks,
          ch1Xml: chWithLinks,
          ncxXml: ncxWithExternal,
          extraEntries: [{ name: 'OEBPS/nav.xhtml', data: navWithExternal }],
        }),
        'toc-links.epub'
      );
      assert.equal(rToc.texts.length, 1);

      // (d) Embedded font over 20 MB (CJK font) accepted; zero-filled 22 MB font zip bomb still rejected
      const bigFontBuf = buildEpub({
        title: 'CJK Font Book',
        extraEntries: [{ name: 'OEBPS/f.otf', data: crypto.randomBytes(22 * 1024 * 1024), stored: true }],
      });
      const rFont = await importEpubBuffer(archiveDir, bigFontBuf, 'cjk-font.epub');
      assert.equal(rFont.texts.length, 1);

      const bombFontBuf = buildEpub({
        title: 'Zip Bomb Font',
        extraEntries: [{ name: 'OEBPS/f.otf', data: Buffer.alloc(22 * 1024 * 1024, 0) }],
      });
      await expectStatusError(
        () => importEpubBuffer(archiveDir, bombFontBuf, 'bomb-font.epub'),
        413,
        '22 MB zero-filled zip bomb disguised as .otf font'
      );

      // (e) Long single-file book with > 50,000 numeric & built-in character references
      const manyEntitiesCh1 =
        '<html><body><h1>Long Book</h1><p>' +
        'it&#8217;s '.repeat(20000) +
        crypto.randomBytes(100000).toString('base64') +
        '&#8217;'.repeat(30001) +
        ' &#x2019; &amp; &lt; &gt; &quot; &apos; &nbsp;</p></body></html>';
      const rEnt = await importEpubBuffer(
        archiveDir,
        buildEpub({ title: 'Numeric Entities Book', ch1Xml: manyEntitiesCh1 }),
        'numeric-entities.epub'
      );
      assert.equal(rEnt.texts.length, 1);
    });

    await check('Deeply nested HTML (3,000 nested <div>s) returns clean 400 instead of 500 RangeError', async () => {
      const nestedCh1 = `<html><body>${'<div>'.repeat(3000)}<p>Deep text</p>${'</div>'.repeat(3000)}</body></html>`;
      const buf = buildEpub({ title: 'Deep Nesting', ch1Xml: nestedCh1 });
      await expectStatusError(
        () => importEpubBuffer(archiveDir, buf, 'deep-nesting.epub'),
        400,
        '3000 nested divs direct'
      );

      const res = await fetch(`${srv.baseUrl}/api/import`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/epub+zip',
          'x-filename': 'deep-nesting.epub',
          'X-Alexandria-Token': srv.token,
        },
        body: buf,
      });
      assert.equal(res.status, 400, `Expected HTTP 400 for 3000 nested divs, got ${res.status}`);
    });

    // 10. Regression tests for PR #23 second review (harmless XML PIs, XML comments, SVG viewBox)
    await check('Harmless XML processing instructions, XML comments with <?, and SVG viewBox user-space coordinates accepted; dangerous PIs and huge explicit SVG width/height rejected', async () => {
      // Case A: Local <?xml-stylesheet href="style.css" type="text/css"?> + XML comment containing <? in chapter
      const ch1WithLocalPi = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-stylesheet href="style.css" type="text/css"?>
<!-- <? old processing instruction note -->
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Chapter One</title></head>
  <body><h1>Chapter One</h1><p>Prose with local stylesheet PI and comment.</p></body>
</html>`;
      const resA = await importEpubBuffer(
        archiveDir,
        buildEpub({ title: 'Case A Local Stylesheet PI', ch1Xml: ch1WithLocalPi }),
        'case-a-local-pi.epub'
      );
      assert.equal(resA.texts.length, 1, 'Case A chapter with local xml-stylesheet PI should import');

      // Case B: <?xml-model href="package.rnc" ...?> in content.opf (including schematypens URI)
      const opfWithModelPi = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-model href="package.rnc" type="application/relax-ng-compact-syntax" schematypens="http://relaxng.org/ns/structure/1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Case B XML Model OPF</dc:title></metadata>
  <manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
      const resB = await importEpubBuffer(
        archiveDir,
        buildEpub({ opfXml: opfWithModelPi }),
        'case-b-xml-model.epub'
      );
      assert.equal(resB.texts.length, 1, 'Case B OPF with xml-model PI should import');

      // Case C: Local <?xml-stylesheet href="s.css" type="text/css"?> in standalone SVG
      const svgLocalPi = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-stylesheet href="s.css" type="text/css"?>
<!-- <? draft note -->
<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120" viewBox="0 0 200 120"><rect width="200" height="120"/></svg>`;
      const resC = await importEpubBuffer(
        archiveDir,
        buildEpub({
          title: 'Case C SVG Local Stylesheet',
          extraEntries: [{ name: 'OEBPS/diagram.svg', data: svgLocalPi }],
        }),
        'case-c-svg-local-pi.epub'
      );
      assert.equal(resC.texts.length, 1, 'Case C SVG with local xml-stylesheet PI should import');

      // Case D: Adobe <?xpacket ...?> PIs inside SVG <metadata>
      const svgXpacket = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
  <metadata>
    <?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
    <x:xmpmeta xmlns:x="adobe:ns:meta/"/>
    <?xpacket end="w"?>
  </metadata>
  <circle cx="200" cy="150" r="100"/>
</svg>`;
      const resD = await importEpubBuffer(
        archiveDir,
        buildEpub({
          title: 'Case D SVG XPacket Metadata',
          extraEntries: [{ name: 'OEBPS/xmp.svg', data: svgXpacket }],
        }),
        'case-d-svg-xpacket.epub'
      );
      assert.equal(resD.texts.length, 1, 'Case D SVG with xpacket metadata PIs should import');

      // Case E: MathJax SVG with width="40ex" height="3ex" and large unitless viewBox="0 -1000 18000 1300"
      const svgMathJax = `<svg xmlns="http://www.w3.org/2000/svg" width="40ex" height="3ex" viewBox="0 -1000 18000 1300"><path d="M0 0h100"/></svg>`;
      const mathDims = inspectImageDimensions(Buffer.from(svgMathJax, 'utf8'), 'OEBPS/eq1.svg', 'image/svg+xml');
      assert.deepEqual(mathDims, { width: 320, height: 24, format: 'svg' });
      const resE = await importEpubBuffer(
        archiveDir,
        buildEpub({
          title: 'Case E MathJax SVG',
          extraEntries: [{ name: 'OEBPS/eq1.svg', data: svgMathJax }],
        }),
        'case-e-mathjax-svg.epub'
      );
      assert.equal(resE.texts.length, 1, 'Case E MathJax SVG should import');

      // Case F: Vector drawing SVG with large unitless viewBox="0 0 10000 8000" (80M coordinate units) and no pixel width/height
      const svgVectorVb = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10000 8000"><rect width="10000" height="8000"/></svg>`;
      assert.equal(
        inspectImageDimensions(Buffer.from(svgVectorVb, 'utf8'), 'OEBPS/art.svg', 'image/svg+xml'),
        null,
        'viewBox-only SVG should not report pixel dimensions'
      );
      const resF = await importEpubBuffer(
        archiveDir,
        buildEpub({
          title: 'Case F Vector ViewBox SVG',
          extraEntries: [{ name: 'OEBPS/art.svg', data: svgVectorVb }],
        }),
        'case-f-vector-viewbox.epub'
      );
      assert.equal(resF.texts.length, 1, 'Case F viewBox-only vector SVG should import');

      // Case G: OPF with remote <?xml-model href="http://..."?> schema pointer
      const opfRemoteXmlModel = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-model href="http://www.idpf.org/epub/30/schema/package-30.rnc" type="application/relax-ng-compact-syntax"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Case G Remote XML Model</dc:title></metadata>
  <manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
      const resG = await importEpubBuffer(
        archiveDir,
        buildEpub({ opfXml: opfRemoteXmlModel }),
        'case-g-remote-xml-model.epub'
      );
      assert.equal(resG.texts.length, 1, 'Case G OPF with remote xml-model PI should import');

      // Case H: Chapter with remote https <?xml-model ...?> schema pointer
      const chRemoteXmlModel = `<?xml version="1.0" encoding="UTF-8"?>
<?xml-model href="https://example.org/xhtml.rng" schematypens="http://relaxng.org/ns/structure/1.0"?>
<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter</h1><p>Schema-validated text.</p></body></html>`;
      const resH = await importEpubBuffer(
        archiveDir,
        buildEpub({ title: 'Case H Chapter XML Model', ch1Xml: chRemoteXmlModel }),
        'case-h-chapter-xml-model.epub'
      );
      assert.equal(resH.texts.length, 1, 'Case H chapter with remote xml-model PI should import');

      // Dangerous xml-stylesheet PIs still rejected across XHTML, OPF, and SVG
      const dangerousPis = [
        '<?xml-stylesheet href="javascript:alert(1)"?>',
        '<?xml-stylesheet href="data:text/css,body{color:red}" ?>',
        '<?xml-stylesheet href="http://evil.example/a.xsl" type="text/xsl"?>',
        '<?xml-stylesheet href="https://evil.example/a.css" type="text/css"?>',
        '<?xml-stylesheet href="file:///etc/passwd"?>',
        '<?xml-stylesheet href="vbscript:msgbox(1)"?>',
      ];
      for (const pi of dangerousPis) {
        await expectStatusError(
          () => assertSafeXml(`${pi}<html/>`, 'test chapter'),
          400,
          `dangerous PI rejected in XML: ${pi}`
        );
        await expectStatusError(
          () =>
            importEpubBuffer(
              archiveDir,
              buildEpub({
                extraEntries: [
                  {
                    name: 'OEBPS/bad-pi.svg',
                    data: `${pi}<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>`,
                  },
                ],
              }),
              'bad-pi-svg.epub'
            ),
          400,
          `dangerous PI rejected in SVG: ${pi}`
        );
      }

      // Huge explicit width="50000" height="50000" SVG still rejected with 413
      const hugeExplicitSvg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="50000" height="50000" viewBox="0 0 100 100"><rect width="10" height="10"/></svg>';
      await expectStatusError(
        () =>
          importEpubBuffer(
            archiveDir,
            buildEpub({ extraEntries: [{ name: 'OEBPS/huge-explicit.svg', data: hugeExplicitSvg }] }),
            'huge-explicit-svg.epub'
          ),
        413,
        'huge explicit width=50000 height=50000 SVG still rejected'
      );
    });
  } finally {
    if (srv) {
      try {
        await srv.close();
      } catch {}
    }
    try {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    } catch {}
  }

  console.log(`failed: ${failed}`);
  process.exitCode = failed === 0 ? 0 : 1;
}

run().catch((err) => {
  console.error(err);
  failed += 1;
  console.log(`failed: ${failed}`);
  process.exitCode = 1;
});
