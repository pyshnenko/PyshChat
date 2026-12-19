package com.pyshchat

import android.app.*
import android.content.Intent
import android.os.Build

class SessionService : Service() {
    companion object { @Volatile var room: Room? = null
        @Volatile var discovery: Discovery? = null
        @Synchronized fun finishRoom() {
            discovery?.stop()
            room?.close()
            room=null
        }
    }
    override fun onBind(intent: Intent?) = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if(intent?.action=="stop" || room==null) {
            finishRoom()
            stopSelf()
            return START_NOT_STICKY
        }
        val channel="room"
        val builder=if(Build.VERSION.SDK_INT>=26) {
            getSystemService(NotificationManager::class.java)!!.createNotificationChannel(
                NotificationChannel(channel,"Локальная связь",NotificationManager.IMPORTANCE_LOW))
            Notification.Builder(this,channel)
        } else Notification.Builder(this)
        val stop=PendingIntent.getService(this,1,Intent(this,SessionService::class.java).setAction("stop"),PendingIntent.FLAG_IMMUTABLE)
        val show=PendingIntent.getActivity(this,2,packageManager.getLaunchIntentForPackage(packageName)!!,PendingIntent.FLAG_IMMUTABLE)
        startForeground(73,builder.setSmallIcon(android.R.drawable.stat_notify_chat).setContentTitle("Pysh Chat")
            .setContentText("Активен локальный сеанс").setContentIntent(show).setOngoing(true)
            .addAction(android.R.drawable.ic_delete,"Завершить сеанс",stop).build())
        return START_NOT_STICKY
    }
    override fun onDestroy() {
        if(room==null) discovery?.stop()
        super.onDestroy()
    }
}
