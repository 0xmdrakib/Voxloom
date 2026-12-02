$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$sdk = Join-Path $root 'build\webview2'
$out = Join-Path $root 'build\native'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$webview = Join-Path $sdk 'lib\net462'
if (-not (Test-Path -LiteralPath (Join-Path $webview 'Microsoft.Web.WebView2.Core.dll'))) {
    $sdkVersion = '1.0.4370.26'
    $sdkZip = Join-Path $root 'build\webview2.zip'
    New-Item -ItemType Directory -Path (Split-Path $sdkZip -Parent) -Force | Out-Null
    $package = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/microsoft.web.webview2.$sdkVersion.nupkg"
    Invoke-WebRequest -UseBasicParsing -Uri $package -OutFile $sdkZip
    Expand-Archive -LiteralPath $sdkZip -DestinationPath $sdk -Force
}
New-Item -ItemType Directory -Path $out -Force | Out-Null
foreach ($name in @('Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll')) {
    Copy-Item -LiteralPath (Join-Path $webview $name) -Destination $out -Force
}
Copy-Item -LiteralPath (Join-Path $sdk 'runtimes\win-x64\native\WebView2Loader.dll') -Destination $out -Force
$references = @('/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.Net.Http.dll','/r:System.IO.Compression.dll',
    ('/r:' + (Join-Path $webview 'Microsoft.Web.WebView2.Core.dll')),
    ('/r:' + (Join-Path $webview 'Microsoft.Web.WebView2.WinForms.dll')))
& $csc /nologo /optimize+ /debug- /target:winexe /platform:x64 /codepage:65001 @references `
    ("/win32icon:" + (Join-Path $root 'design\Voxloom.ico')) `
    ("/win32manifest:" + (Join-Path $PSScriptRoot 'Voxloom.manifest')) `
    ("/out:" + (Join-Path $out 'Voxloom.exe')) `
    (Join-Path $PSScriptRoot 'Voxloom.cs') (Join-Path $PSScriptRoot 'AppBundle.cs') (Join-Path $PSScriptRoot 'AppPaths.cs')
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Copy-Item -LiteralPath (Join-Path $root 'design\mark.svg') -Destination (Join-Path $PSScriptRoot 'dist') -Force
$appAssets = Join-Path $PSScriptRoot 'dist\assets'
New-Item -ItemType Directory -Path $appAssets -Force | Out-Null
foreach ($name in @('dm-sans.woff2','dm-sans-OFL.txt','instrument-serif-italic.woff2','instrument-serif-italic-OFL.txt')) {
    Copy-Item -LiteralPath (Join-Path $root "website\dist\assets\$name") -Destination $appAssets -Force
}
Write-Output (Join-Path $out 'Voxloom.exe')
