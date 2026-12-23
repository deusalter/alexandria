// macOS offline optical character recognition helper via Apple Vision + PDFKit (JXA).
// Invoked strictly with an argument array:
//   osascript -l JavaScript ocr-macos.js capabilities
//   osascript -l JavaScript ocr-macos.js page <pdfPath> <pageNum1Based> <bcp47Lang> [dpiScale]
//   osascript -l JavaScript ocr-macos.js image <imagePath> <bcp47Lang>

/* global ObjC, $, Ref */
ObjC.import('Foundation');
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
ObjC.import('Vision');
ObjC.import('PDFKit');

function out(obj) {
  return JSON.stringify(obj);
}

function getSupportedLanguages() {
  var req = $.VNRecognizeTextRequest.alloc.init;
  req.recognitionLevel = $.VNRequestTextRecognitionLevelAccurate;
  var err = Ref();
  var nsLangs = req.supportedRecognitionLanguagesAndReturnError(err);
  var list = [];
  if (nsLangs && nsLangs.count) {
    var count = Number(nsLangs.count);
    var locale = $.NSLocale.localeWithLocaleIdentifier('en');
    for (var i = 0; i < count; i++) {
      var tag = ObjC.unwrap(nsLangs.objectAtIndex(i));
      var disp = locale.localizedStringForLocaleIdentifier(tag);
      list.push({
        tag: String(tag),
        name: disp ? String(ObjC.unwrap(disp)) : String(tag),
      });
    }
  }
  return list;
}

function recognizeCgImage(cgImg, width, height, langTag) {
  var req = $.VNRecognizeTextRequest.alloc.init;
  req.recognitionLevel = $.VNRequestTextRecognitionLevelAccurate;
  req.usesLanguageCorrection = true;
  if (langTag) {
    req.recognitionLanguages = ObjC.wrap([String(langTag)]);
  }

  var handler = $.VNImageRequestHandler.alloc.initWithCGImageOptions(cgImg, $.NSDictionary.dictionary);
  var err = Ref();
  var ok = handler.performRequestsError(ObjC.wrap([req]), err);
  if (!ok) {
    var msg = err[0] ? String(ObjC.unwrap(err[0].localizedDescription)) : 'Apple Vision request failed.';
    throw new Error(msg);
  }

  var results = req.results;
  var lines = [];
  var count = results ? Number(results.count) : 0;
  for (var i = 0; i < count; i++) {
    var obs = results.objectAtIndex(i);
    var cands = obs.topCandidates(1);
    if (!cands || Number(cands.count) < 1) continue;
    var best = cands.objectAtIndex(0);
    var text = String(ObjC.unwrap(best.string));
    var conf = Number(best.confidence);
    var box = obs.boundingBox;
    // Vision boundingBox is normalized [0..1] with origin at bottom-left; convert to top-left pixel coords.
    var x = box.origin.x * width;
    var w = box.size.width * width;
    var h = box.size.height * height;
    var y = (1.0 - box.origin.y - box.size.height) * height;
    lines.push({
      text: text,
      confidence: Math.round(conf * 1000) / 1000,
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      w: Math.round(w * 100) / 100,
      h: Math.round(h * 100) / 100,
    });
  }

  // Sort top-to-bottom, left-to-right
  lines.sort(function (a, b) {
    if (Math.abs(a.y - b.y) > Math.max(a.h, b.h) * 0.45) return a.y - b.y;
    return a.x - b.x;
  });

  return {
    text: lines.map(function (l) { return l.text; }).join('\n'),
    textAngle: 0,
    width: Math.round(width * 100) / 100,
    height: Math.round(height * 100) / 100,
    lines: lines,
  };
}

function renderPdfPageToCgImage(pdfPath, pageNum, dpiScale) {
  var url = $.NSURL.fileURLWithPath(String(pdfPath));
  var doc = $.PDFDocument.alloc.initWithURL(url);
  if (!doc || doc.isNil()) {
    throw new Error('Could not open PDF document.');
  }
  var pageCount = Number(doc.pageCount);
  if (pageNum < 1 || pageNum > pageCount) {
    throw new Error('Page ' + pageNum + ' is out of range (1..' + pageCount + ').');
  }
  var page = doc.pageAtIndex(pageNum - 1);
  var bounds = page.boundsForBox($.kPDFDisplayBoxMediaBox);
  var scale = Math.min(2400 / Math.max(1, bounds.size.width), Math.max(1.0, dpiScale || 2.0));
  var pxW = Math.max(1, Math.round(bounds.size.width * scale));
  var pxH = Math.max(1, Math.round(bounds.size.height * scale));

  var nsImg = page.thumbnailOfSizeForBox($.NSMakeSize(pxW, pxH), $.kPDFDisplayBoxMediaBox);
  if (!nsImg || nsImg.isNil()) {
    throw new Error('Could not render PDF page ' + pageNum + '.');
  }
  var cgImg = nsImg.CGImageForProposedRectContextHints($(), $(), $());
  if (!cgImg) {
    throw new Error('Could not obtain image for PDF page ' + pageNum + '.');
  }
  return { cgImg: cgImg, width: pxW, height: pxH, pageCount: pageCount };
}

function run(argv) {
  try {
    var mode = argv && argv.length > 0 ? String(argv[0]) : '';
    if (mode === 'capabilities') {
      return out({
        ok: true,
        engine: 'apple-vision',
        languages: getSupportedLanguages(),
      });
    }
    if (mode === 'page') {
      var pdfPath = String(argv[1] || '');
      var pageNum = parseInt(String(argv[2] || '1'), 10);
      var langTag = String(argv[3] || 'en-US');
      var dpiScale = argv[4] ? parseFloat(String(argv[4])) : 2.0;
      var rendered = renderPdfPageToCgImage(pdfPath, pageNum, dpiScale);
      var res = recognizeCgImage(rendered.cgImg, rendered.width, rendered.height, langTag);
      return out({
        ok: true,
        page: pageNum,
        pageCount: rendered.pageCount,
        result: res,
      });
    }
    if (mode === 'image') {
      var imgPath = String(argv[1] || '');
      var imgLang = String(argv[2] || 'en-US');
      var img = $.NSImage.alloc.initWithContentsOfFile(imgPath);
      if (!img || img.isNil()) {
        throw new Error('Could not read image file.');
      }
      var size = img.size;
      var cg = img.CGImageForProposedRectContextHints($(), $(), $());
      var resImg = recognizeCgImage(cg, Number(size.width), Number(size.height), imgLang);
      return out({ ok: true, result: resImg });
    }
    return out({ ok: false, error: 'Unknown mode: ' + mode });
  } catch (e) {
    return out({ ok: false, error: String(e && e.message ? e.message : e) });
  }
}
