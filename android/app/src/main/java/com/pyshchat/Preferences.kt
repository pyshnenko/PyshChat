package com.pyshchat

import android.app.Activity
import android.content.Context
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import com.facebook.react.bridge.Promise
import org.json.JSONObject

fun Context.chatOptions()=JSONObject(getSharedPreferences("preferences",0).getString("options","{}")!!)

fun authenticate(screen:Activity,promise:Promise) {
    if(Build.VERSION.SDK_INT<28){promise.reject("AUTH","Нужен Android 9 или новее");return}
    try {
        val builder=BiometricPrompt.Builder(screen).setTitle("Открыть Pysh Chat")
        if(Build.VERSION.SDK_INT>=30)builder.setAllowedAuthenticators(
            android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK or
            android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL)
        else if(Build.VERSION.SDK_INT>=29)builder.setDeviceCredentialAllowed(true)
        else builder.setNegativeButton("Отмена",screen.mainExecutor){_,_->promise.reject("AUTH","Отменено")}
        builder.build().authenticate(CancellationSignal(),screen.mainExecutor,object:BiometricPrompt.AuthenticationCallback(){
            override fun onAuthenticationSucceeded(result:BiometricPrompt.AuthenticationResult){promise.resolve("{}")}
            override fun onAuthenticationError(code:Int,message:CharSequence){promise.reject("AUTH",message.toString())}
        })
    } catch(e:Exception){promise.reject("AUTH",e)}
}
