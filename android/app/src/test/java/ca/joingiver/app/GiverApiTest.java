package ca.joingiver.app;
import org.json.JSONObject;
import org.junit.Test;
import java.util.ArrayList;
import static org.junit.Assert.*;

public class GiverApiTest {
    static final String ID="00000000-0000-4000-8000-000000000007";
    static final String ACTOR="00000000-0000-4000-8000-000000000005";
    static class Synthetic implements GiverApi.Transport {
        final ArrayList<String> requests=new ArrayList<>();
        JSONObject lastBody; String lastCsrf; boolean expired, cleared; 
        public JSONObject request(String method,String path,JSONObject payload,String token)throws Exception {
            requests.add(method+" "+path); lastBody=payload;lastCsrf=token;
            if(expired)throw new GiverApi.Failure(401,"Expired");
            if(path.equals("/api/me"))return new JSONObject("{\"user\":{\"id\":\""+ACTOR+"\",\"handle\":\"testactor\",\"agePolicy\":{\"access\":\"normal\"}},\"csrf\":\"synthetic-token\"}");
            return new JSONObject("{\"ok\":true}");
        }
        public void clear(){cleared=true;}
    }
    @Test public void loginAndMutationsUseSharedOriginApiContract() throws Exception {
        Synthetic fake=new Synthetic();GiverApi client=new GiverApi(fake);
        JSONObject user=client.login("@testactor","synthetic password");
        assertTrue(Contract.normalAccess(user));
        assertEquals("POST /api/auth/login",fake.requests.get(0));
        assertEquals("GET /api/me",fake.requests.get(1));
        String unicode="👍🏽 🇨🇦 👨‍👩‍👧‍👦";
        client.publish(unicode,null,ID);
        assertEquals("POST /api/posts",fake.requests.get(2));assertEquals(unicode,fake.lastBody.getString("body"));
        assertEquals(ID,fake.lastBody.getString("quoteOfId"));assertEquals("synthetic-token",fake.lastCsrf);
        client.react(ID,"reaction",null);assertTrue(fake.lastBody.isNull("reaction"));
        client.report("profile","testactor","harassment","synthetic");
        assertEquals("profile",fake.lastBody.getString("targetType"));
        client.deletePost(ID);assertEquals("DELETE /api/posts/"+ID,fake.requests.get(fake.requests.size()-1));
    }
    @Test public void unauthorizedClearsSessionAndUnsafeReferencesNeverLeaveClient() throws Exception {
        Synthetic fake=new Synthetic();GiverApi client=new GiverApi(fake);client.login("tester","synthetic");
        int count=fake.requests.size();
        try{client.profile("../admin");fail();}catch(IllegalArgumentException expected){}
        try{client.thread("https://other.example");fail();}catch(IllegalArgumentException expected){}
        assertEquals(count,fake.requests.size());
        fake.cleared=false;fake.expired=true;
        try{client.get("/api/feed");fail();}catch(GiverApi.Failure expected){assertEquals(401,expected.status);}
        assertTrue(fake.cleared);
    }
    @Test public void reactionActorAndQuoteFailClosed() throws Exception {
        JSONObject actor=GiverApi.json("id",ACTOR,"handle","testactor");
        JSONObject entry=GiverApi.json("postId",ID,"kind","reaction","handle","testactor","actorProfile",actor);
        assertSame(actor,Contract.alertActor(entry));
        assertTrue(Contract.openedActorMatches(GiverApi.json("id",ACTOR,"handle","testactor","canView",true),actor));
        assertFalse(Contract.openedActorMatches(GiverApi.json("id",ID,"handle","testactor","canView",true),actor));
        assertFalse(Contract.openedActorMatches(GiverApi.json("id",ACTOR,"handle","testactor","canView",false),actor));
        entry.put("actorProfile",JSONObject.NULL);assertNull(Contract.alertActor(entry));
        JSONObject quote=GiverApi.json("id",ID,"removed",false,"hidden",false,"unavailable",false);
        assertTrue(Contract.visibleQuote(quote));quote.put("hidden",true);assertFalse(Contract.visibleQuote(quote));
        assertFalse(Contract.visibleQuote(GiverApi.json("id",ID)));
        assertFalse(Contract.normalAccess(GiverApi.json("agePolicy",GiverApi.json("access","declare"))));
        assertFalse(Contract.normalAccess(new JSONObject()));
    }
}
