package com.pyshchat

import android.app.*
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.BitmapFactory
import android.media.*
import android.os.*
import android.util.Base64
import org.json.*
import java.util.UUID

// The service owns the ring timeout even when no React activity is mounted.
class Phone(private val service:SessionService) {
    private val manager=service.getSystemService(NotificationManager::class.java)!!
    private val audio=service.getSystemService(AudioManager::class.java)!!
    private val power=service.getSystemService(PowerManager::class.java)!!
    private val handler=Handler(Looper.getMainLooper())
    private var base:Notification?=null
    private var current:Line?=null
    @Synchronized fun busy() = current!=null
    private class Line(val chat:Room,val signal:JSONObject,val incoming:Boolean){
        val id=signal.getString("id")
        val video=signal.getBoolean("video")
        val token=UUID.randomUUID().toString()
        var answer=false
        var waiting=incoming
        var media=false
        var deadline=Long.MAX_VALUE
        var started=0L
        var phase=if(incoming)"incoming" else "outgoing"
    }
    private var proximity:PowerManager.WakeLock?=null
    private var cpu:PowerManager.WakeLock?=null
    private var oldMode=0
    private var oldSpeaker=false
    private val recent=LinkedHashSet<String>()
    val mediaActive get()=synchronized(this){current?.media==true}
    val videoActive get()=synchronized(this){current?.let { it.media && it.video }==true}

    init {
        if(Build.VERSION.SDK_INT>=26){
            manager.createNotificationChannel(NotificationChannel("incoming","Входящие звонки",NotificationManager.IMPORTANCE_HIGH).apply {
                enableVibration(true)
                setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build())
            })
            manager.createNotificationChannel(NotificationChannel("missed","Пропущенные звонки",NotificationManager.IMPORTANCE_DEFAULT))
        }
    }
    @Synchronized fun foreground(notification:Notification) {
        base=notification
        val line=current
        val shown=if(line!=null && !line.waiting)build(line,false) else notification
        if(Build.VERSION.SDK_INT>=29){
            var types=ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
            if(Build.VERSION.SDK_INT>=30 && line?.media==true){
                types=types or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                if(line.video)types=types or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
            }
            service.startForeground(73,shown,types)
        }else service.startForeground(73,shown)
    }
    private fun build(line:Line,missed:Boolean):Notification {
        val ringing=line.waiting && !missed
        val channel=if(missed)"missed" else if(ringing)"incoming" else "room"
        val b=if(Build.VERSION.SDK_INT>=26)Notification.Builder(service,channel) else Notification.Builder(service)
        val show=Intent(service,MainActivity::class.java).setAction("com.pyshchat.OPEN_CHAT")
            .putExtra("session",line.chat.parent!!.attempt).putExtra("peerId",line.chat.peerId)
        val code=line.token.hashCode()
        val flags=PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val open=PendingIntent.getActivity(service,code,show,flags)
        val privateMode=service.chatOptions().optBoolean("lock") || !service.chatOptions().optBoolean("preview",true)
        val title=if(privateMode)"Pysh Chat" else line.chat.title
        val label=if(line.video)"Видеозвонок" else "Аудиозвонок"
        b.setContentTitle(title).setContentIntent(open).setSmallIcon(R.drawable.ic_pyshchat_notification)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setCategory(Notification.CATEGORY_CALL)
            .setContentText(when {
                missed -> "Пропущенный звонок"
                ringing -> "Входящий вызов · "+label
                line.phase=="recovering" -> "Восстанавливаем связь…"
                line.started==0L -> "Соединяем…"
                else -> label
            })
        if(!privateMode)runCatching {
            val data=Base64.decode(line.chat.callPhoto() ?: "",Base64.NO_WRAP)
            val bounds=BitmapFactory.Options().apply {inJustDecodeBounds=true}
            BitmapFactory.decodeByteArray(data,0,data.size,bounds)
            if(bounds.outWidth in 1..512 && bounds.outHeight in 1..512)b.setLargeIcon(BitmapFactory.decodeByteArray(data,0,data.size))
        }
        if(missed)return b.setAutoCancel(true).build()
        val end=PendingIntent.getService(service,code,Intent(service,SessionService::class.java)
            .setAction("hangup").putExtra("token",line.token),flags)
        b.setOngoing(true).setOnlyAlertOnce(true)
        if(ringing){
            val accept=PendingIntent.getActivity(service,code,Intent(service,MainActivity::class.java)
                .setAction("com.pyshchat.ANSWER").putExtra("token",line.token),flags)
            b.setPriority(Notification.PRIORITY_MAX)
            if(Build.VERSION.SDK_INT<26)b.setDefaults(Notification.DEFAULT_SOUND or Notification.DEFAULT_VIBRATE)
            // This is a separate alert, not the room's foreground notification.
            b.addAction(android.R.drawable.ic_menu_call,"Принять",accept)
                .addAction(android.R.drawable.ic_delete,"Отклонить",end)
        }else{
            if(line.started>0)b.setWhen(System.currentTimeMillis()-(SystemClock.elapsedRealtime()-line.started)).setUsesChronometer(true)
            b.addAction(android.R.drawable.ic_delete,"Завершить звонок",end)
        }
        return b.build()
    }
    private fun matches(c:Line,chat:Room,s:JSONObject)=c.chat===chat && c.id==s.optString("id") && c.video==s.optBoolean("video")
    private fun event(line:Line,s:JSONObject)=JSONObject().put("session",line.chat.parent!!.attempt).put("peer",line.chat.peerId).put("signal",s)
    private fun signal(line:Line,kind:String)=JSONObject().put("id",line.id).put("video",line.video).put("kind",kind)
    @Synchronized fun receive(chat:Room,s:JSONObject){
        if(chat.parent!==SessionService.room || s.opt("video") !is Boolean || !s.optString("id").matches(Regex("[a-z0-9-]{8,64}")))return
        val line=current
        if(s.optString("kind")=="invite"){
            val key=chat.peerId+":"+s.getString("id")
            if(!recent.add(key))return
            if(recent.size>128)recent.remove(recent.first())
            if(line!=null){
                runCatching { chat.sendCall(JSONObject().put("id",s.getString("id")).put("video",s.getBoolean("video")).put("kind","busy")) }
                return
            }
            val next=Line(chat,s,true)
            current=next
            runCatching { manager.notify(74,build(next,false)) }.onFailure { android.util.Log.w("PyshChat","Incoming notification: "+it.javaClass.simpleName) }
            timeout(next,35000)
        }else if(line!=null && matches(line,chat,s)){
            SessionService.bridge?.phoneEvent(event(line,s))
            if(s.optString("kind")=="end" || (s.optString("kind")=="busy" && line.phase=="outgoing"))finish(line,line.waiting)
        }
    }
    @Synchronized fun pending(room:Room,result:JSONObject){
        val line=current ?: return
        if(line.chat.parent===room && line.waiting){
            result.put("calls",JSONArray().put(event(line,line.signal).put("answer",line.answer)))
        }
    }
    @Synchronized fun answer(token:String?){
        val line=current ?: return
        if(line.token==token && line.waiting){line.answer=true;manager.cancel(74)}
    }
    @Synchronized fun send(chat:Room,s:JSONObject){
        try {
            sending(chat,s)
            chat.sendCall(s)
        }catch(error:Exception){
            current?.takeIf { matches(it,chat,s) }?.let { finish(it,false) }
            throw error
        }
    }
    private fun sending(chat:Room,s:JSONObject){
        val line=current
        when(s.getString("kind")){
            "invite" -> {
                check(line==null)
                val next=Line(chat,s,false)
                current=next
                timeout(next,35000)
                base?.let { foreground(it) }
            }
            "accept" -> {
                check(line!=null && matches(line,chat,s) && line.waiting)
                line.waiting=false
                manager.cancel(74)
                timeout(line,30000)
            }
            "end" -> if(line!=null && matches(line,chat,s))finish(line,false)
        }
    }
    private fun timeout(line:Line,ms:Long){
        line.deadline=SystemClock.elapsedRealtime()+ms
        handler.removeCallbacksAndMessages(line)
        handler.postAtTime({ synchronized(this){
            if(current===line)stop(line,line.waiting)
        } },line,SystemClock.uptimeMillis()+ms)
    }
    @Synchronized fun update(chat:Room,p:JSONObject){
        val line=current ?: return
        if(!matches(line,chat,p)||line.waiting)return
        line.phase=p.getString("phase")
        if(!line.media && p.optBoolean("media")){
            oldMode=audio.mode
            oldSpeaker=audio.isSpeakerphoneOn
            line.media=true
            base?.let { foreground(it) }
            cpu=power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"PyshChat:call").apply { acquire(12*60*60*1000L) }
            audio.mode=AudioManager.MODE_IN_COMMUNICATION
            runCatching { route(if(line.video)"speaker" else "earpiece") }
        }
        when(line.phase){
            "live" -> {
                line.deadline=Long.MAX_VALUE
                handler.removeCallbacksAndMessages(line)
                if(line.started==0L)line.started=SystemClock.elapsedRealtime()
            }
            "recovering" -> timeout(line,15000)
            "connecting" -> timeout(line,30000)
        }
        base?.let { foreground(it) }
    }
    @Synchronized fun route(name:String):String{
        check(current?.media==true)
        val bluetooth=name=="bluetooth"
        if(Build.VERSION.SDK_INT>=31){
            val target=audio.availableCommunicationDevices.firstOrNull {
                when(name){
                    "speaker" -> it.type==AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                    "bluetooth" -> it.type==AudioDeviceInfo.TYPE_BLUETOOTH_SCO || it.type==AudioDeviceInfo.TYPE_BLE_HEADSET
                    else -> it.type==AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
                }
            }
            if(target==null || !audio.setCommunicationDevice(target)){
                if(name!="earpiece")error("Audio device unavailable")
                audio.clearCommunicationDevice()
            }
        }else{
            if(bluetooth){check(audio.isBluetoothScoAvailableOffCall);audio.startBluetoothSco()}
            else if(audio.isBluetoothScoOn)audio.stopBluetoothSco()
            audio.isBluetoothScoOn=bluetooth
            audio.isSpeakerphoneOn=name=="speaker"
        }
        proximity?.let { if(it.isHeld)it.release() }
        proximity=null
        if(name=="earpiece" && current?.video==false && power.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK))
            proximity=power.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK,"PyshChat:near").apply { acquire(12*60*60*1000L) }
        return name
    }
    @Synchronized fun hangup(token:String?){current?.takeIf { it.token==token }?.let { stop(it,false) }}
    @Synchronized fun shutdown(){base=null;current?.let { stop(it,false) }}
    @Synchronized fun checkPeer(){
        current?.let {
            if(!it.chat.callAvailable() || SystemClock.elapsedRealtime()>=it.deadline)stop(it,it.waiting)
        }
    }
    private fun stop(line:Line,missed:Boolean){
        val end=signal(line,"end")
        runCatching { line.chat.sendCall(end) }
        SessionService.bridge?.phoneEvent(event(line,end))
        finish(line,missed)
    }
    private fun finish(line:Line,missed:Boolean){
        current=null
        SessionService.bridge?.dismissPip()
        handler.removeCallbacksAndMessages(line)
        manager.cancel(74)
        if(line.media){
            proximity?.let { if(it.isHeld)it.release() }
            cpu?.let { if(it.isHeld)it.release() }
            proximity=null;cpu=null
            runCatching {
                if(Build.VERSION.SDK_INT>=31)audio.clearCommunicationDevice()
                else {if(audio.isBluetoothScoOn)audio.stopBluetoothSco();audio.isSpeakerphoneOn=oldSpeaker}
                audio.mode=oldMode
            }
        }
        runCatching { base?.let { foreground(it) } }
        if(missed)runCatching { manager.notify(line.chat.peerId,75,build(line,true)) }
        runCatching {
            line.chat.logCall(JSONObject().put("id",line.id).put("video",line.video).put("incoming",line.incoming)
                .put("missed",missed).put("sentAt",System.currentTimeMillis())
                .put("seconds",if(line.started>0)(SystemClock.elapsedRealtime()-line.started)/1000 else -1))
        }
    }
}
