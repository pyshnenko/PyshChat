package com.pyshchat

import android.app.*
import android.content.Intent
import android.net.*
import android.os.Build
import android.os.Handler
import android.os.Looper

class SessionService : Service() {
    companion object {
        @Volatile var phone:Phone?=null
        @Volatile var room: Room? = null
        @Volatile var discovery: Discovery? = null
        @Volatile var bridge:Bridge? = null
        @Volatile var restoring=false
        @Synchronized fun finishRoom() {
            phone?.shutdown()
            restoring=false
            discovery?.stop()
            room?.journal?.finish()
            room?.let { runCatching { bridge?.alerts?.clear() }; it.finish() }
            room=null
        }
    }
    private val handler=Handler(Looper.getMainLooper())
    private val connectivity by lazy { getSystemService(ConnectivityManager::class.java)!! }
    private val callback=object:ConnectivityManager.NetworkCallback(){
        override fun onAvailable(network:Network) { room?.networkChanged() }
        override fun onLinkPropertiesChanged(network:Network,properties:LinkProperties) { room?.networkChanged() }
        override fun onLost(network:Network) { room?.networkChanged() }
    }
    private val channel="room"
    private var last=""
    private var confirmUntil=0L
    private val tick=object:Runnable {
        override fun run(){
            phone?.checkPeer()
            val active=room
            if(active==null && !restoring){stopSelf();return}
            if(active?.phase=="closed" || active?.phase=="securityError" || active?.phase=="rejected"){stopSelf();return}
            val text=active?.let {
                if(it.hosting)"Вы ведёте комнату · В сети: "+it.onlineCount()
                else it.status
            } ?: "Восстанавливаем сеанс…"
            val confirming=android.os.SystemClock.elapsedRealtime()<confirmUntil
            val title=active?.title ?: "Pysh Chat"
            val key=title+text+confirming
            if(last!=key) {
                last=key
                val builder=if(Build.VERSION.SDK_INT>=26) Notification.Builder(this@SessionService,channel)
                    else Notification.Builder(this@SessionService)
                val show=PendingIntent.getActivity(this@SessionService,2,packageManager.getLaunchIntentForPackage(packageName)!!,PendingIntent.FLAG_IMMUTABLE)
                builder.setSmallIcon(R.drawable.ic_pyshchat_notification).setContentTitle(title)
                    .setContentText(if(confirming)"Завершить сеанс для всех?" else text)
                    .setContentIntent(show).setOngoing(true).setOnlyAlertOnce(true)
                if(active?.reconnecting()==true)builder.addAction(android.R.drawable.ic_popup_sync,"Повторить",action("retry"))
                builder.addAction(android.R.drawable.ic_delete,when {
                    confirming -> "Подтвердить завершение"
                    active?.hosting==true -> "Завершить сеанс"
                    else -> "Выйти"
                },action(if(confirming)"confirm" else "stop"))
                phone?.foreground(builder.build())
            }
            handler.postDelayed(this,4000)
        }
    }
    private fun action(name:String)=PendingIntent.getService(this,1,
        Intent(this,SessionService::class.java).setAction(name),PendingIntent.FLAG_IMMUTABLE)
    override fun onBind(intent: Intent?) = null
    override fun onCreate() {
        super.onCreate()
        phone=Phone(this)
        if(Build.VERSION.SDK_INT>=26)getSystemService(NotificationManager::class.java)!!.createNotificationChannel(
            NotificationChannel(channel,"Локальная связь",NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        runCatching { connectivity.registerNetworkCallback(NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(),callback) }
    }
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val cmd=intent?.action
        if(cmd=="hangup"){
            phone?.hangup(intent.getStringExtra("token"))
            return if(room==null){stopSelf();START_NOT_STICKY} else START_STICKY
        }
        if(cmd=="reply" || cmd=="accept" || cmd=="deny") {
            runCatching { bridge?.alerts?.act(requireNotNull(intent)) }
            return if(room==null){stopSelf();START_NOT_STICKY} else START_STICKY
        }
        if(cmd=="stop" || cmd=="confirm"){
            val now=android.os.SystemClock.elapsedRealtime()
            if(room?.hosting==true && (cmd!="confirm" || now>=confirmUntil)){
                confirmUntil=now+10000
            }else {
                val wasRestoring=restoring
                finishRoom()
                if(wasRestoring) History(this).use { it.clearSession() }
                stopSelf()
                return START_NOT_STICKY
            }
        }
        if(cmd=="retry")room?.wake()
        // Only Android's sticky restart can resume without an explicit user action.
        if(room==null && intent==null){
            restoring=true
            (application as MainApplication).reactHost.start()
            bridge?.requestResume()
            handler.postDelayed({
                if(restoring && room==null){ restoring=false;stopSelf() }
            },20000)
        }
        handler.removeCallbacks(tick)
        tick.run()
        return START_STICKY
    }
    override fun onDestroy() {
        phone?.shutdown()
        phone=null
        handler.removeCallbacksAndMessages(null)
        runCatching { connectivity.unregisterNetworkCallback(callback) }
        super.onDestroy()
    }
}
