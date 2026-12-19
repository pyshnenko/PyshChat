package com.pyshchat

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.media.ThumbnailUtils
import android.net.Uri
import android.os.Build
import android.util.Base64
import java.io.ByteArrayOutputStream

// Keep only a small square JPEG, never the original URI or its EXIF metadata.
fun thumbnail(ctx:Context, uri:Uri):String {
    val resolver=ctx.contentResolver
    val source=if(Build.VERSION.SDK_INT>=28) {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver,uri)) { decoder,info,_ ->
            decoder.allocator=ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setTargetSampleSize(maxOf(1,maxOf(info.size.width,info.size.height)/512))
        }
    } else {
        val options=BitmapFactory.Options().apply { inJustDecodeBounds=true }
        resolver.openInputStream(uri).use { BitmapFactory.decodeStream(it,null,options) }
        options.inJustDecodeBounds=false
        while(maxOf(options.outWidth,options.outHeight)/options.inSampleSize.coerceAtLeast(1)>768)
            options.inSampleSize=options.inSampleSize.coerceAtLeast(1)*2
        requireNotNull(resolver.openInputStream(uri).use { BitmapFactory.decodeStream(it,null,options) })
    }
    val square=ThumbnailUtils.extractThumbnail(source,96,96)
    val bytes=ByteArrayOutputStream()
    for(quality in listOf(82,65,45)) {
        bytes.reset()
        check(square.compress(Bitmap.CompressFormat.JPEG,quality,bytes))
        if(bytes.size()<=9000) break
    }
    require(bytes.size()<=9000)
    return Base64.encodeToString(bytes.toByteArray(),Base64.NO_WRAP)
}
