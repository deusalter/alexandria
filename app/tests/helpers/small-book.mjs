// A small EPUB with four named chapters, a cover and a picture.
import AdmZip from 'adm-zip';

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC', 'base64');
export const CHAPTERS = [['Loomings', 'Call me what you like, said the harbour master.'], ['The Carpet-Bag', 'I stuffed a shirt or two into my old bag.'], ['The Counterpane', 'Upon waking next morning about daylight, it rained.'], ['Breakfast', 'I quickly followed suit, and went down.']];

export function epub({ title = 'The Whale', chapters = CHAPTERS } = {}) {
  const zip = new AdmZip();
  const add = (name, text) => zip.addFile(name, Buffer.isBuffer(text) ? text : Buffer.from(text));
  const each = (fn) => chapters.map(fn).join('');
  add('mimetype', 'application/epub+zip');
  add('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  add('content.opf', `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" unique-identifier="id" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:creator>Ada Tester</dc:creator><dc:language>en</dc:language><dc:identifier id="id">${title}</dc:identifier><meta name="cover" content="cover"/></metadata><manifest><item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/><item id="sea" href="sea.png" media-type="image/png"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${each((_, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`)}</manifest><spine>${each((_, i) => `<itemref idref="c${i}"/>`)}</spine></package>`);
  add('nav.xhtml', `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${each(([name], i) => `<li><a href="c${i}.xhtml">${name}</a></li>`)}</ol></nav></body></html>`);
  add('cover.png', PNG);
  add('sea.png', PNG);
  chapters.forEach(([name, text], i) => add(`c${i}.xhtml`, `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${name}</title></head><body><h1>${name}</h1><p>${text}</p>${i === 1 ? '<p><img src="sea.png" alt="The sea"/></p>' : ''}<p>${text.split(' ').reverse().join(' ')}</p></body></html>`));
  return zip.toBuffer();
}
