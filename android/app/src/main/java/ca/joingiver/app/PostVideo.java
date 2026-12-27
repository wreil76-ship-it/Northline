package ca.joingiver.app;

import android.graphics.Bitmap;
import android.media.MediaDataSource;
import android.media.MediaMetadataRetriever;
import android.os.Build;
import java.io.*;

final class PostVideo {
    static final int MAX_BYTES=20*1024*1024;
    static final long MAX_DURATION=60_000;
    static final int MAX_PIXELS=1920*1080;
    static final class Prepared {
        final byte[] bytes;final long duration;final int width,height;final Bitmap thumbnail;
        String uploadedId;
        Prepared(byte[] bytes,long duration,int width,int height,Bitmap thumbnail){this.bytes=bytes;this.duration=duration;this.width=width;this.height=height;this.thumbnail=thumbnail;}
    }
    private static final class MemorySource extends MediaDataSource{
        private byte[] data;
        MemorySource(byte[] bytes){data=bytes;}
        @Override public long getSize(){return data==null?-1:data.length;}
        @Override public int readAt(long position,byte[] out,int offset,int size){
            if(data==null||position<0||position>=data.length)return -1;
            int count=Math.min(size,data.length-(int)position);
            System.arraycopy(data,(int)position,out,offset,count);return count;
        }
        @Override public void close(){data=null;}
    }
    static boolean validLimits(long bytes,long millis,int width,int height){
        return bytes>0&&bytes<=MAX_BYTES&&millis>0&&millis<=MAX_DURATION&&width>=2&&height>=2&&width<=1920&&height<=1920&&(long)width*height<=MAX_PIXELS;
    }
    static Prepared prepare(InputStream input)throws IOException{
        if(input==null)throw new IOException("Video unavailable.");
        ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buffer=new byte[16*1024];int n,total=0;
        while((n=input.read(buffer))!=-1){if((total+=n)>MAX_BYTES)throw new IOException("Videos must be 20 MB or smaller.");out.write(buffer,0,n);}
        byte[] bytes=out.toByteArray();
        if(bytes.length==0)throw new IOException("Choose a video.");
        MediaMetadataRetriever retriever=new MediaMetadataRetriever();MemorySource source=new MemorySource(bytes);
        try{
            retriever.setDataSource(source);
            long duration=Long.parseLong(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
            int width=Integer.parseInt(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
            int height=Integer.parseInt(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
            if(!validLimits(bytes.length,duration,width,height))throw new IOException("Choose a video up to 60 seconds, 20 MB and 1080p.");
            Bitmap thumb=null;
            try{
                if(Build.VERSION.SDK_INT>=27)thumb=retriever.getScaledFrameAtTime(0,MediaMetadataRetriever.OPTION_CLOSEST_SYNC,320,180);
                else{
                    Bitmap frame=retriever.getFrameAtTime(0,MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                    if(frame!=null){float ratio=Math.min(1f,320f/Math.max(frame.getWidth(),frame.getHeight()));thumb=Bitmap.createScaledBitmap(frame,Math.max(1,Math.round(frame.getWidth()*ratio)),Math.max(1,Math.round(frame.getHeight()*ratio)),true);if(frame!=thumb)frame.recycle();}
                }
            }catch(RuntimeException ignored){}
            return new Prepared(bytes,duration,width,height,thumb);
        }catch(RuntimeException|OutOfMemoryError e){throw new IOException("Choose a readable MP4, MOV or WebM video.",e);}
        finally{try{retriever.release();}catch(Exception ignored){}source.close();}
    }
    static String visibleVideoId(org.json.JSONObject post,String ownerId,String ownerHandle,boolean quoted){
        if(quoted?!Contract.visibleQuote(post):!Contract.visiblePost(post))return null;
        if(!"video".equals(post.optString("mediaKind"))||!Contract.validId(post.optString("mediaId")))return null;
        if(post.optJSONArray("photoIds")!=null&&post.optJSONArray("photoIds").length()>0)return null;
        org.json.JSONObject author=quoted?null:post.optJSONObject("author");
        boolean own=quoted?Contract.validHandle(ownerHandle)&&ownerHandle.equals(post.optString("authorHandle")):
            author!=null&&Contract.validId(ownerId)&&ownerId.equals(author.optString("id"));
        String status=post.isNull("mediaReviewStatus")?"approved":post.optString("mediaReviewStatus");
        if(!"approved".equals(status)&&!(own&&("pending".equals(status)||"rejected".equals(status))))return null;
        return post.optString("mediaId");
    }
}
