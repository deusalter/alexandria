param(
  [switch]$Capabilities,
  [switch]$Worker
)

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType=WindowsRuntime]
[void][Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType=WindowsRuntime]
[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
[void][Windows.Globalization.Language, Windows.Foundation, ContentType=WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime]
[void][Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType=WindowsRuntime]
[void][Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
[void][Windows.Storage.FileAccessMode, Windows.Storage, ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and
  $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and
  $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
})[0]

function Await-Op($winRtTask, [Type]$resultType) {
  $netTask = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($winRtTask))
  $netTask.Wait() | Out-Null
  return $netTask.Result
}

function Await-Action($winRtTask) {
  $netTask = $asTaskAction.Invoke($null, @($winRtTask))
  $netTask.Wait() | Out-Null
}

function Write-JsonLine($obj) {
  $json = $obj | ConvertTo-Json -Compress -Depth 8
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

if ($Capabilities) {
  $langs = @()
  foreach ($l in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
    $langs += @{
      tag = [string]$l.LanguageTag
      name = [string]$l.DisplayName
    }
  }
  Write-JsonLine @{
    ok = $true
    engine = 'windows-ocr'
    languages = $langs
  }
  exit 0
}

if (-not $Worker) {
  Write-JsonLine @{ ok = $false; error = 'Specify -Capabilities or -Worker.' }
  exit 1
}

try {
  [System.Diagnostics.Process]::GetCurrentProcess().PriorityClass = [System.Diagnostics.ProcessPriorityClass]::BelowNormal
} catch {
  # Ignore if priority cannot be lowered
}

$cachedPdfPath = $null
$cachedPdfDoc = $null
$engineCache = @{}

function Get-OcrEngineForLang([string]$langTag) {
  if ($engineCache.ContainsKey($langTag)) {
    return $engineCache[$langTag]
  }
  $langObj = [Windows.Globalization.Language]::new($langTag)
  if (-not [Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($langObj)) {
    throw "Language pack '$langTag' is not installed."
  }
  $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($langObj)
  if ($null -eq $eng) {
    throw "Could not initialize Windows OCR engine for '$langTag'."
  }
  $engineCache[$langTag] = $eng
  return $eng
}

function Recognize-SoftwareBitmap($engine, $bitmap, [double]$imgWidth, [double]$imgHeight) {
  $ocrResult = Await-Op ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $linesOut = @()
  foreach ($line in $ocrResult.Lines) {
    $minX = [double]::PositiveInfinity
    $minY = [double]::PositiveInfinity
    $maxX = 0.0
    $maxY = 0.0
    $wordsOut = @()
    foreach ($w in $line.Words) {
      $r = $w.BoundingRect
      if ($r.X -lt $minX) { $minX = $r.X }
      if ($r.Y -lt $minY) { $minY = $r.Y }
      if (($r.X + $r.Width) -gt $maxX) { $maxX = $r.X + $r.Width }
      if (($r.Y + $r.Height) -gt $maxY) { $maxY = $r.Y + $r.Height }
      $wordsOut += @{
        text = [string]$w.Text
        x = [math]::Round($r.X, 2)
        y = [math]::Round($r.Y, 2)
        w = [math]::Round($r.Width, 2)
        h = [math]::Round($r.Height, 2)
      }
    }
    if ([double]::IsInfinity($minX)) { $minX = 0; $minY = 0 }
    $linesOut += @{
      text = [string]$line.Text
      x = [math]::Round($minX, 2)
      y = [math]::Round($minY, 2)
      w = [math]::Round([math]::Max(0, $maxX - $minX), 2)
      h = [math]::Round([math]::Max(0, $maxY - $minY), 2)
      words = $wordsOut
    }
  }
  return @{
    text = [string]$ocrResult.Text
    textAngle = if ($null -ne $ocrResult.TextAngle) { [double]$ocrResult.TextAngle } else { 0.0 }
    width = [math]::Round($imgWidth, 2)
    height = [math]::Round($imgHeight, 2)
    lines = $linesOut
  }
}

Write-JsonLine @{ ok = $true; ready = $true }

while ($true) {
  $rawLine = [Console]::In.ReadLine()
  if ($null -eq $rawLine) { break }
  $trimmed = $rawLine.Trim()
  if (-not $trimmed) { continue }

  try {
    $req = $trimmed | ConvertFrom-Json
    $cmd = [string]$req.cmd

    if ($cmd -eq 'quit') {
      Write-JsonLine @{ ok = $true; bye = $true }
      break
    }

    if ($cmd -eq 'page') {
      $pdfPath = [string]$req.pdf
      $pageNum = [int]$req.page
      $langTag = [string]$req.lang
      $dpiScale = if ($null -ne $req.dpiScale) { [double]$req.dpiScale } else { 2.0 }

      $engine = Get-OcrEngineForLang $langTag

      if ($cachedPdfPath -ne $pdfPath -or $null -eq $cachedPdfDoc) {
        $storageFile = Await-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($pdfPath)) ([Windows.Storage.StorageFile])
        $cachedPdfDoc = Await-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($storageFile)) ([Windows.Data.Pdf.PdfDocument])
        $cachedPdfPath = $pdfPath
      }

      if ($pageNum -lt 1 -or $pageNum -gt $cachedPdfDoc.PageCount) {
        throw "Page $pageNum is out of range (1..$($cachedPdfDoc.PageCount))."
      }

      $pdfPage = $cachedPdfDoc.GetPage([uint32]($pageNum - 1))
      $stream = $null
      $bitmap = $null
      try {
        $stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
        $opts = [Windows.Data.Pdf.PdfPageRenderOptions]::new()
        $targetW = [uint32][math]::Min(2400, [math]::Max(400, [math]::Round($pdfPage.Size.Width * $dpiScale)))
        $opts.DestinationWidth = $targetW
        Await-Action ($pdfPage.RenderToStreamAsync($stream, $opts))
        $stream.Seek(0)
        $decoder = Await-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap = Await-Op ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $res = Recognize-SoftwareBitmap $engine $bitmap $bitmap.PixelWidth $bitmap.PixelHeight
        Write-JsonLine @{
          ok = $true
          page = $pageNum
          pageCount = [int]$cachedPdfDoc.PageCount
          result = $res
        }
      } finally {
        if ($null -ne $bitmap) { try { $bitmap.Dispose() } catch {} }
        if ($null -ne $stream) { try { $stream.Dispose() } catch {} }
        if ($null -ne $pdfPage) { try { $pdfPage.Dispose() } catch {} }
      }
      continue
    }

    if ($cmd -eq 'image') {
      $imgPath = [string]$req.imagePath
      $langTag = [string]$req.lang
      $engine = Get-OcrEngineForLang $langTag
      $storageFile = Await-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])
      $stream = $null
      $bitmap = $null
      try {
        $stream = Await-Op ($storageFile.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
        $decoder = Await-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap = Await-Op ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $res = Recognize-SoftwareBitmap $engine $bitmap $bitmap.PixelWidth $bitmap.PixelHeight
        Write-JsonLine @{ ok = $true; result = $res }
      } finally {
        if ($null -ne $bitmap) { try { $bitmap.Dispose() } catch {} }
        if ($null -ne $stream) { try { $stream.Dispose() } catch {} }
      }
      continue
    }

    Write-JsonLine @{ ok = $false; error = "Unknown command: $cmd" }
  } catch {
    Write-JsonLine @{ ok = $false; error = $_.Exception.Message }
  }
}
