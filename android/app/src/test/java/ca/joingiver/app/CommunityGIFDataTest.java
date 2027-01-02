package ca.joingiver.app;
import java.io.*;
import java.util.*;
import org.junit.Test;
import static org.junit.Assert.*;

public class CommunityGIFDataTest {
    // Locally generated 16×16 synthetic two-frame red/blue fixtures.
    static byte[] original(){return Base64.getDecoder().decode("R0lGODlhEAAQAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAKAAAACwAAAAAEAAQAAAIHQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFgQEBACH5BAEoAAEALAAAAAAQABAAgQAA/wAAAAAAAAAAAAgdAAEIHEiwoMGDCBMqXMiwocOHECNKnEixosWBAQEAOw==");}
    static byte[] normalized(){return Base64.getDecoder().decode("UklGRsQAAABXRUJQVlA4WAoAAAACAAAADwAADwAAQU5JTQYAAAAAAAAAAABBTk1GSgAAAAAAAAAAAA8AAA8AAJABAAJWUDggMgAAADABAJ0BKhAAEAABQCYloAADcAD+8ut///mwP/bz/wR6Af//0uD//pcH//S4P/SkAAAAQU5NRkYAAAAAAAAAAAAPAAAPAACQAQAAVlA4IC4AAAA0AQCdASoQABAAAAAmJaAAA3AA/vtV4///S4P/+lwf/9Lg/9Lg//rV5Vesq6AA");}
    @Test public void exactOriginalPreservedBeforeAnyBitmapDecode() throws Exception {
        byte[] gif=original();PushbackInputStream in=new PushbackInputStream(new ByteArrayInputStream(gif),6);
        assertTrue(CommunityGIFData.originalHeader(CommunityGIFData.peek(in)));
        assertArrayEquals(gif,CommunityGIFData.readOriginal(in));
        assertTrue(CommunityGIFData.originalHeader("GIF87a".getBytes("US-ASCII")));
        assertFalse(CommunityGIFData.originalHeader("GIF00a".getBytes("US-ASCII")));
        assertFalse(CommunityGIFData.originalHeader(new byte[]{(byte)255,(byte)216}));
        byte[] oversized=new byte[CommunityGIFData.MAX_ORIGINAL+1];System.arraycopy(gif,0,oversized,0,gif.length);
        try{CommunityGIFData.readOriginal(new ByteArrayInputStream(oversized));fail();}catch(IOException expected){}
        byte[] boundary=Arrays.copyOf(oversized,CommunityGIFData.MAX_ORIGINAL);
        assertEquals(CommunityGIFData.MAX_ORIGINAL,CommunityGIFData.readOriginal(new ByteArrayInputStream(boundary)).length);
    }
    private static int chunk(byte[] data,String tag){
        for(int i=0;i+4<=data.length;i++)if(new String(data,i,4,java.nio.charset.StandardCharsets.US_ASCII).equals(tag))return i;
        throw new AssertionError(tag);
    }
    @Test public void actualNormalizedAnimationHasBoundedFramesAndCanvas(){
        byte[] valid=normalized();assertArrayEquals(new int[]{16,16},CommunityGIFData.normalizedBounds(valid));
        assertNull(CommunityGIFData.normalizedBounds(original()));
        assertNull(CommunityGIFData.normalizedBounds(Arrays.copyOf(valid,valid.length-1)));
        assertNull(CommunityGIFData.normalizedBounds(Arrays.copyOf(valid,CommunityGIFData.MAX_NORMALIZED+1)));
        byte[] large=valid.clone();large[chunk(large,"VP8X")+13]=2;assertNull(CommunityGIFData.normalizedBounds(large));
        byte[] tooSlow=valid.clone();tooSlow[chunk(tooSlow,"ANMF")+20]=(byte)0xff;tooSlow[chunk(tooSlow,"ANMF")+21]=(byte)0xff;assertNull(CommunityGIFData.normalizedBounds(tooSlow));
        byte[] spoof=valid.clone();spoof[chunk(spoof,"VP8 ")]=(byte)'E';assertNull(CommunityGIFData.normalizedBounds(spoof));
        byte[] staticFlag=valid.clone();staticFlag[chunk(staticFlag,"VP8X")+8]=0;assertNull(CommunityGIFData.normalizedBounds(staticFlag));
    }
    @Test public void sdkAndMotionGateDoNotAutoplayPrivateOrRepeatedRequests(){
        assertFalse(CommunityGIFData.supportsNative(26));assertFalse(CommunityGIFData.supportsNative(27));assertTrue(CommunityGIFData.supportsNative(28));assertTrue(CommunityGIFData.supportsNative(36));
        assertFalse(CommunityGIFData.mayAutoplay(27,false,false,true));
        assertFalse(CommunityGIFData.mayAutoplay(28,true,false,true));
        assertFalse(CommunityGIFData.mayAutoplay(28,false,true,true));
        assertFalse(CommunityGIFData.mayAutoplay(28,false,false,false));
        assertTrue(CommunityGIFData.mayAutoplay(28,false,false,true));
    }
}
