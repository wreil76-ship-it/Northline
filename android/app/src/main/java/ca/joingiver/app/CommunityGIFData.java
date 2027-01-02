package ca.joingiver.app;

import java.io.*;
import java.util.Arrays;

/** Pure bounded byte classification and normalized animated-WebP admission;
 * no Android decoder, network, source metadata or file names. */
final class CommunityGIFData {
    private CommunityGIFData() {}
    static final int MAX_ORIGINAL=4*1024*1024,MAX_NORMALIZED=256*1024;
    static boolean originalHeader(byte[] b){
        return b!=null&&b.length>=6&&b[0]=='G'&&b[1]=='I'&&b[2]=='F'&&b[3]=='8'&&(b[4]=='7'||b[4]=='9')&&b[5]=='a';
    }
    static byte[] peek(PushbackInputStream in)throws IOException{
        byte[] h=new byte[6];int pos=0;
        while(pos<h.length){int n=in.read(h,pos,h.length-pos);if(n<0)break;if(n==0)throw new IOException("Attachment stream stalled.");pos+=n;}
        in.unread(h,0,pos);return Arrays.copyOf(h,pos);
    }
    static byte[] readOriginal(InputStream in)throws IOException{
        ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] b=new byte[8192];int n,total=0;
        while((n=in.read(b,0,Math.min(b.length,MAX_ORIGINAL+1-total)))!=-1){
            if(n==0)throw new IOException("Attachment stream stalled.");
            if((total+=n)>MAX_ORIGINAL)throw new IOException("GIF too large.");out.write(b,0,n);
        }
        byte[] data=out.toByteArray();if(!originalHeader(data))throw new IOException("Original GIF unavailable.");return data;
    }
    private static boolean tag(byte[] data,int offset,String s){
        if(offset<0||offset+4>data.length)return false;
        for(int i=0;i<4;i++)if(data[offset+i]!=(byte)s.charAt(i))return false;return true;
    }
    private static long little32(byte[] b,int o){return (b[o]&255L)|((b[o+1]&255L)<<8)|((b[o+2]&255L)<<16)|((b[o+3]&255L)<<24);}
    private static int little24(byte[] b,int o){return (b[o]&255)|((b[o+1]&255)<<8)|((b[o+2]&255)<<16);}
    static int[] normalizedBounds(byte[] data){
        if(data==null||data.length<12||data.length>MAX_NORMALIZED||!tag(data,0,"RIFF")||!tag(data,8,"WEBP")||little32(data,4)+8!=data.length)return null;
        int width=0,height=0,frames=0,duration=0;boolean animated=false;
        for(int offset=12;offset<data.length;){
            if(offset+8>data.length)return null;
            long size=little32(data,offset+4),end=offset+8L+size+(size&1L);int d=offset+8;
            if(end>data.length)return null;
            if(tag(data,offset,"VP8X")){
                if(offset!=12||size!=10||(data[d]&2)==0||(data[d]&~0x12)!=0||data[d+1]!=0||data[d+2]!=0||data[d+3]!=0)return null;
                width=little24(data,d+4)+1;height=little24(data,d+7)+1;
                if(width>320||height>320)return null;
            }else if(tag(data,offset,"ANIM")){
                if(width==0||animated||size!=6)return null;animated=true;
            }else if(tag(data,offset,"ANMF")){
                if(!animated||size<=16||++frames>64)return null;
                int x=little24(data,d)*2,y=little24(data,d+3)*2,w=little24(data,d+6)+1,h=little24(data,d+9)+1,ms=little24(data,d+12);
                if(x+w>width||y+h>height||ms<40||ms>1000||(duration+=ms)>8000||(data[d+15]&~3)!=0||!framePayload(data,d+16,d+(int)size))return null;
            }else return null;
            offset=(int)end;
        }
        return frames>=2&&width>0&&height>0?new int[]{width,height}:null;
    }

    // Bound nested frame chunks before Android's image decoder sees them.
    private static boolean framePayload(byte[] b,int first,int limit){
        boolean alpha=false,image=false;
        for(int off=first;off<limit;){
            if(off+8>limit)return false;
            long n=little32(b,off+4),end=off+8L+n+(n&1L);
            if(n==0||end>limit)return false;
            if(tag(b,off,"ALPH")){if(alpha||image)return false;alpha=true;}
            else if(tag(b,off,"VP8 ")){if(image||n<10)return false;image=true;}
            else if(tag(b,off,"VP8L")){if(image||alpha||n<5)return false;image=true;}
            else return false;
            off=(int)end;
        }
        return image;
    }
    static boolean supportsNative(int sdk){return sdk>=28;}
    static boolean mayAutoplay(int sdk,boolean pending,boolean attempted,boolean animationsEnabled){return supportsNative(sdk)&&!pending&&!attempted&&animationsEnabled;}
}
