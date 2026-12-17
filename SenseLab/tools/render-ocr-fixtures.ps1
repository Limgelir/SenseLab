# Windows only. Rasterization can differ by a few pixels across processes. Write previews only.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Join-Path $PSScriptRoot '..\data'
$dir = Join-Path $root 'samples\.cache'
$manifest = Get-Content -LiteralPath (Join-Path $root 'samples\manifest.v1.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$null = [System.IO.Directory]::CreateDirectory($dir)
$question = (Get-Content -LiteralPath (Join-Path $root 'packs\interest.v1.json') -Encoding UTF8 -Raw | ConvertFrom-Json).questions |
    Where-Object { $_.id -eq 'Q101' }
if ($question.sentence -ne 'The bank charges interest on student loans.') { throw 'Unexpected sample source' }
$font = [System.Drawing.Font]::new('Georgia', 64, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
if ($font.Name -ne 'Georgia') { throw 'Georgia font required' }
try {
    foreach ($test in @(@('normal',31),@('low-contrast',218),@('blank',248))) {
        $fileName = $test[0]+'.png'
        $original = Join-Path $root ('samples\'+$fileName)
        $reference = ($manifest.images | Where-Object { $_.file -eq $fileName }).sha256
        if ((Get-FileHash -LiteralPath $original -Algorithm SHA256).Hash -ne $reference) { throw "Original file changed $fileName" }
        $bitmap = [System.Drawing.Bitmap]::new(1600,400,[System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
        $g = [System.Drawing.Graphics]::FromImage($bitmap)
        $format = [System.Drawing.StringFormat]::new()
        $bytes = [System.IO.MemoryStream]::new()
        $ink = [int]$test[1]
        $brush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb($ink,$ink,$ink))
        try {
            $g.Clear([System.Drawing.Color]::FromArgb(248,248,248))
            $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
            $format.Alignment = [System.Drawing.StringAlignment]::Center
            $format.LineAlignment = [System.Drawing.StringAlignment]::Center
            $format.FormatFlags = [System.Drawing.StringFormatFlags]::NoWrap
            if ($test[0] -ne 'blank') {
                if ($g.MeasureString($question.sentence,$font).Width -gt 1510) { throw 'Text may clip' }
                $g.DrawString($question.sentence,$font,$brush,[System.Drawing.RectangleF]::new(0,0,1600,400),$format)
            }
            $bitmap.Save($bytes,[System.Drawing.Imaging.ImageFormat]::Png)
            $bytes.Position = 0
            $hash = (Get-FileHash -InputStream $bytes -Algorithm SHA256).Hash
            $path = Join-Path $dir ($test[0]+'-'+$hash+'.png')
            if (Test-Path -LiteralPath $path) {
                $prior = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
                if ($prior -ne $hash) { throw "Different fixture already exists $path ($prior vs $hash)" }
            } else {
                [System.IO.File]::WriteAllBytes($path,$bytes.ToArray())
            }
            Write-Output ("Preview {0}, original hash match = {1}" -f $path, ($reference -eq $hash))
        } finally {
            $bytes.Dispose()
            $brush.Dispose()
            $format.Dispose()
            $g.Dispose()
            $bitmap.Dispose()
        }
    }
} finally { $font.Dispose() }
