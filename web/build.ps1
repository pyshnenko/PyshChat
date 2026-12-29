$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/.."
$version = '0.1.9'
$runtime = 'node-v22.24.0-win-x64'
$archive = '.npm/webnode.zip'
$hash = '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366'
$stage = ".npm/web-$([guid]::NewGuid())"
$folder = "releases/web-$version"
New-Item -ItemType Directory -Force $stage,$folder | Out-Null
if (!(Test-Path $archive)) {
    Invoke-WebRequest "https://nodejs.org/dist/v22.24.0/$runtime.zip" -OutFile $archive
}
if ((Get-FileHash $archive).Hash -ne $hash) { throw 'Unexpected Node.js archive' }
tar.exe -xf $archive -C $stage --strip-components=1 "$runtime/node.exe" "$runtime/LICENSE"
if ($LASTEXITCODE) { throw 'Cannot extract Node.js' }
& ./node_modules/.bin/tsc.cmd -p web --outDir $stage
if ($LASTEXITCODE) { throw 'TypeScript failed' }
Copy-Item web/index.html,web/style.css,web/app.js "$stage/web/"
Copy-Item web/PyshChat.cmd,web/README.md $stage
$file = "$folder/PyshChat-Web-$version-win-x64.zip"
if (Test-Path $file) { throw "Already exists: $file" }
Compress-Archive -Path "$stage/*" -DestinationPath $file
Get-FileHash $file
