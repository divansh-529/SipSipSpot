# Builds the Android APK for Sip Sip Spot.
# Needs (one time, free): Android Studio installed and opened once, so the Android SDK is downloaded.
# Output: release\SipSipSpot.apk  -> send it to both phones (WhatsApp / Drive) and install.
#
# Usage (from the project folder):  powershell -ExecutionPolicy Bypass -File scripts\build-apk.ps1
param([int]$VersionCode = 0)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

# Java: Android builds need JDK 17-21. Android Studio ships one ("jbr").
$jbr = @("$env:ProgramFiles\Android\Android Studio\jbr", "$env:LOCALAPPDATA\Programs\Android Studio\jbr") | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($jbr) { $env:JAVA_HOME = $jbr; $env:Path = "$jbr\bin;$env:Path" }
elseif (-not $env:JAVA_HOME) { throw 'Install Android Studio (free) first: https://developer.android.com/studio' }

# Android SDK
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk" }
if (-not (Test-Path $env:ANDROID_HOME)) { throw "Android SDK not found at $env:ANDROID_HOME. Open Android Studio once and finish its setup wizard." }

# Version code: GitHub builds use their run number (1, 2, 3...). A local build defaults to 1 so the
# GitHub builds can still install over it. Phones refuse an APK whose number is lower than the installed one.
if ($VersionCode -eq 0) { $VersionCode = 1 }
$env:VERSION_CODE = "$VersionCode"

Write-Host '1/3 Building the web app...' -ForegroundColor Cyan
npm run build; if ($LASTEXITCODE) { throw 'web build failed' }
Write-Host '2/3 Copying into the Android project...' -ForegroundColor Cyan
npx cap sync android; if ($LASTEXITCODE) { throw 'cap sync failed' }

Write-Host '3/3 Building the APK (first run downloads Gradle, takes a few minutes)...' -ForegroundColor Cyan
Push-Location android
$signed = Test-Path 'keystore.properties'
if ($signed) { .\gradlew.bat assembleRelease } else { Write-Warning 'android\keystore.properties missing: building an unsigned DEBUG apk.'; .\gradlew.bat assembleDebug }
$code = $LASTEXITCODE
Pop-Location
if ($code) { throw 'Gradle build failed' }

New-Item -ItemType Directory -Force release | Out-Null
$apk = if ($signed) { 'android\app\build\outputs\apk\release\app-release.apk' } else { 'android\app\build\outputs\apk\debug\app-debug.apk' }
Copy-Item $apk 'release\SipSipSpot.apk' -Force
Write-Host "Done: $(Resolve-Path release\SipSipSpot.apk)  (versionCode $VersionCode)" -ForegroundColor Green
