package com.pyshchat

import android.annotation.SuppressLint
import android.content.Context
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper

class Hotspot(private val context: Context) {
    @Volatile var info = ""
    private var reservation: WifiManager.LocalOnlyHotspotReservation? = null
    private var requested = false

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    @Synchronized fun start() {
        require(Build.VERSION.SDK_INT >= 26)
        if (requested) return
        requested = true
        info = "Запуск локальной сети…"
        try {
            context.getSystemService(WifiManager::class.java)!!.startLocalOnlyHotspot(
                object : WifiManager.LocalOnlyHotspotCallback() {
                    override fun onStarted(value: WifiManager.LocalOnlyHotspotReservation) {
                        synchronized(this@Hotspot) {
                            if (!requested) { value.close(); return }
                            reservation = value
                            val ssid: String?
                            val password: String?
                            if (Build.VERSION.SDK_INT >= 30) {
                                ssid = value.softApConfiguration.ssid
                                password = value.softApConfiguration.passphrase
                            } else {
                                ssid = value.wifiConfiguration?.SSID
                                password = value.wifiConfiguration?.preSharedKey
                            }
                            info = "Wi-Fi: $ssid · Пароль: $password"
                        }
                    }
                    override fun onFailed(reason: Int) = failed()
                    override fun onStopped() = failed()
                }, Handler(Looper.getMainLooper()))
        } catch (_: Exception) { failed() }
    }
    @Synchronized private fun failed() {
        if (requested) info = "Автозапуск недоступен. Откройте настройки точки доступа."
        requested = false
        reservation = null
    }
    @Synchronized fun stop() {
        requested = false
        if (Build.VERSION.SDK_INT >= 26) reservation?.close()
        reservation = null
        info = ""
    }
}
