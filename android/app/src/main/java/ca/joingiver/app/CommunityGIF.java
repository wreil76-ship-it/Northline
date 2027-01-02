package ca.joingiver.app;

import java.io.*;
import android.graphics.drawable.Drawable;

/** The raw upload is bounded, never previewed as a still, and sent unchanged
 * to the first-party GIF validator. Playback accepts only normalized WebP. */
final class CommunityGIF {
    static final int MAX_ORIGINAL=CommunityGIFData.MAX_ORIGINAL,MAX_NORMALIZED=CommunityGIFData.MAX_NORMALIZED;
    static boolean originalHeader(byte[] data){return CommunityGIFData.originalHeader(data);}
    static byte[] peek(PushbackInputStream in)throws IOException{return CommunityGIFData.peek(in);}
    static byte[] readOriginal(InputStream in)throws IOException{return CommunityGIFData.readOriginal(in);}
    static Drawable decode(byte[] bytes)throws IOException{
        if(!CommunityGIFData.supportsNative(android.os.Build.VERSION.SDK_INT))return null;
        int[] bounds=CommunityGIFData.normalizedBounds(bytes);if(bounds==null)return null;
        return Platform28.decode(bytes,bounds);
    }
    @android.annotation.TargetApi(28)
    private static final class Platform28 {
        static Drawable decode(byte[] bytes,int[] bounds)throws IOException{
            android.graphics.ImageDecoder.Source source=android.graphics.ImageDecoder.createSource(java.nio.ByteBuffer.wrap(bytes));
            Drawable result=android.graphics.ImageDecoder.decodeDrawable(source,(decoder,info,src)->{
                if(!info.isAnimated()||!"image/webp".equals(info.getMimeType())||info.getSize().getWidth()!=bounds[0]||info.getSize().getHeight()!=bounds[1])throw new IllegalArgumentException("GIF dimensions unavailable.");
                decoder.setOnPartialImageListener(error->false);
            });
            if(!(result instanceof android.graphics.drawable.AnimatedImageDrawable))return null;
            ((android.graphics.drawable.AnimatedImageDrawable)result).setRepeatCount(android.graphics.drawable.AnimatedImageDrawable.REPEAT_INFINITE);
            return result;
        }
    }
}
