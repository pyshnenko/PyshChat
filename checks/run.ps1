param([switch]$Large)
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/.."
$gradleHome = if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { "$env:USERPROFILE/.gradle" }
$lib = (Get-ChildItem "$gradleHome/wrapper/dists" -Recurse -Filter 'kotlin-compiler-embeddable-*.jar' |
    Sort-Object Name -Descending | Select-Object -First 1).DirectoryName
if (!$lib) { throw 'Run Gradle wrapper first' }
$stdlib = (Get-ChildItem "$lib/kotlin-stdlib-2*.jar" | Select-Object -First 1).FullName
$src = 'android/app/src/main/java/com/pyshchat'
$java = "$env:JAVA_HOME/bin/java.exe"
$classes = 'android/build/standalone-checks'
& $java -cp "$lib/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -classpath "$stdlib;$env:ANDROID_HOME/platforms/android-36/android.jar" -d $classes (Get-ChildItem "$src/*.kt" -Exclude Main*,Bridge.kt,SessionService.kt,Alerts.kt).FullName checks/Checks.kt
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$options = if ($Large) { '--large' } else { '--small' }
& $java -cp "$classes;$stdlib" com.pyshchat.ChecksKt $options
exit $LASTEXITCODE
