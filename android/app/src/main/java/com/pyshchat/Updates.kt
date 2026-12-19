package com.pyshchat

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.OutputStream
import java.net.URL
import javax.net.ssl.HttpsURLConnection

// Only app-owned origins and versioned filenames. No redirects or URLs from manifests.
@Suppress("DEPRECATION")
class Updates(private val app:Context) {
    private val mirrors=listOf("https://pyshnet.ru/pyshchat/", "https://spamigor.ru/demoFiles/pyshchat/")
    private val prefs=app.getSharedPreferences("updates",0)
    private val flags=if(Build.VERSION.SDK_INT>=28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    private val installed by lazy { app.packageManager.getPackageInfo(app.packageName,flags) }
    private val dir=File(app.cacheDir,"updates")
    val apk=File(dir,"update.apk")

    private fun signers(info:PackageInfo)=requireNotNull(
        if(Build.VERSION.SDK_INT>=28) info.signingInfo?.apkContentsSigners else info.signatures
    ).toSet()

    private fun code(info:PackageInfo)=if(Build.VERSION.SDK_INT>=28) info.longVersionCode else info.versionCode.toLong()

    private fun verify(file:File,p:JSONObject) {
        require(file.length()==p.getLong("size") && file.version()==p.getString("sha256"))
        val candidate=requireNotNull(app.packageManager.getPackageArchiveInfo(file.path,flags))
        require(candidate.packageName==app.packageName && candidate.versionName==p.getString("version"))
        require(code(candidate)==p.getLong("versionCode") && code(candidate)>code(installed))
        val expected=signers(installed)
        require(expected.isNotEmpty() && signers(candidate)==expected)
    }

    private fun fetch(url:String,out:OutputStream,limit:Int,progress:((Int)->Unit)?=null) {
        val conn=URL(url).openConnection() as HttpsURLConnection
        val small=progress==null
        val deadline=SystemClock.elapsedRealtime()+if(small) 12000L else 600000L
        try {
            conn.connectTimeout=if(small) 4000 else 10000
            conn.readTimeout=if(small) 4000 else 20000
            conn.instanceFollowRedirects=false
            conn.useCaches=false
            conn.setRequestProperty("Accept-Encoding","identity")
            require(conn.responseCode==200)
            conn.inputStream.use { input ->
                val buf=ByteArray(65536)
                var total=0
                var last=-1
                while(true) {
                    check(!Thread.currentThread().isInterrupted && SystemClock.elapsedRealtime()<deadline)
                    val count=input.read(buf)
                    if(count<0) break
                    total+=count
                    require(total<=limit)
                    out.write(buf,0,count)
                    val percent=(100L*total/limit).toInt()
                    if(percent!=last) progress?.invoke(percent)
                    last=percent
                }
                if(!small) require(total==limit)
            }
        } finally { conn.disconnect() }
    }

    fun command(action:String,p:JSONObject,progress:(Int)->Unit):JSONObject {
        val result=JSONObject()
        when(action) {
            "updateInfo" -> result.put("version",installed.versionName).put("versionCode",code(installed))
                .put("lastCheck",prefs.getLong("lastCheck",0))
            "updateChecked" -> prefs.edit().putLong("lastCheck",System.currentTimeMillis()).apply()
            "updateManifest" -> {
                val buffer=ByteArrayOutputStream()
                fetch(mirrors[p.getInt("mirror")]+"version.json",buffer,32768)
                result.put("raw",buffer.toString("UTF-8"))
            }
            "updateDownload" -> {
                val version=p.getString("version")
                require(version.matches(Regex("[0-9]+[.][0-9]+[.][0-9]+")))
                val size=p.getInt("size")
                require(size in 1..268435456)
                dir.mkdirs()
                val partial=File(dir,"download.apk")
                try {
                    partial.outputStream().use {
                        fetch(mirrors[p.getInt("mirror")]+"PyshChat-"+version+".apk",it,size,progress)
                    }
                    verify(partial,p)
                    check(partial.renameTo(apk))
                } finally { partial.delete() }
            }
            "updateInstall" -> {
                verify(apk,p)
                result.put("permission",Build.VERSION.SDK_INT>=26 && !app.packageManager.canRequestPackageInstalls())
            }
            else -> error("Unknown update command")
        }
        return result
    }
}
