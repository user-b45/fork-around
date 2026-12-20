# Package the original artwork into the formats required by Electron and Squirrel.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$source = [Drawing.Bitmap]::new("$PSScriptRoot/icon.png")
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$frames = foreach ($size in $sizes) {
    $bitmap = [Drawing.Bitmap]::new($size, $size)
    $canvas = [Drawing.Graphics]::FromImage($bitmap)
    $canvas.Clear($source.GetPixel(0, 0))
    $canvas.InterpolationMode = 'HighQualityBicubic'
    $canvas.PixelOffsetMode = 'HighQuality'
    $scale = $size / [Math]::Max($source.Width, $source.Height)
    $w = [int]($source.Width * $scale)
    $h = [int]($source.Height * $scale)
    $canvas.DrawImage($source, [int](($size-$w)/2), [int](($size-$h)/2), $w, $h)
    $canvas.Dispose()
    $stream = [IO.MemoryStream]::new()
    $bitmap.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
    if ($size -eq 128) {
        [IO.File]::WriteAllBytes("$PSScriptRoot/logo.png", $stream.ToArray())
    }
    if ($size -eq 256) {
        $bitmap.Save("$PSScriptRoot/setup.gif", [Drawing.Imaging.ImageFormat]::Gif)
    }
    ,$stream.ToArray()
    $stream.Dispose()
    $bitmap.Dispose()
}
$source.Dispose()

# ICO directory entries point to individual PNG frames.
$writer = [IO.BinaryWriter]::new([IO.File]::Create("$PSScriptRoot/icon.ico"))
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$frames.Count)
    $offset = 6 + 16 * $frames.Count
    for ($i = 0; $i -lt $frames.Count; $i++) {
        $dimension = $sizes[$i] % 256
        $writer.Write([byte[]]@($dimension, $dimension, 0, 0))
        $writer.Write([uint16]1)
        $writer.Write([uint16]32)
        $writer.Write([int]$frames[$i].Length)
        $writer.Write([int]$offset)
        $offset += $frames[$i].Length
    }
    foreach ($frame in $frames) { $writer.Write([byte[]]$frame) }
} finally {
    $writer.Dispose()
}
