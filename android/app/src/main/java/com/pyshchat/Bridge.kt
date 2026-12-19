package com.pyshchat

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.provider.Settings
import android.util.Base64
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.ViewManager
import com.google.zxing.BarcodeFormat
import com.google.zxing.integration.android.IntentIntegrator
import com.journeyapps.barcodescanner.BarcodeEncoder
import org.json.*
import java.io.ByteArrayOutputStream
import java.util.UUID

class ChatPackage : ReactPackage {
    override fun createNativeModules(reactContext:ReactApplicationContext) = listOf<NativeModule>(Bridge(reactContext))
    override fun createViewManagers(reactContext:ReactApplicationContext) = emptyList<ViewManager<in Nothing,in Nothing>>()
}

class Bridge(private val ctx:ReactApplicationContext):ReactContextBaseJavaModule(ctx) {
    private val app=ctx.applicationContext
    private val identity by lazy { Identity() }
    private val db by lazy { History(app) }
    private val discovery=SessionService.discovery ?: Discovery(app).also { SessionService.discovery=it }
    private val activity get()=requireNotNull(ctx.currentActivity)
    private val trust=app.getSharedPreferences("trust",0)
    @Volatile private var invite:JSONObject?=null
    @Volatile private var notice=""
    init {
        ctx.addActivityEventListener(object: BaseActivityEventListener() {
            override fun onActivityResult(activity:Activity,requestCode:Int,resultCode:Int,data:Intent?) {
                if(resultCode!=Activity.RESULT_OK) return
                if(requestCode==501) data?.data?.let { uri -> SessionService.room?.takeIf { it.admitted }?.send("",uri) }
                if(requestCode==502) {
                    runCatching {
                        invite=JSONObject(requireNotNull(data?.getStringExtra("SCAN_RESULT")))
                    }.onFailure { notice="Не удалось прочитать приглашение Pysh Chat" }
                }
            }
        })
    }
    private val requests=java.util.concurrent.ConcurrentHashMap<String,java.util.concurrent.CompletableFuture<String>>()
    // Only socket/file workers wait for JS; never block the UI or native module queue.
    private fun ask(payload:JSONObject):JSONObject {
        val id=UUID.randomUUID().toString()
        val reply=java.util.concurrent.CompletableFuture<String>()
        requests[id]=reply
        try {
            ctx.emitDeviceEvent("PyshControl",payload.put("id",id).toString())
            val response=reply.get(10,java.util.concurrent.TimeUnit.SECONDS)
            require(response.isNotEmpty())
            return JSONObject(response)
        } finally { requests.remove(id) }
    }
    @ReactMethod fun respond(id:String,value:String) { requests[id]?.complete(value) }
    override fun getName()="PyshChat"
    @ReactMethod fun command(action:String,json:String,promise:Promise) {
        try {
            val p=JSONObject(json)
            val room=SessionService.room
            val result=JSONObject()
            when(action) {
                "state" -> {
                    result.put("session",room?.snapshot()).put("info",discovery.info).put("rooms",JSONArray(discovery.rooms.values.toList()))
                        .put("invite",invite).put("notice",notice).put("addresses",JSONArray(discovery.addresses()))
                        .put("trusted",JSONArray(trust.all.map { JSONObject().put("key",it.key).put("value",it.value) }))
                    notice=""
                }
                "scan" -> if(room==null) { discovery.stop(); discovery.scan() }
                "settings" -> activity.startActivity(Intent(Settings.ACTION_WIFI_SETTINGS))
                "local" -> { check(room!!.hosting); room.hotspot.start() }
                "hotspot" -> runCatching { activity.startActivity(Intent("android.settings.TETHER_SETTINGS")) }
                    .getOrElse { activity.startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS)) }
                "host","join" -> {
                    check(room==null)
                    val name=p.getString("name").trim()
                    val title=p.optString("title","Комната").trim()
                    require(name.length in 1..40 && title.length in 1..40)
                    val next=if(action=="host") Room(::ask,app,identity,db,name,title) else {
                        val host=p.getString("host").trim()
                        val port=p.getInt("port")
                        require(host.length in 1..253 && port in 1..65535)
                        val id=p.optString("roomId")
                        val owner=p.optString("ownerId")
                        require(owner.isEmpty() || owner.matches(Regex("[a-f0-9]{64}")))
                        if(owner.isNotEmpty()) verifyPin(trust.getString("room:"+id,null),owner)
                        Room(::ask,app,identity,db,name,title,host,port,id,owner)
                    }
                    discovery.stop()
                    try {
                        next.start()
                        SessionService.room=next
                        app.startService(Intent(app,SessionService::class.java))
                        if(next.hosting) runCatching { discovery.publish(next) }.onFailure { discovery.info="Поиск недоступен · используйте QR" }
                        invite=null
                    } catch(e:Exception) {
                        next.close()
                        SessionService.room=null
                        throw e
                    }
                }
                "stop" -> {
                    SessionService.finishRoom()
                    app.stopService(Intent(app,SessionService::class.java))
                }
                "remember" -> check(trust.edit().putString("guest:"+p.getString("id"),p.getString("name")).commit())
                "forget" -> check(trust.edit().remove(p.getString("key")).commit())
                "send" -> room!!.send(p.getString("text"))
                "pick" -> activity.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type="*/*"
                },501)
                "download" -> room!!.download(p.getString("key"))
                "open" -> {
                    val (file,name)=room!!.open(p.getString("key"))
                    val uri=FileProvider.getUriForFile(app,app.packageName+".files",file,name)
                    val mime=MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.').lowercase())
                    activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri,mime ?: "*/*")
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
                }
                "qr" -> {
                    check(room!!.hosting)
                    val data=JSONObject().put("v",1).put("roomId",room.roomId).put("ownerId",room.ownerId)
                        .put("host",p.getString("host")).put("port",room.port)
                    val bitmap=BarcodeEncoder().encodeBitmap(data.toString(),BarcodeFormat.QR_CODE,640,640)
                    val bytes=ByteArrayOutputStream()
                    bitmap.compress(Bitmap.CompressFormat.PNG,100,bytes)
                    result.put("image","data:image/png;base64,"+Base64.encodeToString(bytes.toByteArray(),Base64.NO_WRAP))
                }
                "camera" -> {
                    invite=null
                    IntentIntegrator(activity).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
                        .setPrompt("Наведите камеру на QR комнаты").setRequestCode(502).initiateScan()
                }
                "cancel" -> invite=null
            }
            promise.resolve(result.toString())
        } catch(e:Exception) { promise.reject("CHAT",if(e.message=="Ключ сервера изменился") e.message else "Действие не выполнено: "+e.javaClass.simpleName,e) }
    }
}
