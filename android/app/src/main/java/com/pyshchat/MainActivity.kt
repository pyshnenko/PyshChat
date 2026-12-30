package com.pyshchat

import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  companion object {
    val destination = java.util.concurrent.atomic.AtomicReference<Pair<String,String>?>()
  }

  private fun capture(intent: android.content.Intent?) {
    if(intent?.action=="com.pyshchat.ANSWER"){
      SessionService.phone?.answer(intent.getStringExtra("token"))
      intent.removeExtra("token")
      return
    }
    if (intent?.action != "com.pyshchat.OPEN_CHAT") return
    val session = intent.getStringExtra("session") ?: return
    val peer = intent.getStringExtra("peerId") ?: return
    destination.set(session to peer)
    intent.removeExtra("session")
  }

  override fun onCreate(savedInstanceState: android.os.Bundle?) {
    if(chatOptions().optBoolean("lock"))window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
    capture(intent)
    super.onCreate(savedInstanceState)
  }

  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    if(android.os.Build.VERSION.SDK_INT>=26 && SessionService.phone?.videoActive==true && !chatOptions().optBoolean("lock"))
      runCatching { enterPictureInPictureMode(android.app.PictureInPictureParams.Builder().build()) }
  }

  override fun onPictureInPictureModeChanged(active:Boolean,config:android.content.res.Configuration) {
    super.onPictureInPictureModeChanged(active,config)
    SessionService.bridge?.phoneEvent(org.json.JSONObject().put("pip",active))
  }

  override fun onNewIntent(intent: android.content.Intent) {
    capture(intent)
    super.onNewIntent(intent)
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "PyshChat"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
