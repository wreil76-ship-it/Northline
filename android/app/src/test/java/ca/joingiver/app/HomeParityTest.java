package ca.joingiver.app;
import org.junit.Test;
import static org.junit.Assert.*;
public class HomeParityTest {
    @Test public void compactTimeBoundaries(){
        long now=1_800_000_000_000L;
        assertEquals("now",HomeParity.timestamp(now+1000,now));
        assertEquals("now",HomeParity.timestamp(now-59000,now));
        assertEquals("1m",HomeParity.timestamp(now-60000,now));
        assertEquals("22m",HomeParity.timestamp(now-1320000,now));
        assertEquals("1h",HomeParity.timestamp(now-3600000,now));
        assertEquals("1d",HomeParity.timestamp(now-86400000,now));
        assertEquals("1w",HomeParity.timestamp(now-604800000,now));
        assertEquals("1y",HomeParity.timestamp(now-31536000000L,now));
    }
    @Test public void freshAndLinkGuard(){
        long now=java.time.Instant.parse("2026-12-30T00:00:00Z").toEpochMilli();
        assertTrue(HomeParity.fresh("2026-12-23T00:00:00Z",now));
        assertFalse(HomeParity.fresh("2026-12-22T23:59:59Z",now));
        assertFalse(HomeParity.fresh("2026-12-31T00:00:00Z",now));
        assertFalse(HomeParity.fresh("bad",now));
        assertTrue(HomeParity.plainBody("A Canadian conversation."));
        for(String value:new String[]{"","   ","https://joingiver.ca/p/x","www.example.test","example.test","@someone","[link removed]"})assertFalse(value,HomeParity.plainBody(value));
    }
    @Test public void onlyExactActionFieldsPermitRowReuse(){
        java.util.Map<String,Object> base=new java.util.HashMap<>();
        base.put("id","synthetic");base.put("body","Synthetic content");base.put("hidden",false);
        base.put("author",java.util.Map.of("id","member","handle","synthetic"));
        base.put("mediaId","clip");base.put("reaction","like");base.put("likeCount",4);
        java.util.Map<String,Object> fresh=new java.util.HashMap<>(base);
        fresh.put("reaction","angry");fresh.put("likeCount",5);fresh.put("reactionCounts",java.util.Map.of("angry",1));
        assertTrue(HomeParity.samePostContent(base,fresh));
        for(String key:new String[]{"id","body","hidden","removed","author","mediaId","mediaReviewStatus","quote","editedAt","newUnknownPolicyField"}){
            java.util.Map<String,Object> changed=new java.util.HashMap<>(fresh);changed.put(key,"changed");
            assertFalse(key,HomeParity.samePostContent(base,changed));
        }
        assertFalse(HomeParity.samePostContent(base,null));
        assertEquals(4,base.get("likeCount"));
    }

}
