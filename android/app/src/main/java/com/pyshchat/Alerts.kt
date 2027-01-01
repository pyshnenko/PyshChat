package com.pyshchat

import android.app.*
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.util.Base64
import org.json.JSONObject

// Android owns channel overrides. Never delete/recreate a channel to undo the user's choices.
class Alerts(private val app:Context, private val decide:(JSONObject)->Unit) {
    private val manager=app.getSystemService(NotificationManager::class.java)!!
    private val prefs=app.getSharedPreferences("alerts",0)
    private val defaultSound get()=prefs.getBoolean("sound",true)
    private val vibrate get()=prefs.getBoolean("vibrate",true)
    private val privateMode get()=prefs.getBoolean("private",true)
    private val messages=mutableMapOf<String,JSONObject>()
    fun settings()=JSONObject().put("sound",defaultSound).put("vibrate",vibrate)
        .put("private",privateMode).put("enabled",manager.areNotificationsEnabled())

    @Synchronized fun configure(room:Room?,p:JSONObject) {
        val option=p.getString("option")
        val enabled=p.getBoolean("value")
        val key=if(option=="muted")checkNotNull(room).channel(p.optString("peerId")).notificationKey
            else option.also { require(it in listOf("sound","vibrate","private")) }
        prefs.edit().putBoolean(key,enabled).apply()
        if(option=="muted" && enabled) {
            cancel(p.optString("peerId"))
            manager.cancel("pysh:download:"+p.optString("peerId"),1)
        }
        if(option=="private" && enabled)clear()
    }
    @Synchronized fun clear() {
        messages.clear()
        manager.activeNotifications.filter { it.tag?.startsWith("pysh:")==true }
            .forEach { manager.cancel(it.tag,it.id) }
    }
    private fun cancel(peer:String) {
        val last=messages.remove(peer)
        val tag="pysh:message:"+peer
        if(last?.optBoolean("confirmed")==true) {
            // Give SystemUI a frame to process the replacement before cancellation.
            android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
                synchronized(this) { if(!messages.containsKey(peer))manager.cancel(tag,1) }
            },1000)
        } else manager.cancel(tag,1)
    }
    private fun builder():Notification.Builder {
        val sound=defaultSound
        val vibration=vibrate
        val builder=if(Build.VERSION.SDK_INT>=26) {
            val id="alerts-$sound-$vibration"
            if(manager.getNotificationChannel(id)==null) {
                val label=(if(sound)"Со звуком" else "Без звука") + (if(vibration)", вибрация" else ", без вибрации")
                manager.createNotificationChannel(NotificationChannel(id,label,NotificationManager.IMPORTANCE_DEFAULT).apply {
                    if(!sound)setSound(null,null)
                    enableVibration(vibration)
                    setShowBadge(true)
                })
            }
            Notification.Builder(app,id)
        } else Notification.Builder(app).setDefaults(
            (if(sound)Notification.DEFAULT_SOUND else 0) or (if(vibration)Notification.DEFAULT_VIBRATE else 0))
        return builder.setSmallIcon(R.drawable.ic_pyshchat_notification).setAutoCancel(true)
            .setVisibility(if(privateMode)Notification.VISIBILITY_SECRET else Notification.VISIBILITY_PUBLIC)
    }

    private fun action(cmd:String,label:String,p:JSONObject,tag:String):Notification.Action {
        val reply=cmd=="reply"
        val intent=Intent(app,SessionService::class.java).setAction(cmd)
            .setData(Uri.fromParts("pyshchat",tag+":"+p.optString("attempt")+":"+p.optString("key"),null))
            .putExtra("session",p.getString("session")).putExtra("peerId",p.optString("peerId"))
            .putExtra("channel",p.optString("channel")).putExtra("attempt",p.optString("attempt"))
            .putExtra("id",p.optString("id")).putExtra("key",p.optString("key"))
            .putExtra("position",p.optLong("position"))
        val flags=if(!reply)PendingIntent.FLAG_IMMUTABLE else if(Build.VERSION.SDK_INT>=31)PendingIntent.FLAG_MUTABLE else 0
        val pending=PendingIntent.getService(app,0,intent,flags or PendingIntent.FLAG_UPDATE_CURRENT)
        val action=Notification.Action.Builder(null,label,pending)
        if(reply)action.addRemoteInput(RemoteInput.Builder("text").setLabel("Сообщение").build())
        if(Build.VERSION.SDK_INT>=31)action.setAuthenticationRequired(true)
        return action.build()
    }

    // SystemUI retains RemoteInput history after a plain cancel. Acknowledge the
    // queued reply on the same tag first, without masking a newer incoming message.
    @Synchronized private fun acknowledge(peer:String,key:String) {
        if(messages[peer]?.optString("key")!=key)return
        val confirmed=builder().setOnlyAlertOnce(true).setContentTitle("Ответ добавлен в очередь")
        manager.notify("pysh:message:"+peer,1,confirmed.build())
        messages[peer]?.put("confirmed",true)
    }

    fun act(intent:Intent) {
        val room=SessionService.room ?: return
        if(!room.admitted || room.attempt!=intent.getStringExtra("session"))return
        if(app.getSystemService(KeyguardManager::class.java)!!.isDeviceLocked)return
        if(intent.action=="reply") {
            val peer=intent.getStringExtra("peerId") ?: return
            val channel=room.channel(peer)
            val key=intent.getStringExtra("key") ?: return
            val pos=intent.getLongExtra("position",0)
            val text=RemoteInput.getResultsFromIntent(intent)?.getCharSequence("text")?.toString()?.trim() ?: return
            if(text.length !in 1..3000 || channel.attempt!=intent.getStringExtra("channel"))return
            if(channel.unreadMessage(key,pos))channel.send(text,replyTo=key,onQueued={ failure ->
                if(failure==null && SessionService.room===room){
                    runCatching { acknowledge(peer,key) }
                    room.readChanged(channel.attempt,pos)
                }
            })
        } else if(room.hosting) {
            decide(JSONObject().put("session",room.attempt).put("id",intent.getStringExtra("id"))
                .put("attempt",intent.getStringExtra("attempt")).put("accept",intent.action=="accept"))
        }
    }

    @Synchronized fun show(p:JSONObject) {
        val room=SessionService.room ?: return
        if(room.attempt!=p.optString("session"))return
        val kind=p.getString("kind")
        val peer=p.optString("peerId")
        if(kind=="clear"){clear();return}
        if(kind=="cancel"){cancel(peer);return}
        if(kind=="decided"){manager.cancel("pysh:request:"+p.getString("id"),1);return}
        if(!room.admitted && kind!="ended")return
        val chat=room.channel(peer)
        if(p.has("channel") && p.getString("channel")!=chat.attempt)return
        if(kind=="read" || kind=="changed") {
            if(kind=="read" && peer.isEmpty())manager.cancel("pysh:approved:",1)
            val last=messages[peer]
            if(last==null) {
                if(chat.unread().first==0)cancel(peer)
                return
            }
            if(!chat.unreadMessage(last.getString("key"),last.getLong("position")) ||
                (kind=="changed" && last.optString("key")==p.optString("key")))cancel(peer)
            return
        }
        if(!manager.areNotificationsEnabled())return
        if((kind=="message" || kind=="download") && prefs.getBoolean(chat.notificationKey,false))return
        val tag="pysh:"+kind+":"+p.optString("id",peer)
        val open=Intent(app,MainActivity::class.java).setAction("com.pyshchat.OPEN_CHAT")
            .setData(Uri.fromParts("pyshchat",tag,null))
            .putExtra("session",room.attempt).putExtra("peerId",peer)
        val b=builder().setContentIntent(PendingIntent.getActivity(app,0,open,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
        when(kind) {
            "message" -> {
                val position=p.getLong("position")
                if(!chat.unreadMessage(p.getString("key"),position) || position<=(messages[peer]?.optLong("position") ?: 0))return
                val count=chat.unread().first
                val preview=if(app.chatOptions().optBoolean("preview",true))p.getString("preview") else "Новое сообщение"
                val title=if(peer.isEmpty())p.getString("name")+" · "+chat.title else chat.title
                b.setCategory(Notification.CATEGORY_MESSAGE).setNumber(count)
                    .setContentTitle(title).setContentText(preview)
                    .setStyle(Notification.BigTextStyle().bigText(preview))
                    .addAction(action("reply","Ответить",p,tag))
                if(count>1)b.setSubText("Новых: "+count)
                if(p.has("photo"))runCatching {
                    val bytes=Base64.decode(p.getString("photo"),Base64.NO_WRAP)
                    val options=BitmapFactory.Options().apply { inJustDecodeBounds=true }
                    BitmapFactory.decodeByteArray(bytes,0,bytes.size,options)
                    if(options.outWidth in 1..512 && options.outHeight in 1..512)
                        b.setLargeIcon(BitmapFactory.decodeByteArray(bytes,0,bytes.size))
                }
                messages[peer]=p
            }
            "request" -> b.setContentTitle("Заявка · "+room.title)
                .setContentText(p.getString("name")+" · Код: "+p.getString("code"))
                .addAction(action("accept","Принять",p,tag)).addAction(action("deny","Отклонить",p,tag))
            "approved" -> b.setContentTitle("Заявка одобрена").setContentText(room.title)
            "ended" -> b.setContentTitle("Владелец завершил комнату").setContentText(room.title)
            "download" -> b.setContentTitle("Загрузка завершена").setContentText(p.getString("file"))
            else -> return
        }
        manager.notify(tag,1,b.build())
    }
}
