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
        JSONObject lastBody; String lastCsrf,convertedUrl,repairUrl,repairTicket; byte[] uploaded,postUploaded,videoUploaded; boolean expired, cleared, rejectDeletion;
        public JSONObject request(String method,String path,JSONObject payload,String token)throws Exception {
            requests.add(method+" "+path); lastBody=payload;lastCsrf=token;
            if(expired)throw new GiverApi.Failure(401,"Expired");
            if(path.equals("/api/me")&&method.equals("GET"))return new JSONObject("{\"user\":{\"id\":\""+ACTOR+"\",\"handle\":\"testactor\",\"agePolicy\":{\"access\":\"normal\"}},\"csrf\":\"synthetic-token\"}");
            if(path.equals("/api/account")&&rejectDeletion)throw new GiverApi.Failure(403,"That password did not match.");
            if(path.equals("/api/jukebox/presence"))return GiverApi.json("activeCount",3);
            if(path.equals("/api/share/convert"))return GiverApi.json("url",convertedUrl==null?JSONObject.NULL:convertedUrl);
            if(path.endsWith("/repair-link"))return "preview".equals(payload.optString("action"))?GiverApi.json("url",repairUrl,"ticket",repairTicket):GiverApi.json("post",GiverApi.json("id",ID,"hidden",false,"removed",false,"author",GiverApi.json("id",ACTOR)));
            return new JSONObject("{\"ok\":true}");
        }
        @Override public JSONObject uploadAvatar(byte[] photo,String token)throws Exception { requests.add("POST /api/me/avatar");lastCsrf=token;if(expired)throw new GiverApi.Failure(401,"Expired");uploaded=photo;return GiverApi.json("avatarId",ID,"metadataStripped",true);}
        @Override public JSONObject uploadPostPhoto(byte[] photo,String token)throws Exception{requests.add("POST /api/media");lastCsrf=token;postUploaded=photo;return GiverApi.json("id",ID,"metadataStripped",true);}
        @Override public JSONObject uploadPostVideo(byte[] bytes,String token)throws Exception{requests.add("POST /api/videos");lastCsrf=token;videoUploaded=bytes;return GiverApi.json("id",ID,"mediaKind","video");}
        @Override public long videoSize(String path){requests.add("HEAD "+path);return videoUploaded.length;}
        @Override public byte[] videoRange(String path,long start,int count,long total){requests.add("RANGE "+path);return java.util.Arrays.copyOfRange(videoUploaded,(int)start,(int)start+count);}
        @Override public byte[] postPhoto(String path)throws Exception{requests.add("GET "+path);return postUploaded;}
        public void clear(){cleared=true;}
    }


    @Test public void accountDeletionRequiresExplicitCurrentPasswordAndCorrectOwnSession()throws Exception{
        Synthetic fake=new Synthetic();GiverApi client=new GiverApi(fake);client.login("testactor","synthetic");fake.cleared=false;int before=fake.requests.size();
        for(String missing:new String[]{"","A".repeat(129)})try{client.deleteAccount(ACTOR,missing,true);fail();}catch(GiverApi.Failure expected){assertEquals(400,expected.status);}
        try{client.deleteAccount(ACTOR,"synthetic",false);fail();}catch(GiverApi.Failure expected){assertEquals(400,expected.status);}
        assertEquals(before,fake.requests.size());
        try{client.deleteAccount(ID,"synthetic",true);fail();}catch(GiverApi.Failure expected){assertEquals(403,expected.status);}
        assertFalse(fake.requests.contains("DELETE /api/account"));assertFalse(fake.cleared);
        fake.rejectDeletion=true;
        try{client.deleteAccount(ACTOR,"wrong fixture password",true);fail();}catch(GiverApi.Failure expected){assertEquals(403,expected.status);}
        assertFalse(fake.cleared);
        fake.rejectDeletion=false;client.deleteAccount(ACTOR,"correct fixture password",true);
        assertEquals("DELETE /api/account",fake.requests.get(fake.requests.size()-1));assertEquals("synthetic-token",fake.lastCsrf);
        assertEquals(2,fake.lastBody.length());assertEquals("correct fixture password",fake.lastBody.getString("password"));assertTrue(fake.lastBody.getBoolean("confirmed"));assertFalse(fake.lastBody.has("confirm"));assertTrue(fake.cleared);
    }
    @Test public void appleMusicFrameAndPresenceStrictlyScoped()throws Exception{
        String direct="https://music.apple.com/ca/song/synthetic/123456789";String frame="https://embed.music.apple.com/ca/song/synthetic/123456789";
        assertEquals(frame,AppleMusicLink.frame(direct));assertEquals("https://embed.music.apple.com/ca/album/synthetic/123456789?i=987654321",AppleMusicLink.frame("https://music.apple.com/ca/album/synthetic/123456789?i=987654321"));
        assertNotNull(AppleMusicLink.frame("https://music.apple.com/ca/song/synthetic%20artist/123456789"));
        for(String bad:new String[]{direct+"?tracking=1",direct+"#fragment","https://music.apple.com/ca/album/synthetic/123456789","https://music.apple.com/ca/song/%2F/123456789","https://music.apple.com/ca/song/%2e%2e/123456789","https://music.apple.com/ca/song/%00/123456789","https://music.apple.com.evil.invalid/ca/song/synthetic/123456789","https://someone@music.apple.com/ca/song/synthetic/123456789","https://music.apple.com:443/ca/song/synthetic/123456789","https://open.spotify.com/track/0123456789012345678901"})assertNull(bad,AppleMusicLink.frame(bad));
        assertTrue(AppleMusicLink.navigation(frame,frame));assertFalse(AppleMusicLink.navigation(frame+"?x=1",frame));assertFalse(AppleMusicLink.resource("https://music.apple.com.evil.invalid/"));assertFalse(AppleMusicLink.resource("https://joingiver.ca/api/me"));assertTrue(AppleMusicLink.resource("https://is1-ssl.mzstatic.com/synthetic"));
        String html=AppleMusicLink.html(frame);assertTrue(html.contains("no-referrer"));assertTrue(html.contains("autoplay 'none'"));assertTrue(html.contains("encrypted-media"));assertFalse(html.contains("allow-popups"));assertFalse(html.contains("joingiver"));
        Synthetic fake=new Synthetic();GiverApi client=new GiverApi(fake);client.login("testactor","synthetic");String tab="00000000-0000-4000-8000-000000000011";
        assertEquals(3,client.jukeboxPresence(tab,1,"heartbeat"));assertEquals("POST /api/jukebox/presence",fake.requests.get(fake.requests.size()-1));assertEquals("synthetic-token",fake.lastCsrf);assertEquals(3,fake.lastBody.length());assertEquals(tab,fake.lastBody.optString("tabId"));assertEquals(1,fake.lastBody.optLong("sequence"));
        client.jukeboxPresence(tab,2,"leave");assertEquals("leave",fake.lastBody.optString("action"));int n=fake.requests.size();
        for(String bad:new String[]{"listening","join",""})try{client.jukeboxPresence(tab,3,bad);fail("Unexpected presence action");}catch(IllegalArgumentException expected){}
        try{client.jukeboxPresence("not-a-uuid",1,"heartbeat");fail("Unsafe tab");}catch(IllegalArgumentException expected){}
        try{client.jukeboxPresence(tab,0,"heartbeat");fail("Invalid sequence");}catch(IllegalArgumentException expected){}
        assertEquals(n,fake.requests.size());
    }
    @Test public void videoPreparationBoundsInputBeforeMetadataDecode()throws Exception {
        byte[] exact=new byte[512*1024];exact[0]=9;exact[exact.length-1]=11;
        assertArrayEquals(exact,PostVideo.readBounded(new java.io.ByteArrayInputStream(exact),exact.length));
        try{PostVideo.readBounded(new java.io.ByteArrayInputStream(new byte[exact.length+1]),exact.length);fail("Over-limit upload");}catch(java.io.IOException expected){assertEquals(PostVideo.SIZE_MESSAGE,expected.getMessage());}
        try{PostVideo.readBounded(new java.io.ByteArrayInputStream(new byte[0]),exact.length);fail("Empty upload");}catch(java.io.IOException expected){}
    }
    @Test public void selectedVideoUsesAuthenticatedCanonicalUploadAndBoundedRanges()throws Exception {
        Synthetic fake=new Synthetic();GiverApi client=new GiverApi(fake);client.login("testactor","synthetic");
        byte[] synthetic={1,2,3,4,5};assertEquals(ID,client.uploadPostVideo(synthetic).optString("id"));
        assertEquals("POST /api/videos",fake.requests.get(fake.requests.size()-1));assertEquals("synthetic-token",fake.lastCsrf);assertArrayEquals(synthetic,fake.videoUploaded);
        assertEquals(5,client.videoSize(ID));assertEquals("HEAD /api/media/"+ID,fake.requests.get(fake.requests.size()-1));
        assertArrayEquals(new byte[]{2,3},client.videoRange(ID,1,2,5));assertEquals("RANGE /api/media/"+ID,fake.requests.get(fake.requests.size()-1));
        client.publish("",null,null,false,java.util.Collections.emptyList(),ID);assertEquals(ID,fake.lastBody.getString("mediaId"));assertFalse(fake.lastBody.has("photoIds"));assertEquals("",fake.lastBody.optString("body"));
        client.publishCabin("books","",false,java.util.Collections.emptyList(),ID);assertEquals(ID,fake.lastBody.getString("mediaId"));assertFalse(fake.lastBody.has("photoIds"));
        int count=fake.requests.size();
        try{client.videoSize(ID+"?session=private");fail("Unsafe media ID");}catch(IllegalArgumentException expected){}
        try{client.videoRange(ID,0,256*1024+1,1024*1024);fail("Unbounded range");}catch(IllegalArgumentException expected){}
        try{client.videoRange(ID,5,1,5);fail("Out-of-bounds range");}catch(IllegalArgumentException expected){}
        try{client.publish("",null,null,false,java.util.Collections.singletonList(ACTOR),ID);fail("Mixed photo and video");}catch(GiverApi.Failure expected){}
        try{client.publishCabin("books","",false,java.util.Collections.singletonList(ACTOR),ID);fail("Mixed cabin media");}catch(GiverApi.Failure expected){}
        try{client.uploadPostVideo(new byte[0]);fail("Empty upload");}catch(GiverApi.Failure expected){}
        assertEquals(count,fake.requests.size());
        assertTrue(PostVideo.validLimits(40*1024*1024,180_000,1920,1080));assertTrue(PostVideo.validLimits(29*1024*1024,150_000,1920,1080));assertTrue(PostVideo.validLimits(10,1000,1080,1920));
        assertFalse(PostVideo.validLimits(40*1024*1024+1,1000,320,180));assertFalse(PostVideo.validLimits(100,180_001,320,180));assertFalse(PostVideo.validLimits(100,1000,1920,1920));
        JSONObject row=GiverApi.json("id",ACTOR,"author",GiverApi.json("id",ACTOR),"hidden",false,"removed",false,"mediaKind","video","mediaId",ID,"mediaReviewStatus","pending");
        assertNull(PostVideo.visibleVideoId(row,ID,"viewer",false));assertEquals(ID,PostVideo.visibleVideoId(row,ACTOR,"actor",false));
        assertNull(PostVideo.visibleVideoId(row.put("removed",true),ACTOR,"actor",false));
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
    @Test public void profileWritesAreSelfOnlyAndRequireCsrf() throws Exception {
        Synthetic fake=new Synthetic();GiverApi client=new GiverApi(fake);
        client.updateProfile("Test name","A new bio","Belleville, ON");
        assertEquals("GET /api/me",fake.requests.get(0));
        assertEquals("PATCH /api/me",fake.requests.get(1));
        assertEquals("synthetic-token",fake.lastCsrf);
        assertEquals("Test name",fake.lastBody.getString("displayName"));
        assertEquals("A new bio",fake.lastBody.getString("bio"));
        assertEquals("Belleville, ON",fake.lastBody.getString("location"));
        assertEquals(3,fake.lastBody.length());
        client.uploadAvatar(new byte[]{1,2,3});
        assertEquals("POST /api/me/avatar",fake.requests.get(2));
        assertEquals("synthetic-token",fake.lastCsrf);assertArrayEquals(new byte[]{1,2,3},fake.uploaded);
        int count=fake.requests.size();
        try{client.updateProfile("x","","");fail();}catch(GiverApi.Failure expected){assertEquals(400,expected.status);}
        try{client.updateProfile("Name","a".repeat(161),"");fail();}catch(GiverApi.Failure expected){assertEquals(400,expected.status);}
        try{client.updateProfile("Name","","https://other.example");fail();}catch(GiverApi.Failure expected){assertEquals(400,expected.status);}
        try{client.uploadAvatar(new byte[4*1024*1024+1]);fail();}catch(GiverApi.Failure expected){assertEquals(400,expected.status);}
        assertEquals(count,fake.requests.size());
        fake.expired=true;fake.cleared=false;
        try{client.uploadAvatar(new byte[]{1});fail();}catch(GiverApi.Failure expected){assertEquals(401,expected.status);}
        assertTrue(fake.cleared);
    }
    @Test public void draftConversionRequiresConsentAndPublicWritesNeverCarryOpaqueLinks() throws Exception {
        Synthetic fake=new Synthetic();GiverApi client=new GiverApi(fake);client.login("tester","synthetic");
        String raw="https://www.facebook.com/share/r/Synthetic123/?mibextid=private";
        SocialVideo candidate=ComposeShareLinks.inspect(raw).candidate.video;
        int count=fake.requests.size();
        try{client.convertShare(candidate,false);fail();}catch(GiverApi.Failure expected){assertEquals(400,expected.status);}
        try{client.publish(raw,null,null);fail();}catch(GiverApi.Failure expected){assertEquals(422,expected.status);}
        try{client.publish(raw,null,ID);fail();}catch(GiverApi.Failure expected){assertEquals(422,expected.status);}
        try{client.publish(raw,ID,null);fail();}catch(GiverApi.Failure expected){assertEquals(422,expected.status);}
        try{client.editPost(ID,raw,null,false);fail();}catch(GiverApi.Failure expected){assertEquals(422,expected.status);}
        assertEquals(count,fake.requests.size());
        fake.convertedUrl="https://www.facebook.com/reel/123456789012345/?rdid=secret";
        assertNull(client.convertShare(candidate,true));assertEquals("POST /api/share/convert",fake.requests.get(count));
        assertEquals("synthetic-token",fake.lastCsrf);assertEquals(2,fake.lastBody.length());assertTrue(fake.lastBody.getBoolean("consent"));
        assertEquals("https://www.facebook.com/share/r/Synthetic123/",fake.lastBody.getString("url"));
        fake.convertedUrl="https://www.facebook.com/reel/123456789012345/";
        assertEquals(fake.convertedUrl,client.convertShare(candidate,true));
        client.publish(fake.convertedUrl+"?rdid=secret",null,null);
        assertEquals(fake.convertedUrl,fake.lastBody.getString("body"));
    }
    @Test public void authorRepairUsesOnlyExplicitPreviewAndOpaqueSingleUseTicket() throws Exception {
        Synthetic fake=new Synthetic();GiverApi client=new GiverApi(fake);client.login("tester","synthetic");
        int count=fake.requests.size();
        try{client.previewLinkRepair(ID,false);fail();}catch(GiverApi.Failure expected){assertEquals(400,expected.status);}
        try{client.confirmLinkRepair(ID,"invalid");fail();}catch(GiverApi.Failure expected){assertEquals(400,expected.status);}
        assertEquals(count,fake.requests.size());
        fake.repairTicket="A".repeat(43);fake.repairUrl="https://www.facebook.com/reel/12345/?rdid=private";
        try{client.previewLinkRepair(ID,true);fail();}catch(java.io.IOException expected){}
        assertEquals("POST /api/posts/"+ID+"/repair-link",fake.requests.get(count));
        assertEquals("synthetic-token",fake.lastCsrf);assertEquals(2,fake.lastBody.length());assertEquals("preview",fake.lastBody.getString("action"));assertTrue(fake.lastBody.getBoolean("consent"));
        fake.repairUrl="https://www.facebook.com/reel/12345/";
        GiverApi.RepairPreview preview=client.previewLinkRepair(ID,true);
        assertEquals(fake.repairUrl,preview.url);assertEquals(fake.repairTicket,preview.ticket);
        JSONObject repaired=client.confirmLinkRepair(ID,preview.ticket);
        assertEquals(ID,repaired.getString("id"));assertEquals(2,fake.lastBody.length());assertEquals("confirm",fake.lastBody.getString("action"));assertEquals(fake.repairTicket,fake.lastBody.getString("ticket"));
        assertFalse(fake.lastBody.has("url"));assertFalse(fake.lastBody.has("body"));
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

    @Test public void discoveryRoutesAndCanonicalProviderLinksFailClosed()throws Exception{
        assertTrue(DiscoveryLinks.cabinId("canadian-politics"));
        assertFalse(DiscoveryLinks.cabinId("../account"));assertFalse(DiscoveryLinks.cabinId("books?junk=1"));
        assertEquals("https://www.youtube.com/watch?v=abcdefghijk",DiscoveryLinks.music("https://youtu.be/abcdefghijk?si=tracking").url);
        assertEquals("https://open.spotify.com/track/0123456789012345678901",DiscoveryLinks.music("https://open.spotify.com/track/0123456789012345678901?si=tracking").url);
        assertEquals("https://music.apple.com/ca/album/synthetic/12345678?i=123456789",DiscoveryLinks.music("https://music.apple.com/ca/album/synthetic/12345678?i=123456789&tracking=1").url);
        assertNull(DiscoveryLinks.music("https://music.apple.com/ca/album/synthetic/12345678"));
        assertNull(DiscoveryLinks.music("https://open.spotify.com.evil.invalid/track/0123456789012345678901"));
        assertNull(DiscoveryLinks.music("https://user@open.spotify.com/track/0123456789012345678901"));
        assertNull(DiscoveryLinks.music("https://open.spotify.com:444/track/0123456789012345678901"));
        assertNull(DiscoveryLinks.canonicalMusic("https://open.spotify.com/track/0123456789012345678901?si=tracking","Spotify"));
        assertNull(DiscoveryLinks.canonicalMusic("https://open.spotify.com/track/0123456789012345678901","Apple Music"));
        assertEquals("https://www.cbc.ca/news/synthetic-headline",DiscoveryLinks.news("https://www.cbc.ca/news/synthetic-headline","canada"));
        assertNull(DiscoveryLinks.news("https://www.cbc.ca/news/synthetic-headline?tracking=1","canada"));
        assertNull(DiscoveryLinks.news("https://www.cbc.ca/news/redirect/synthetic","canada"));
        assertNull(DiscoveryLinks.news("https://www.cbc.ca.evil.invalid/news/synthetic-headline","canada"));
        assertNull(DiscoveryLinks.news("https://www.cbc.ca/news/synthetic-headline","world"));
        Synthetic fake=new Synthetic();GiverApi api=new GiverApi(fake);api.login("@testactor","synthetic");
        int count=fake.requests.size();
        try{api.cabin("../privacy");fail("Expected unsafe Cabin rejection");}catch(IllegalArgumentException expected){}
        try{api.news("world&scope=bad");fail("Expected region rejection");}catch(IllegalArgumentException expected){}
        try{api.queueSong("Title","Artist","https://evil.invalid/track/1","");fail("Expected unsupported music rejection");}catch(GiverApi.Failure expected){}
        assertEquals(count,fake.requests.size());
    }

    @Test public void privacyPiiAndReactionContractsNeverBypassSafety()throws Exception{
        Synthetic fake=new Synthetic();GiverApi api=new GiverApi(fake);api.login("@testactor","synthetic");
        api.updatePrivacy("approved",true,false,"mentioned","following","off");
        assertEquals("PATCH /api/me",fake.requests.get(fake.requests.size()-1));assertEquals("synthetic-token",fake.lastCsrf);
        assertEquals(6,fake.lastBody.length());assertEquals("approved",fake.lastBody.getString("visibility"));assertTrue(fake.lastBody.getBoolean("hideFollowLists"));assertFalse(fake.lastBody.getBoolean("searchIndexable"));
        api.decideFollowRequest("testactor",true);assertEquals("approve",fake.lastBody.getString("action"));
        api.decideFollowRequest("testactor",false);assertEquals("deny",fake.lastBody.getString("action"));
        api.muteKeyword("synthetic phrase");assertEquals("POST /api/keywords",fake.requests.get(fake.requests.size()-1));
        api.unmuteKeyword(ID);assertEquals("DELETE /api/keywords?id="+ID,fake.requests.get(fake.requests.size()-1));
        api.publish("synthetic text",null,null);assertFalse(fake.lastBody.getBoolean("confirmPii"));
        api.publish("synthetic text",ID,null,true);assertTrue(fake.lastBody.getBoolean("confirmPii"));assertEquals(ID,fake.lastBody.getString("replyToId"));
        api.publishCabin("books","synthetic text",true);assertEquals("POST /api/cabins/books/posts",fake.requests.get(fake.requests.size()-1));assertTrue(fake.lastBody.getBoolean("confirmPii"));
        GiverApi.Failure structured=new GiverApi.Failure(409,"warning",new org.json.JSONArray().put("phone").put("arbitrary").put("phone").put("address"));
        assertEquals(java.util.Arrays.asList("phone","address"),structured.piiFlags);
        assertTrue(new GiverApi.Failure(422,"not confirmable",new org.json.JSONArray().put("phone")).piiFlags.isEmpty());
        for(String reaction:new String[]{"like","love","laugh","wow","sad","cheer","angry","skull"}){api.react(ID,"reaction",reaction);assertEquals(reaction,fake.lastBody.getString("reaction"));}
        int count=fake.requests.size();
        try{api.updatePrivacy("invalid",false,true,"everyone","everyone","off");fail();}catch(GiverApi.Failure expected){}
        try{api.unmuteKeyword("../private");fail();}catch(IllegalArgumentException expected){}
        try{api.react(ID,"reaction","unknown");fail();}catch(GiverApi.Failure expected){}
        try{api.publish("https://www.facebook.com/share/r/Synthetic123/",null,null,true);fail();}catch(GiverApi.Failure expected){assertEquals(422,expected.status);}
        assertEquals(count,fake.requests.size());
    }

    @Test public void postPhotoCallsUseOnlySameOriginValidatedRefsAndGallerySafety()throws Exception{
        Synthetic fake=new Synthetic();GiverApi api=new GiverApi(fake);api.login("@testactor","synthetic");
        byte[] bytes={1,2,3};assertEquals(ID,api.uploadPostPhoto(bytes).getString("id"));assertEquals("POST /api/media",fake.requests.get(fake.requests.size()-1));assertEquals("synthetic-token",fake.lastCsrf);
        assertArrayEquals(bytes,api.postPhoto(ID));assertEquals("GET /api/media/"+ID,fake.requests.get(fake.requests.size()-1));
        api.publish("",null,null,false,java.util.Arrays.asList(ID,ACTOR));assertEquals(2,fake.lastBody.getJSONArray("photoIds").length());assertEquals("",fake.lastBody.getString("body"));
        api.publishCabin("books","",false,java.util.Collections.singletonList(ID));assertEquals("POST /api/cabins/books/posts",fake.requests.get(fake.requests.size()-1));
        int count=fake.requests.size();
        assertNull(api.postPhoto("../private"));assertNull(api.postPhoto(ID+"?review=1"));
        try{api.publish("",null,null,false,java.util.Arrays.asList(ID,ID));fail();}catch(GiverApi.Failure expected){}
        try{api.publish("",null,null,false,java.util.Arrays.asList(ID,ACTOR,ID,ACTOR,ID));fail();}catch(GiverApi.Failure expected){}
        try{api.publish("https://www.facebook.com/share/r/Synthetic123/",null,null,true,java.util.Collections.singletonList(ID));fail();}catch(GiverApi.Failure expected){}
        assertEquals(count,fake.requests.size());
        String viewer="00000000-0000-4000-8000-000000000011";
        JSONObject p=GiverApi.json("id",ID,"author",GiverApi.json("id",ACTOR),"hidden",false,"removed",false,"mediaKind","image","mediaId",ID);
        assertEquals(java.util.Collections.singletonList(ID),PostPhotoReferences.ids(p,viewer,"viewer",false));
        p.put("mediaReviewStatus","pending");assertTrue(PostPhotoReferences.ids(p,viewer,"viewer",false).isEmpty());assertEquals(java.util.Collections.singletonList(ID),PostPhotoReferences.ids(p,ACTOR,"actor",false));
        p.put("mediaReviewStatus","rejected");assertTrue(PostPhotoReferences.ids(p,viewer,"viewer",false).isEmpty());assertEquals(java.util.Collections.singletonList(ID),PostPhotoReferences.ids(p,ACTOR,"actor",false));
        p.put("photoIds",new org.json.JSONArray().put(ID).put(ACTOR));assertEquals(java.util.Collections.singletonList(ACTOR),PostPhotoReferences.ids(p,viewer,"viewer",false));
        p.put("hidden",true);assertTrue(PostPhotoReferences.ids(p,ACTOR,"actor",false).isEmpty());p.put("hidden",false).put("removed",true);assertTrue(PostPhotoReferences.ids(p,ACTOR,"actor",false).isEmpty());
        p.put("removed",false).put("photoIds",new org.json.JSONArray().put(ID).put("../account"));assertTrue(PostPhotoReferences.ids(p,ACTOR,"actor",false).isEmpty());
        JSONObject q=GiverApi.json("id",ID,"unavailable",true,"hidden",false,"removed",false,"mediaKind","image","mediaId",ID);
        assertTrue(PostPhotoReferences.ids(q,viewer,"viewer",true).isEmpty());q.put("unavailable",false).put("authorHandle","actor").put("mediaReviewStatus","pending");
        assertTrue(PostPhotoReferences.ids(q,viewer,"viewer",true).isEmpty());assertEquals(java.util.Collections.singletonList(ID),PostPhotoReferences.ids(q,ACTOR,"actor",true));
    }
}
