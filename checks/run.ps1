param([switch]$Large)
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot/.."
# Compile Android code with the actual RN classpath, resources and generated BuildConfig.
& ./android/gradlew.bat -p android :app:compileReleaseKotlin :app:compileReleaseJavaWithJavac -Prustore=false --max-workers=4 --console=plain
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$gradleHome = if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { "$env:USERPROFILE/.gradle" }
$lib = (Get-ChildItem "$gradleHome/wrapper/dists" -Recurse -Filter 'kotlin-compiler-embeddable-*.jar' |
    Sort-Object Name -Descending | Select-Object -First 1).DirectoryName
if (!$lib) { throw 'Run Gradle wrapper first' }
$stdlib = (Get-ChildItem "$lib/kotlin-stdlib-2*.jar" | Select-Object -First 1).FullName
$src = 'android/app/src/main/java/com/pyshchat'
$java = "$env:JAVA_HOME/bin/java.exe"
$classes = 'android/build/standalone-checks'
& $java -cp "$lib/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -classpath $stdlib -d $classes "$src/Rules.kt" checks/Checks.kt
if ($LASTEXITCODE) { exit $LASTEXITCODE }
& "$env:JAVA_HOME/bin/javac.exe" -d $classes "$src/MediaRelay.java" checks/MediaRelayCheck.java
if ($LASTEXITCODE) { exit $LASTEXITCODE }
& $java -cp $classes com.pyshchat.MediaRelayCheck
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$options = if ($Large) { '--large' } else { '--small' }
& $java -cp "$classes;$stdlib" com.pyshchat.ChecksKt $options
exit $LASTEXITCODE
