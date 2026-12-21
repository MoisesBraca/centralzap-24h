param(
  [string]$OutPath = "$PSScriptRoot\app.ico"
)

Add-Type -AssemblyName System.Drawing

function New-AppBitmap([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::Transparent)

  $pad = [int]($size * 0.06)
  $d = $size - ($pad * 2)

  # WhatsApp emerald circle (#25D366)
  $greenBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 37, 211, 102))
  $g.FillEllipse($greenBrush, $pad, $pad, $d, $d)

  # Subtle inner dark ring / white speech bubble outline
  $whitePen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, [float]([Math]::Max(2.2, $size * 0.085)))
  $whitePen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $whitePen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $whitePen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round

  $bPad = [int]($size * 0.22)
  $bSize = $size - ($bPad * 2)
  $g.DrawArc($whitePen, $bPad, $bPad, $bSize, $bSize, 150, 290)

  # Speech bubble tail (bottom-left)
  $p1 = New-Object System.Drawing.PointF(([float]($size * 0.26)), ([float]($size * 0.65)))
  $p2 = New-Object System.Drawing.PointF(([float]($size * 0.21)), ([float]($size * 0.79)))
  $p3 = New-Object System.Drawing.PointF(([float]($size * 0.36)), ([float]($size * 0.74)))
  $g.DrawLines($whitePen, @($p1, $p2, $p3))

  # Phone handset arc inside bubble
  $handPen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, [float]([Math]::Max(2.2, $size * 0.095)))
  $handPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $handPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawArc($handPen, [float]($size * 0.34), [float]($size * 0.32), [float]($size * 0.34), [float]($size * 0.34), 40, 100)

  $g.Dispose()
  $greenBrush.Dispose()
  $whitePen.Dispose()
  $handPen.Dispose()
  return $bmp
}

# Build multi-size PNG-encoded ICO (32x32, 64x64, 128x128)
$sizes = @(32, 64, 128)
$pngBuffers = @()
foreach ($s in $sizes) {
  $bmp = New-AppBitmap $s
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngBuffers += ,($ms.ToArray())
  $ms.Dispose()
  $bmp.Dispose()
}

$fs = [System.IO.File]::Create($OutPath)
$bw = New-Object System.IO.BinaryWriter($fs)

# ICONDIR header
$bw.Write([UInt16]0)
$bw.Write([UInt16]1)
$bw.Write([UInt16]$sizes.Count)

$offset = 6 + (16 * $sizes.Count)
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $s = $sizes[$i]
  $buf = $pngBuffers[$i]
  $bw.Write([byte]($s % 256))
  $bw.Write([byte]($s % 256))
  $bw.Write([byte]0)
  $bw.Write([byte]0)
  $bw.Write([UInt16]1)
  $bw.Write([UInt16]32)
  $bw.Write([UInt32]$buf.Length)
  $bw.Write([UInt32]$offset)
  $offset += $buf.Length
}

foreach ($buf in $pngBuffers) {
  $bw.Write($buf)
}

$bw.Flush()
$bw.Dispose()
$fs.Dispose()
Write-Host "Icon generated: $OutPath"
