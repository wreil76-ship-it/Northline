package ca.joingiver.app;

import android.media.MediaDataSource;
import java.io.IOException;

/** One bounded in-memory authenticated range. Never shares cookies with the player
 * or a browser and never exposes a URL, file, download, or external media. */
final class VideoRangeSource extends MediaDataSource {
    static final int CHUNK=256*1024;
    private final GiverApi api;
    private final String id;
    private final long length;
    private volatile boolean closed;
    private volatile byte[] cached;
    private long cachedStart=-1;
    VideoRangeSource(GiverApi api,String id,long size)throws IOException{
        if(!Contract.validId(id)||size<1||size>8*1024*1024L)throw new IOException("Invalid video reference.");
        this.api=api;this.id=id;length=size;
    }
    @Override public long getSize(){return closed?-1:length;}
    @Override public synchronized int readAt(long position,byte[] buffer,int offset,int size)throws IOException{
        if(closed||position>=length)return -1;
        if(position<0||buffer==null||offset<0||size<0||offset>buffer.length||size>buffer.length-offset)throw new IOException("Invalid video read.");
        if(size==0)return 0;
        byte[] block=cached;
        if(block==null||position<cachedStart||position>=cachedStart+block.length){
            long start=(position/CHUNK)*CHUNK;int count=(int)Math.min(CHUNK,length-start);
            try{block=api.videoRange(id,start,count,length);}catch(Exception e){throw new IOException("Video range unavailable.",e);}
            if(closed)return -1;cachedStart=start;cached=block;
        }
        int index=(int)(position-cachedStart),read=Math.min(size,block.length-index);
        if(closed)return -1;System.arraycopy(block,index,buffer,offset,read);return read;
    }
    @Override public void close(){closed=true;cached=null;}
}
