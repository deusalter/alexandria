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
  assertSafeXml,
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
  return { baseUrl, close };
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
      assert.ok(Date.now() - t0 < 2000, 'Zip bomb rejection took too long');

      const res = await fetch(`${srv.baseUrl}/api/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/epub+zip', 'x-filename': 'bomb.epub' },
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
      // Manifest ../outside.xhtml from OEBPS/content.opf
      const opfEscape1 = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Escape</dc:title></metadata>
  <manifest><item id="ch1" href="../outside.xhtml" media-type="application/xhtml+xml"/></manifest>
  <spine><itemref idref="ch1"/></spine>
</package>`;
      await expectStatusError(
        () => importEpubBuffer(archiveDir, buildEpub({ opfXml: opfEscape1 }), 'opf-escape-1.epub'),
        400,
        'manifest ../outside.xhtml from OEBPS'
      );

      // Manifest ../outside.xhtml from archive-root content.opf
      await expectStatusError(
        () =>
          importEpubBuffer(
            archiveDir,
            buildEpub({ opfPath: 'content.opf', opfXml: opfEscape1 }),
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
      const opfFileUri = opfEscape1.replace('../outside.xhtml', 'file:///etc/passwd');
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
        () => assertSafeXml('<p>' + '&amp;'.repeat(IMPORT_LIMITS.maxXmlEntityRefs + 5) + '</p>', 'test'),
        400,
        'excessive entity count'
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
          name: 'OEBPS/huge-vb.svg',
          data: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 50000 50000"><rect width="10" height="10"/></svg>',
          label: 'SVG viewBox 50000x50000',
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

    await check('Hostile standalone .svg entries in EPUB rejected with 400; benign .svg allowed', async () => {
      const hostileSvgs = [
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><g onload="evil()"><rect width="10" height="10"/></g></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div/></foreignObject></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><rect width="10" height="10"/></a></svg>',
      ];
      for (let i = 0; i < hostileSvgs.length; i++) {
        const buf = buildEpub({
          extraEntries: [{ name: `OEBPS/evil-${i}.svg`, data: hostileSvgs[i] }],
        });
        await expectStatusError(
          () => importEpubBuffer(archiveDir, buf, `hostile-svg-${i}.epub`),
          400,
          `hostile standalone svg #${i}`
        );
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
          headers: { 'Content-Type': 'application/json' },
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
