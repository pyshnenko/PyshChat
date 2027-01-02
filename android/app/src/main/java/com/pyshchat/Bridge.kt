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
    val alerts=Alerts(app) { ctx.emitDeviceEvent("PyshDecision",it.toString()) }
    fun dismissPip() {
        val screen=ctx.currentActivity ?: return
        screen.runOnUiThread {
            if(android.os.Build.VERSION.SDK_INT>=26 && screen.isInPictureInPictureMode)screen.moveTaskToBack(true)
        }
    }
    fun phoneEvent(event:JSONObject) { ctx.emitDeviceEvent("PyshPhone",event.toString()) }
    fun emitAlert(event:JSONObject) { ctx.emitDeviceEvent("PyshAlert",event.toString()) }
    private val updates=Updates(app)
    private val updateWorker=java.util.concurrent.Executors.newSingleThreadExecutor()
    private val previews=java.util.concurrent.Executors.newSingleThreadExecutor()
    override fun invalidate() {
        if(SessionService.bridge===this)SessionService.bridge=null
        cancelVoice()
        updateWorker.shutdownNow()
        previews.shutdownNow()
        archiveWorker.shutdown()
        super.invalidate()
    }
    private val identity by lazy { Identity() }
    private val db by lazy { History(app) }
    private val archive by lazy { Archive(app,db,identity.id) }
    private val archiveWorker=java.util.concurrent.Executors.newSingleThreadExecutor()
    private fun expireFiles() {
        archiveWorker.execute {
            runCatching {
                synchronized(SessionService.Companion) {
                    if(SessionService.room==null && !SessionService.restoring)archive.expire()
                }
            }.onFailure { notice="Не удалось выполнить автоочистку" }
        }
    }
    private var discovery=SessionService.discovery ?: Discovery(app).also { SessionService.discovery=it }
    private val activity get()=requireNotNull(ctx.currentActivity)
    private val profiles=app.getSharedPreferences("localProfile",0)
    @Volatile private var photoRequest:Promise?=null
    private val trust=app.getSharedPreferences("trust",0)
    @Volatile private var picker:Pair<Room,String>?=null
    @Volatile private var invite:JSONObject?=null
    @Volatile private var notice=""
    init {
        ctx.addActivityEventListener(object: BaseActivityEventListener() {
            override fun onActivityResult(activity:Activity,requestCode:Int,resultCode:Int,data:Intent?) {
                if(requestCode==503) {
                    val pending=photoRequest ?: return
                    photoRequest=null
                    val uri=data?.data
                    if(resultCode!=Activity.RESULT_OK || uri==null) pending.resolve("{}")
                    else previews.execute {
                        try {
                            pending.resolve(JSONObject().put("photo",thumbnail(app,uri)).toString())
                        } catch(e:Exception) { pending.reject("PHOTO","Не удалось прочитать фотографию",e) }
                    }
                    return
                }
                if(requestCode==501) {
                    val request=picker
                    val target=request?.first
                    picker=null
                    if(resultCode==Activity.RESULT_OK && target!=null && SessionService.room?.let { runCatching { it.channel(target.peerId) }.getOrNull() }===target)
                    {
                        val clips=data?.clipData
                        val files=if(clips==null) listOfNotNull(data?.data) else
                            (0 until clips.itemCount).mapNotNull { clips.getItemAt(it).uri }.distinct()
                        files.forEach { uri -> runCatching { target.send("",uri,request.second) }
                            .onFailure { notice="Не удалось отправить вложение" } }
                    }
                    return
                }
                if(resultCode!=Activity.RESULT_OK) return
                if(requestCode==502) {
                    runCatching {
                        invite=JSONObject(requireNotNull(data?.getStringExtra("SCAN_RESULT")))
                    }.onFailure { notice="Не удалось прочитать приглашение Pysh Chat" }
                }
            }
        })
    }
    private var recording:android.media.MediaRecorder?=null
    private var voiceFile:java.io.File?=null
    private var voiceRoom:Room?=null

    @Synchronized private fun cancelVoice() {
        runCatching { recording?.release() }
        recording=null
        voiceFile?.delete()
        voiceFile=null
        voiceRoom=null
    }
    @Suppress("DEPRECATION")
    @Synchronized private fun startVoice(chat:Room) {
        cancelVoice()
        try {
            val file=java.io.File.createTempFile("voice-", ".m4a",app.cacheDir)
            voiceFile=file
            voiceRoom=chat
            val recorder=if(android.os.Build.VERSION.SDK_INT>=31)android.media.MediaRecorder(app) else android.media.MediaRecorder()
            recording=recorder
            recorder.setAudioSource(android.media.MediaRecorder.AudioSource.MIC)
            recorder.setOutputFormat(android.media.MediaRecorder.OutputFormat.MPEG_4)
            recorder.setAudioEncoder(android.media.MediaRecorder.AudioEncoder.AAC)
            recorder.setAudioSamplingRate(44100)
            recorder.setAudioEncodingBitRate(64000)
            recorder.setOutputFile(file.absolutePath)
            recorder.setMaxDuration(301000)
            recorder.prepare()
            recorder.start()
        } catch(e:Exception){ cancelVoice(); throw e }
    }
    @Synchronized private fun stopVoice() {
        val recorder=recording ?: return
        try { recorder.stop() } finally { recorder.release();recording=null }
    }
    @Synchronized private fun finishVoice(chat:Room,reply:String) {
        try {
            check(voiceRoom===chat)
            stopVoice()
            chat.send("Voice-"+System.currentTimeMillis()+".m4a",copy=checkNotNull(voiceFile),voice=true,replyTo=reply)
            voiceFile=null
        } finally { cancelVoice() }
    }
    private val requests=java.util.concurrent.ConcurrentHashMap<String,java.util.concurrent.CompletableFuture<String>>()
    // Only socket/file workers wait for JS; never block the UI or native module queue.
    fun requestResume() { ctx.emitDeviceEvent("PyshResume","") }
    fun ask(payload:JSONObject):JSONObject {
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
    private val termsVersion = if(BuildConfig.RUSTORE) "store-1" else "direct-1"
    private fun accepted() = profiles.getString("acceptedTerms",null)==termsVersion && profiles.getLong("termsAt",0)>0
    override fun getConstants():Map<String,Any> = mapOf("storeBuild" to BuildConfig.RUSTORE, "appVersion" to BuildConfig.VERSION_NAME)
    override fun getName()="PyshChat"
    @ReactMethod fun command(action:String,json:String,promise:Promise) {
        try {
            val p=JSONObject(json)
            val room=SessionService.room
            fun channel()=checkNotNull(room).channel(p.optString("peerId"))
            fun attachment()=if(p.has("archive"))archive.open(p.getString("archive"),p.getString("key"))
                else channel().open(p.getString("key"))
            val result=JSONObject()
            when(action) {
                "acceptTerms" -> {
                    val time=System.currentTimeMillis()
                    check(profiles.edit().putString("acceptedTerms",termsVersion).putLong("termsAt",time).commit())
                    result.put("acceptedAt",time)
                }
                "options" -> result.put("acceptedAt",if(accepted())profiles.getLong("termsAt",0) else 0L)
                    .put("options",app.chatOptions()).put("alerts",alerts.settings())
                "saveOptions" -> {
                    check(room==null && !SessionService.restoring)
                    val previous=app.chatOptions()
                    val key=p.getString("key")
                    require(key in listOf("mode","font","wall","preview","receipts","photo","dm","lock","allowDM","fileMB"))
                    previous.put(key,p.get("value"))
                    check(app.getSharedPreferences("preferences",0).edit().putString("options",previous.toString()).commit())
                    if(key=="lock"){
                        val screen=activity
                        screen.runOnUiThread {
                            val secure=android.view.WindowManager.LayoutParams.FLAG_SECURE
                            if(previous.getBoolean(key))screen.window.addFlags(secure) else screen.window.clearFlags(secure)
                        }
                    }
                    if(key=="preview" && !previous.getBoolean(key))alerts.clear()
                    result.put("options",previous)
                }
                "authenticate" -> {
                    val screen=activity
                    screen.runOnUiThread { authenticate(screen,promise) }
                    return
                }
                "ready" -> {
                    SessionService.bridge=this
                    expireFiles()
                    result.put("profile",profiles.getString("user",null)?.let { JSONObject(it) })
                }
                "timeline" -> {
                    val chat=channel()
                    check(chat.attempt==p.getString("session"))
                    chat.timeline(result,100,p.getLong("before"))
                }
                "overview","archivePage","clean","retention" -> {
                    archiveWorker.execute {
                        try {
                            if(action=="archivePage") {
                                promise.resolve(archive.page(p).toString())
                            } else {
                                if(action!="overview")synchronized(SessionService.Companion) {
                                    check(SessionService.room==null && !SessionService.restoring && db.session()==null)
                                    if(action=="clean")archive.clean(p)
                                    else { archive.retention(p.getInt("days")); archive.expire() }
                                }
                                promise.resolve(result.put("storage",archive.overview()).toString())
                            }
                        } catch(e:Exception) { promise.reject("ARCHIVE","Не удалось выполнить действие с историей",e) }
                    }
                    return
                }
                "access" -> {
                    check(room!=null && room.hosting && room.attempt==p.getString("session"))
                    room.journal.permissions(p.getJSONObject("access"))
                }
                "handover" -> room!!.handover(p)
                "retry" -> room?.wake()
                "readChanged" -> room?.readChanged(p.getString("session"),p.getLong("position"))
                "alert" -> alerts.show(p)
                "configureAlerts" -> alerts.configure(room,p)
                "systemAlerts" -> activity.startActivity(if(android.os.Build.VERSION.SDK_INT>=26)
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,app.packageName)
                    else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,android.net.Uri.parse("package:"+app.packageName)))
                "discard" -> if(room==null){
                    SessionService.restoring=false
                    db.clearSession()
                    app.stopService(Intent(app,SessionService::class.java))
                }
                "copyStats" -> {
                    val clipboard=app.getSystemService(android.content.ClipboardManager::class.java)!!
                    clipboard.setPrimaryClip(android.content.ClipData.newPlainText("Pysh Chat",p.getString("text")))
                }
                "updateInfo","updateManifest","updateDownload","updateChecked","updateInstall" -> {
                    check(!BuildConfig.RUSTORE && accepted())
                    updateWorker.execute {
                        try {
                            val output=updates.command(action,p) { percent ->
                                ctx.emitDeviceEvent("PyshUpdateProgress",percent)
                            }
                            if(action=="updateInstall"){
                                val screen=activity
                                val intent=if(output.getBoolean("permission")) {
                                    Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,android.net.Uri.parse("package:"+app.packageName))
                                } else {
                                    val uri=FileProvider.getUriForFile(app,app.packageName+".files",updates.apk)
                                    Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive")
                                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                }
                                screen.runOnUiThread {
                                    try {
                                        check(ctx.currentActivity===screen && SessionService.room==null)
                                        screen.startActivity(intent)
                                        promise.resolve(output.toString())
                                    } catch(e:Exception){ promise.reject("INSTALL","Не удалось запустить установку",e) }
                                }
                            } else promise.resolve(output.toString())
                        } catch(e:Exception){ promise.reject("UPDATE","Ошибка проверки обновления",e) }
                    }
                    return
                }
                "profile" -> result.put("profile",profiles.getString("user",null)?.let { JSONObject(it) })
                    .put("guideDone",profiles.getBoolean("guideDone",false))
                "finishGuide" -> {
                    check(accepted())
                    check(profiles.edit().putBoolean("guideDone",true).commit())
                }
                "saveProfile" -> {
                    check(room==null && json.length<=13000)
                    check(profiles.edit().putString("user",json).commit())
                }
                "choosePhoto" -> {
                    check(photoRequest==null)
                    photoRequest=promise
                    try {
                        activity.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type="image/*"
                        },503)
                    } catch(e:Exception) { photoRequest=null; throw e }
                    return
                }
                "state" -> {
                    if(room==null && !SessionService.restoring)db.session()?.let {
                        result.put("recovery",JSONObject().put("title",it.getString("title")).put("hosting",it.getBoolean("hosting")))
                    }
                    var selected=p.optString("selected")
                    if(room!=null) {
                        if(p.optBoolean("poll"))SessionService.phone?.pending(room,result)
                        result.put("alerts",alerts.settings())
                        val dest=MainActivity.destination.get()
                        if(p.optBoolean("poll") && dest!=null && room.admitted && dest.first==room.attempt &&
                            runCatching { room.channel(dest.second) }.isSuccess &&
                            MainActivity.destination.compareAndSet(dest,null)) {
                            selected=dest.second
                            result.put("peerId",selected)
                        }
                    }
                    if(room?.hosting==true){
                        val battery=app.registerReceiver(null,android.content.IntentFilter(Intent.ACTION_BATTERY_CHANGED))
                        if(battery!=null && battery.getIntExtra("plugged",-1)==0) {
                            val level=battery.getIntExtra("level",-1)
                            val scale=battery.getIntExtra("scale",100)
                            if(level>=0 && scale>0)result.put("battery",100*level/scale)
                        }
                    }
                    result.put("session",room?.snapshot(selected)).put("info",discovery.info).put("rooms",JSONArray(discovery.rooms.values.toList()))
                        .put("invite",invite).put("notice",notice).put("addresses",JSONArray(discovery.addresses()))
                        .put("trusted",JSONArray(trust.all.map { JSONObject().put("key",it.key).put("value",it.value) }))
                    notice=""
                }
                "scan" -> if(accepted() && room==null) {
                    // NSD releases a stopped listener asynchronously. Never reuse it for a new scan.
                    discovery.stop()
                    discovery=Discovery(app).also { SessionService.discovery=it }
                    discovery.scan()
                }
                "settings" -> activity.startActivity(Intent(Settings.ACTION_WIFI_SETTINGS))
                "web" -> room!!.enableWeb(p.getBoolean("enabled"))
                "local" -> { check(room!!.hosting); room.hotspot.start() }
                "hotspot" -> runCatching { activity.startActivity(Intent("android.settings.TETHER_SETTINGS")) }
                    .getOrElse { activity.startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS)) }
                "host","join","restore","resumeBackground" -> {
                    check(accepted())
                    val background=action=="resumeBackground"
                    if(background && (!SessionService.restoring || room!=null)){
                        promise.resolve("{}")
                        return
                    }
                    check(room==null)
                    val saved=if(background || action=="restore")checkNotNull(db.session()) else null
                    check(saved!=null || db.session()==null)
                    val args=saved ?: p
                    val name=args.getString("name").trim()
                    val title=args.optString("title","Комната").trim()
                    require(name.length in 1..40 && title.length in 1..40)
                    val policy:(JSONObject)->JSONObject={ checkNotNull(SessionService.bridge).ask(it) }
                    val next=if(saved!=null){
                        val hosting=saved.getBoolean("hosting")
                        val owner=saved.getString("ownerId")
                        val id=UUID.fromString(saved.getString("roomId")).toString()
                        check(saved.getString("device")==identity.id && owner.matches(Regex("[a-f0-9]{64}")))
                        check(hosting==(owner==identity.id) && hosting==saved.getString("host").isEmpty())
                        if(!hosting)verifyPin(trust.getString("room:"+id,null),owner)
                        Room(policy,app,identity,db,name,title,saved.getString("host"),saved.getInt("port"),id,owner,saved=saved)
                    } else if(action=="host") Room(policy,app,identity,db,name,title) else {
                        val host=p.getString("host").trim()
                        val port=p.getInt("port")
                        require(host.length in 1..253 && port in 1..65535)
                        val id=p.optString("roomId")
                        val owner=p.optString("ownerId")
                        require(owner.isEmpty() || owner.matches(Regex("[a-f0-9]{64}")))
                        if(owner.isNotEmpty()) verifyPin(trust.getString("room:"+id,null),owner)
                        Room(policy,app,identity,db,name,title,host,port,id,owner)
                    }
                    discovery.stop()
                    discovery=Discovery(app).also { SessionService.discovery=it }
                    try {
                        synchronized(SessionService.Companion){
                            check(!background || SessionService.restoring)
                            next.alerts={ SessionService.bridge?.emitAlert(it) }
                            next.start()
                            SessionService.room=next
                            SessionService.restoring=false
                        }
                        if(!background)androidx.core.content.ContextCompat.startForegroundService(app,Intent(app,SessionService::class.java))
                        if(next.hosting) runCatching { discovery.publish(next) }.onFailure { discovery.info="Поиск недоступен · используйте QR" }
                        invite=null
                    } catch(e:Exception) {
                        next.close()
                        if(saved==null)db.clearSession()
                        SessionService.room=null
                        throw e
                    }
                }
                "stop" -> {
                    SessionService.finishRoom()
                    expireFiles()
                    app.stopService(Intent(app,SessionService::class.java))
                }
                "remember" -> check(trust.edit().putString("guest:"+p.getString("id"),p.getString("name")).commit())
                "forget" -> check(trust.edit().remove(p.getString("key")).commit())
                "dialog" -> room!!.openDialog(p.getString("peerId"))
                "disconnect" -> room!!.disconnect(p.getString("id"))
                "copy" -> app.getSystemService(android.content.ClipboardManager::class.java)
                    .setPrimaryClip(android.content.ClipData.newPlainText("Pysh Chat",p.getString("text")))
                "mediaRelay" -> {
                    check(room!=null && room.attempt==p.getString("session"))
                    val network=app.getSystemService(android.net.ConnectivityManager::class.java)
                    if(network!=null)runCatching {
                        val caps=network.getNetworkCapabilities(network.activeNetwork)
                        result.put("vpn",caps?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_VPN)==true)
                        val wifi=JSONArray()
                        @Suppress("DEPRECATION")
                        for(net in network.allNetworks) {
                            if(network.getNetworkCapabilities(net)?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)!=true)continue
                            network.getLinkProperties(net)?.linkAddresses?.forEach { wifi.put(it.address.hostAddress) }
                        }
                        result.put("wifi",wifi)
                    }
                    room.requestMedia(p){ promise.resolve(result.put("media",it).toString()) }
                    return
                }
                "phoneState" -> {
                    check(room!=null && room.attempt==p.getString("session"))
                    checkNotNull(SessionService.phone).update(channel(),p)
                }
                "audioRoute" -> result.put("route",checkNotNull(SessionService.phone).route(p.getString("route")))
                "callSignal" -> {
                    check(room!=null && room.attempt==p.getString("session"))
                    val chat=channel()
                    val data=p.getJSONObject("signal")
                    checkNotNull(SessionService.phone).send(chat,data)
                }
                "typing" -> channel().setTyping(p.getBoolean("active"))
                "draft" -> {
                    val chat=channel()
                    check(chat.attempt==p.getString("session"))
                    result.put("draft",chat.draft(if(p.has("text"))p.getString("text") else null))
                }
                "voiceStart" -> startVoice(channel())
                "voiceStop" -> stopVoice()
                "voiceCancel" -> cancelVoice()
                "voiceSend" -> finishVoice(channel(),p.optString("replyTo"))
                "send","change" -> {
                    // The composer may clear its draft only after the local SQLite commit.
                    // Never wait on this thread: the worker calls back into JS for validation.
                    val done:(Exception?)->Unit={ failure ->
                        if(failure==null)promise.resolve("{}")
                        else promise.reject("QUEUE","Не удалось сохранить сообщение. Повторите отправку.",failure)
                    }
                    if(action=="send")channel().send(p.getString("text"),replyTo=p.optString("replyTo"),onQueued=done)
                    else channel().change(p.getString("key"),p.getString("change"),p.optString("text"),done)
                    return
                }
                "forward" -> room!!.forward(p.optString("peerId"),p.getString("key"),p.getString("destination"))
                "pick" -> { picker=channel() to p.optString("replyTo"); activity.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true)
                    type="*/*"
                },501) }
                "download" -> channel().download(p.getString("key"))
                "poster" -> {
                    val (file,_)=attachment()
                    require(file.isFile)
                    previews.execute {
                        runCatching {
                            val poster=java.io.File(app.cacheDir,file.name+".jpg")
                            if(!poster.isFile) {
                                val bitmap=if(android.os.Build.VERSION.SDK_INT>=29)
                                    android.media.ThumbnailUtils.createVideoThumbnail(file,android.util.Size(640,480),null)
                                else android.media.ThumbnailUtils.createVideoThumbnail(file.path,1)
                                if(bitmap!=null) {
                                    val temp=java.io.File.createTempFile("preview",".jpg",app.cacheDir)
                                    try {
                                        temp.outputStream().use { check(bitmap.compress(Bitmap.CompressFormat.JPEG,82,it)) }
                                        check(temp.renameTo(poster))
                                    } finally { bitmap.recycle(); temp.delete() }
                                }
                            }
                            if(poster.isFile) result.put("image",android.net.Uri.fromFile(poster).toString())
                        }
                        promise.resolve(result.toString())
                    }
                    return
                }
                "saveDownload","share" -> {
                    val (file,label)=attachment()
                    check(file.isFile)
                    val name=exportName(label)
                    val mime=MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.').lowercase())
                        ?: "application/octet-stream"
                    if(action=="saveDownload") {
                        previews.execute {
                            try {
                                saveDownload(app,file,name,mime)
                                promise.resolve("{}")
                            } catch(e:Exception) {
                                promise.reject("SAVE","Не удалось сохранить файл в загрузки",e)
                            }
                        }
                        return
                    }
                    val uri=FileProvider.getUriForFile(app,app.packageName+".files",file,name)
                    val send=Intent(Intent.ACTION_SEND).apply {
                        type=mime
                        putExtra(Intent.EXTRA_STREAM,uri)
                        clipData=android.content.ClipData.newRawUri(name,uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    activity.startActivity(Intent.createChooser(send,"Поделиться"))
                }
                "open" -> {
                    val (file,name)=attachment()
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
