param(
    [Parameter(Mandatory=$true)][string]$Package,
    [Parameter(Mandatory=$true)][string]$Baseline
)
$ErrorActionPreference = 'Stop'
$expected = Get-Content -LiteralPath $Baseline -Raw -Encoding UTF8 | ConvertFrom-Json
$file = Get-Item -LiteralPath $Package
& (Join-Path $PSScriptRoot 'verify-official.ps1') -Package $file.FullName -Publisher $expected.publisher

Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($file.FullName)
try {
    $entries = @($archive.Entries | Where-Object { $_.FullName -ceq 'AppxManifest.xml' })
    if ($entries.Count -ne 1 -or $entries[0].Length -gt 1MB) { throw 'Invalid AppxManifest.xml' }
    $stream = $entries[0].Open()
    try {
        $settings = New-Object System.Xml.XmlReaderSettings
        $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
        $settings.XmlResolver = $null
        $reader = [Xml.XmlReader]::Create($stream, $settings)
        try {
            $doc = New-Object System.Xml.XmlDocument
            $doc.Load($reader)
        } finally { $reader.Dispose() }
    } finally { $stream.Dispose() }
} finally { $archive.Dispose() }
$ns = New-Object System.Xml.XmlNamespaceManager($doc.NameTable)
$ns.AddNamespace('a', 'http://schemas.microsoft.com/appx/manifest/foundation/windows10')
$identity = $doc.SelectNodes('/a:Package/a:Identity', $ns)
if ($identity.Count -ne 1) { throw 'Invalid package identity' }
$attributes = [ordered]@{ Name=$expected.packageIdentity; Version=$expected.codexVersion; ProcessorArchitecture=$expected.architecture; Publisher=$expected.publisher }
foreach ($key in $attributes.Keys) {
    $actual = $identity[0].GetAttribute($key)
    if (-not $attributes[$key] -or $actual -cne $attributes[$key]) { throw "MSIX ${key}: expected '$($attributes[$key])', found '$actual'" }
}
if ($file.Length -ne $expected.packageBytes) { throw 'MSIX length mismatch' }
if ((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ne $expected.packageSHA256) { throw 'MSIX SHA-256 mismatch' }
Write-Output ("Verified package baseline: {0} {1} ({2} bytes)" -f $expected.codexVersion,$expected.architecture,$file.Length)
