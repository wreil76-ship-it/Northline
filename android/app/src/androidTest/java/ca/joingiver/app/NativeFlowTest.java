package ca.joingiver.app;

import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.TextView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import android.os.ParcelFileDescriptor;
import java.io.InputStream;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.lang.reflect.Field;
import java.util.concurrent.atomic.AtomicBoolean;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class NativeFlowTest {
    private static final String VIEWER="00000000-0000-4000-8000-000000000001", ACTOR="00000000-0000-4000-8000-000000000005", POST="00000000-0000-4000-8000-000000000007", ORIGINAL="00000000-0000-4000-8000-000000000008";
    private static String multiId(int index){return String.format(java.util.Locale.ROOT,"00000000-0000-4000-8000-%012d",100+index);}
    private static final class Fixture implements GiverApi.Transport {
        volatile JSONObject submitted,cabinSubmitted,queuedSong,privacySubmitted,reported; volatile boolean photoFixture,failSecondPhotoOnce,videoFixture,failVideoPublishOnce;
        volatile int videoUploads;final java.util.Set<String> videoHeads=java.util.concurrent.ConcurrentHashMap.newKeySet(),videoRanges=java.util.concurrent.ConcurrentHashMap.newKeySet();final java.util.concurrent.ConcurrentHashMap<String,Integer> photoReadCounts=new java.util.concurrent.ConcurrentHashMap<>(); volatile int photoUploadCalls,photoSuccesses; final java.util.Set<String> photoReads=java.util.concurrent.ConcurrentHashMap.newKeySet(); final java.util.concurrent.ConcurrentHashMap<String,byte[]> photoUploads=new java.util.concurrent.ConcurrentHashMap<>(); volatile int publishAttempts; volatile boolean piiMode,muted,blocked,hideLists,indexable=true; volatile String vis="public",mentionPolicy="everyone",replyPolicy="everyone",dmPolicy="following"; volatile boolean request1=true,request2=true,keywordMuted; final java.util.concurrent.ConcurrentHashMap<String,String> kinds=new java.util.concurrent.ConcurrentHashMap<>(); volatile boolean booksJoined,musicJoined,parityFixture,hideAppleTrack;volatile int roomHeartbeats,roomLeaves,trackThreadReads;final java.util.concurrent.ConcurrentHashMap<String,Long> roomSequences=new java.util.concurrent.ConcurrentHashMap<>(); volatile int cabinReads,newsReads,jukeboxReads;
        volatile boolean profileOpened, radar, pinned, followed, portraitRequested;
        volatile boolean alertReceiptFixture,gifFixture,failGIFPublishOnce;
        volatile int gifUploads,receiptWrites;volatile String lastReceipt;
        final java.util.Set<String> gifReads=java.util.concurrent.ConcurrentHashMap.newKeySet();
        final java.util.Set<String> readReceipts=java.util.concurrent.ConcurrentHashMap.newKeySet();
        volatile boolean deletionSucceeded,sessionCleared,restrictedAccount;volatile int deletionAttempts;
        volatile boolean loginEyeFixture;volatile int loginAttempts;
        volatile boolean lifecycleFixture,rememberedSession,sessionOutage,sessionRevoked,logoutOutage;volatile int lifecycleLogins,sessionReads,logoutAttempts;
        volatile String postBody="Synthetic Canadian post",resolveUrl;
        volatile int resolveRequests,legacyRequests,repairPreviews,repairConfirms,feedRequests;
        final String mediaCreatedAt=java.time.Instant.now().minusSeconds(22*60).toString();
        final AtomicBoolean delayReaction=new AtomicBoolean(),delayFeed=new AtomicBoolean();
        final java.util.concurrent.CountDownLatch reactionEntered=new java.util.concurrent.CountDownLatch(1),releaseReaction=new java.util.concurrent.CountDownLatch(1),feedEntered=new java.util.concurrent.CountDownLatch(1),releaseFeed=new java.util.concurrent.CountDownLatch(1);
        void hold(java.util.concurrent.CountDownLatch entered,java.util.concurrent.CountDownLatch release)throws Exception{
            entered.countDown();if(!release.await(20,java.util.concurrent.TimeUnit.SECONDS))throw new java.io.IOException("Synthetic fixture wait timed out");
        }
        volatile boolean mediaScrollFixture;volatile boolean multiFeed,dropEarlier,failNextReaction,repairConflictOnce,reactionFixture,dropThreadEarlier;
        volatile String lastFeedTab;
        volatile String repairUrl,repairTicket="AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        final java.util.concurrent.ConcurrentHashMap<String,Integer> likes=new java.util.concurrent.ConcurrentHashMap<>(),replies=new java.util.concurrent.ConcurrentHashMap<>();
        final java.util.Set<String> boosts=java.util.concurrent.ConcurrentHashMap.newKeySet(),bookmarks=java.util.concurrent.ConcurrentHashMap.newKeySet();
        volatile String requestedShort,resolvePath;
        volatile String ownBody="My own post", ownEdited=null;
        volatile String name="Test viewer",bio="Original bio",province="",avatarId=null;
        volatile byte[] uploaded;volatile boolean failPhotoOnce;
        volatile String ownDeadline=java.time.Instant.now().plusSeconds(300).toString();
        JSONObject ownPost() throws Exception {return GiverApi.json("id",ORIGINAL,"body",ownBody,"hidden",false,"removed",false,"author",viewer(),"replyToId",JSONObject.NULL,"editUntil",ownDeadline,"editedAt",ownEdited==null?JSONObject.NULL:ownEdited); }
        JSONObject viewer() throws Exception {return GiverApi.json("id",VIEWER,"handle","testviewer","displayName",name,"bio",bio,"province",province,"avatarId",avatarId==null?JSONObject.NULL:avatarId,"agePolicy",GiverApi.json("access",restrictedAccount?"ineligible":"normal"),"visibility",vis,"hideFollowLists",hideLists,"searchIndexable",indexable,"mentionPolicy",mentionPolicy,"replyPolicy",replyPolicy,"dmPolicy",dmPolicy);}
        JSONObject actor() throws Exception {return GiverApi.json("id",ACTOR,"handle","testactor","displayName","Test actor","founderBadge",true,"avatarId",ORIGINAL);}
        JSONObject post() throws Exception {return GiverApi.json("id",POST,"body",postBody,"hidden",false,"removed",false,"author",actor(),"reaction",JSONObject.NULL,"likeCount",2,"replyCount",0,"quote",GiverApi.json("id",ORIGINAL,"body","Synthetic original","authorName","Test actor","unavailable",false,"removed",false,"hidden",false));}
        JSONObject gifAsset(String id,String status)throws Exception{return GiverApi.json("id",id,"title","GIF","width",16,"height",16,"status",status);}
        JSONArray feedPosts()throws Exception {
            JSONArray rows=new JSONArray();
            if(gifFixture){
                if(submitted!=null&&submitted.has("communityGifId"))rows.put(GiverApi.json("id",multiId(72),"body","Synthetic GIF post","author",viewer(),"hidden",false,"removed",false,"communityGif",gifAsset(multiId(71),"pending")));
                rows.put(post().put("communityGif",gifAsset(multiId(73),"approved")));
                rows.put(GiverApi.json("id",multiId(74),"body","Other pending GIF","author",actor(),"hidden",false,"removed",false,"communityGif",gifAsset(multiId(75),"pending")));
                rows.put(GiverApi.json("id",multiId(76),"body","Hidden GIF","author",actor(),"hidden",true,"removed",false,"communityGif",gifAsset(multiId(77),"approved")));
                return rows;
            }
            if(videoFixture){
                if(submitted!=null&&submitted.has("mediaId"))rows.put(GiverApi.json("id",multiId(50),"body",submitted.optString("body"),"author",viewer(),"hidden",false,"removed",false,"mediaKind","video","mediaId",multiId(60)));
                rows.put(post().put("mediaKind","video").put("mediaId",multiId(61)).put("quote",GiverApi.json("id",ORIGINAL,"body","Synthetic quoted clip","authorName","Test actor","authorHandle","testactor","unavailable",false,"removed",false,"hidden",false,"mediaKind","video","mediaId",multiId(62))));
                rows.put(GiverApi.json("id",multiId(51),"body","Synthetic other held clip","author",actor(),"hidden",false,"removed",false,"mediaKind","video","mediaId",multiId(63),"mediaReviewStatus","pending"));
                rows.put(GiverApi.json("id",multiId(52),"body","Synthetic own held clip","author",viewer(),"hidden",false,"removed",false,"mediaKind","video","mediaId",multiId(64),"mediaReviewStatus","pending"));
                rows.put(GiverApi.json("id",multiId(53),"body","Synthetic denied clip","author",actor(),"hidden",false,"removed",false,"mediaKind","video","mediaId",multiId(65)));
                rows.put(GiverApi.json("id",multiId(54),"body","Hidden clip","author",actor(),"hidden",true,"removed",false,"mediaKind","video","mediaId",multiId(66)));
                rows.put(GiverApi.json("id",multiId(55),"body","Removed clip","author",actor(),"hidden",false,"removed",true,"mediaKind","video","mediaId",multiId(67)));
                return rows;
            }
            if(photoFixture){
                if(submitted!=null&&submitted.optJSONArray("photoIds")!=null){
                    JSONArray photos=submitted.getJSONArray("photoIds");
                    rows.put(GiverApi.json("id",multiId(20),"body",submitted.optString("body"),"author",viewer(),"hidden",false,"removed",false,"mediaKind","image","mediaId",photos.optString(0),"photoIds",photos));
                }
                rows.put(post().put("mediaKind","image").put("mediaId",multiId(30)).put("photoIds",new JSONArray().put(multiId(30)).put(multiId(31))).put("quote",GiverApi.json("id",ORIGINAL,"body","Synthetic quoted gallery","authorName","Test actor","authorHandle","testactor","unavailable",false,"removed",false,"hidden",false,"mediaKind","image","mediaId",multiId(32),"photoIds",new JSONArray().put(multiId(32)).put(multiId(33)))));
                rows.put(GiverApi.json("id",multiId(21),"body","Synthetic other pending","author",actor(),"hidden",false,"removed",false,"mediaKind","image","mediaId",multiId(34),"mediaReviewStatus","pending"));
                rows.put(GiverApi.json("id",multiId(22),"body","Synthetic other rejected","author",actor(),"hidden",false,"removed",false,"mediaKind","image","mediaId",multiId(35),"mediaReviewStatus","rejected"));
                rows.put(GiverApi.json("id",multiId(23),"body","Synthetic own pending","author",viewer(),"hidden",false,"removed",false,"mediaKind","image","mediaId",multiId(36),"mediaReviewStatus","pending"));
                rows.put(GiverApi.json("id",multiId(24),"body","Synthetic own rejected","author",viewer(),"hidden",false,"removed",false,"mediaKind","image","mediaId",multiId(37),"mediaReviewStatus","rejected"));
                rows.put(GiverApi.json("id",multiId(25),"body","Synthetic denied image","author",actor(),"hidden",false,"removed",false,"mediaKind","image","mediaId",multiId(38)));
                rows.put(GiverApi.json("id",multiId(26),"body","Hidden photo must not render","author",actor(),"hidden",true,"removed",false,"mediaKind","image","mediaId",multiId(39)));
                rows.put(GiverApi.json("id",multiId(27),"body","Removed photo must not render","author",actor(),"hidden",false,"removed",true,"mediaKind","image","mediaId",multiId(40)));
                rows.put(GiverApi.json("id",multiId(28),"body","Synthetic invalid gallery","author",actor(),"hidden",false,"removed",false,"mediaKind","image","mediaId",multiId(41),"photoIds",new JSONArray().put(multiId(41)).put("../account")));
                return rows;
            }
            if(!multiFeed)return blocked?rows:rows.put(post());
            for(int i=1;i<=10;i++){
                if((dropEarlier&&i==4)||(dropThreadEarlier&&i==5))continue; // fresh server-authorized omission
                String id=multiId(i);
                JSONObject author=GiverApi.json("id",String.format(java.util.Locale.ROOT,"00000000-0000-4000-8000-%012d",200+i),"handle","synthetic"+i,"displayName","Synthetic actor "+i);
                JSONObject row=GiverApi.json("id",id,"body","Synthetic feed card "+i,"hidden",dropEarlier&&i==2,"removed",dropEarlier&&i==3,
                    "author",author,"reaction",kinds.get(id)==null?JSONObject.NULL:kinds.get(id),"likeCount",likes.getOrDefault(id,0),"reactionCounts",GiverApi.json("like","like".equals(kinds.get(id))?1:0,"love","love".equals(kinds.get(id))?1:0,"laugh","laugh".equals(kinds.get(id))?1:0,"wow","wow".equals(kinds.get(id))?1:0,"sad","sad".equals(kinds.get(id))?1:0,"cheer","cheer".equals(kinds.get(id))?1:0,"angry","angry".equals(kinds.get(id))?1:0,"skull","skull".equals(kinds.get(id))?1:0),
                    "replyCount",replies.getOrDefault(id,0),"boosted",boosts.contains(id),"bookmarked",bookmarks.contains(id));
                if(mediaScrollFixture&&i==1)row.put("author",actor());
                if(mediaScrollFixture&&i==6){row.put("mediaKind","video");row.put("mediaId",multiId(61));row.put("createdAt",mediaCreatedAt);}
                if(reactionFixture&&i==6){row.put("likeCount",10+likes.getOrDefault(id,0));row.getJSONObject("reactionCounts").put("future",10);}
                if(reactionFixture&&i==7){row.put("reaction","future");row.put("likeCount",4);if(!kinds.containsKey(id)&&likes.containsKey(id))row.put("reaction",JSONObject.NULL);}
                if(reactionFixture&&i==8){row.remove("reactionCounts");row.put("likeCount",3);}
                rows.put(row);
            }
            return rows;
        }

        JSONObject cabin(String id,String name,boolean joined)throws Exception{return GiverApi.json("id",id,"name",name,"description","Synthetic "+name+" discussion","icon","🛖","joined",joined);}
        JSONObject cabinPost(String id,String cabinId,String body,boolean hidden)throws Exception{return GiverApi.json("id",id,"body",body,"hidden",hidden,"removed",false,"author",actor(),"cabinId",cabinId,"cabinName",cabinId,"reaction",JSONObject.NULL,"likeCount",0,"replyCount",0);}
        JSONObject track(int index,String provider,String link,String start,String end,boolean hidden)throws Exception{
            return GiverApi.json("title","Synthetic track "+index,"artist","Synthetic artist","provider",provider,"link",link,"startsAt",start,"endsAt",end,
                "post",cabinPost(multiId(index),"music","Synthetic music discussion "+index,hidden));
        }
        @Override public JSONObject request(String method,String path,JSONObject payload,String token)throws Exception{

            if(parityFixture&&path.equals("/api/cabins")){
                return GiverApi.json("cabins",new JSONArray().put(cabin("hockey","Hockey",false)).put(cabin("canadian-politics","Canadian Politics",false))
                    .put(cabin("gaming","Gaming",false)).put(cabin("cooking","Cooking",false)).put(cabin("local-news","Local News",false))
                    .put(cabin("music","Music",musicJoined)).put(cabin("cinema","Cinema",false)).put(cabin("books","Books",booksJoined))
                    .put(cabin("../privacy","Unsafe Cabin",false)));
            }
            if(parityFixture&&path.equals("/api/cabins/books")){
                if(method.equals("GET")){
                    cabinReads++;JSONArray posts=new JSONArray().put(cabinPost(multiId(1),"books","Synthetic books discussion",false))
                        .put(cabinPost(multiId(2),"hockey","Unrelated cabin must not appear",false))
                        .put(cabinPost(multiId(3),"books","Hidden cabin post must not appear",true));
                    if(cabinSubmitted!=null)posts.put(cabinPost(multiId(4),"books",cabinSubmitted.getString("body"),false));
                    return GiverApi.json("cabin",cabin("books","Books",booksJoined),"posts",posts);
                }
                assertEquals("fixture-token",token);assertTrue(method.equals("POST")||method.equals("DELETE"));booksJoined=method.equals("POST");return GiverApi.json("cabin",cabin("books","Books",booksJoined));
            }
            if(parityFixture&&path.equals("/api/cabins/books/posts")&&method.equals("POST")){
                assertEquals("fixture-token",token);assertTrue(booksJoined);assertFalse(payload.has("cabinId"));assertFalse(ComposeShareLinks.inspect(payload.getString("body")).blocked);
                if(piiMode&&payload.getString("body").contains("Synthetic address")&&!payload.optBoolean("confirmPii"))throw new GiverApi.Failure(409,"This post may contain personal information. Confirm before publishing.",new JSONArray().put("address"));
                cabinSubmitted=payload;return GiverApi.json("ok",true);
            }
            if(parityFixture&&path.equals("/api/cabins/music")&&method.equals("POST")){
                assertEquals("fixture-token",token);musicJoined=true;return GiverApi.json("cabin",cabin("music","Music",true));
            }
            if(parityFixture&&path.startsWith("/api/news?region=")){
                newsReads++;boolean canada=path.endsWith("canada");
                JSONArray articles=new JSONArray().put(GiverApi.json("title",canada?"Synthetic Canada headline":"Synthetic world headline","source",canada?"CBC News":"BBC News","publishedAt","2026-12-26T12:00:00.000Z","url",canada?"https://www.cbc.ca/news/synthetic-canada-headline":"https://www.bbc.com/news/synthetic-world-headline"))
                    .put(GiverApi.json("title","Unsafe publisher must not appear","source","Unknown","publishedAt","2026-12-26T12:00:00.000Z","url","https://www.cbc.ca.evil.invalid/news/synthetic"));
                return GiverApi.json("updatedAt","2026-12-26T12:01:00.000Z","stories",new JSONArray().put(GiverApi.json("outletCount",1,"articles",articles)),"unavailable",false,"stale",false);
            }
            if(parityFixture&&path.equals("/api/jukebox/presence")){assertEquals("POST",method);assertEquals("fixture-token",token);assertEquals(3,payload.length());String tab=payload.getString("tabId"),action=payload.getString("action");long seq=payload.getLong("sequence");
                assertEquals(4,java.util.UUID.fromString(tab).version());Long last=roomSequences.put(tab,seq);assertTrue(last==null||seq>last);
                if("heartbeat".equals(action))roomHeartbeats++;else{assertEquals("leave",action);roomLeaves++;}return GiverApi.json("activeCount",2);}
            if(parityFixture&&path.equals("/api/posts/"+multiId(7))&&"GET".equals(method)){
                trackThreadReads++;JSONObject parent=cabinPost(multiId(7),"music","Synthetic music discussion 7",hideAppleTrack);
                JSONArray direct=new JSONArray().put(cabinPost(multiId(70),"music","Synthetic direct song reply",false).put("replyToId",multiId(7)))
                  .put(cabinPost(multiId(71),"books","Cross cabin must not show",false).put("replyToId",multiId(7)))
                  .put(cabinPost(multiId(72),"music","Wrong parent must not show",false).put("replyToId",multiId(6)))
                  .put(cabinPost(multiId(73),"music","Hidden reply must not show",true).put("replyToId",multiId(7)));
                if(submitted!=null&&multiId(7).equals(submitted.optString("replyToId")))direct.put(cabinPost(multiId(74),"music",submitted.optString("body"),false).put("replyToId",multiId(7)));
                return GiverApi.json("post",parent,"replies",direct);
            }
            if(parityFixture&&path.equals("/api/jukebox")){
                if(method.equals("POST")){
                    assertEquals("fixture-token",token);assertTrue(musicJoined);assertEquals("https://open.spotify.com/track/0123456789012345678901",payload.getString("link"));
                    queuedSong=payload;return GiverApi.json("ok",true);
                }
                jukeboxReads++;
                return GiverApi.json("cabin",cabin("music","Music",musicJoined),"serverTime","2026-12-26T12:00:00Z","tracks",new JSONArray()
                    .put(track(6,"Spotify","https://open.spotify.com/track/0123456789012345678901","2026-12-26T11:58:00Z","2026-12-26T12:03:00Z",false))
                    .put(track(7,"Apple Music","https://music.apple.com/ca/song/synthetic/123456789","2026-12-26T12:03:00Z","2026-12-26T12:08:00Z",hideAppleTrack))
                    .put(track(8,"Bandcamp","https://synthetic.bandcamp.com/track/synthetic","2026-12-26T11:52:00Z","2026-12-26T11:57:00Z",false))
                    .put(track(9,"Spotify","https://open.spotify.com.evil.invalid/track/0123456789012345678901","2026-12-26T12:08:00Z","2026-12-26T12:13:00Z",false))
                    .put(track(10,"YouTube","https://www.youtube.com/watch?v=abcdefghijk","2026-12-26T12:08:00Z","2026-12-26T12:13:00Z",true)));
            }
            if(photoFixture&&path.equals("/api/posts/"+multiId(20))&&method.equals("DELETE")){assertEquals("fixture-token",token);submitted=null;return GiverApi.json("ok",true);}
            if(path.equals("/api/reports")&&method.equals("POST")){assertEquals("fixture-token",token);reported=payload;return GiverApi.json("ok",true);}
            if(path.equals("/api/requests")&&method.equals("GET")){
                JSONArray rows=new JSONArray();
                if(request1)rows.put(GiverApi.json("handle","pendingone","displayName","Synthetic pending one"));
                if(request2)rows.put(GiverApi.json("handle","pendingtwo","displayName","Synthetic pending two"));
                rows.put(GiverApi.json("handle","../bad","displayName","Unsafe request"));return GiverApi.json("requests",rows);
            }
            if(path.equals("/api/users/pendingone/relate")||path.equals("/api/users/pendingtwo/relate")){
                assertEquals("fixture-token",token);
                if(path.contains("pendingone")){assertTrue(request1);assertEquals("approve",payload.getString("action"));request1=false;}
                else{assertTrue(request2);assertEquals("deny",payload.getString("action"));request2=false;}
                return GiverApi.json("ok",true);
            }
            if(path.equals("/api/keywords")&&method.equals("GET")){
                return GiverApi.json("keywords",keywordMuted?new JSONArray().put(GiverApi.json("id",ORIGINAL,"phrase","synthetic phrase")):new JSONArray());
            }
            if(path.equals("/api/keywords")&&method.equals("POST")){
                assertEquals("fixture-token",token);assertEquals("synthetic phrase",payload.getString("phrase"));keywordMuted=true;return GiverApi.json("ok",true);
            }
            if(path.equals("/api/keywords?id="+ORIGINAL)&&method.equals("DELETE")){
                assertEquals("fixture-token",token);assertTrue(keywordMuted);keywordMuted=false;return GiverApi.json("ok",true);
            }
            if(path.equals("/api/auth/login")){
                if(lifecycleFixture){lifecycleLogins++;rememberedSession=true;sessionRevoked=false;}
                if(loginEyeFixture){loginAttempts++;assertEquals("testviewer",payload.getString("login"));
                    if(!"valid synthetic login password".equals(payload.getString("password")))throw new GiverApi.Failure(401,"Those sign-in details did not match.");
                }
                return GiverApi.json("ok",true);
            }
            if(path.equals("/api/account")&&method.equals("DELETE")){
                deletionAttempts++;assertEquals("fixture-token",token);assertEquals(2,payload.length());assertTrue(payload.getBoolean("confirmed"));assertFalse(payload.has("confirm"));
                if(!"valid synthetic deletion password".equals(payload.getString("password")))throw new GiverApi.Failure(403,"That password did not match.");
                deletionSucceeded=true;return GiverApi.json("ok",true);
            }
            if(path.equals("/api/me")&&method.equals("PATCH")){
                assertEquals("fixture-token",token);
                if(payload.has("visibility")){
                    assertEquals(6,payload.length());privacySubmitted=payload;vis=payload.getString("visibility");hideLists=payload.getBoolean("hideFollowLists");indexable=payload.getBoolean("searchIndexable");mentionPolicy=payload.getString("mentionPolicy");replyPolicy=payload.getString("replyPolicy");dmPolicy=payload.getString("dmPolicy");return GiverApi.json("ok",true);
                }
                assertEquals(3,payload.length());
                name=payload.getString("displayName");bio=payload.getString("bio");province=payload.getString("location");return GiverApi.json("ok",true);
            }
            if(path.equals("/api/auth/logout")&&lifecycleFixture){logoutAttempts++;assertEquals("fixture-token",token);if(logoutOutage)throw new java.io.IOException("Synthetic offline");rememberedSession=false;return GiverApi.json("ok",true);}
            if(path.equals("/api/me")){
                if(lifecycleFixture){sessionReads++;if(sessionOutage)throw new java.io.IOException("Synthetic offline");if(!rememberedSession||sessionRevoked)return GiverApi.json("csrf","fixture-token","user",JSONObject.NULL);}
                return GiverApi.json("csrf","fixture-token","user",viewer());
            }
            if(path.equals("/api/me/avatar")&&method.equals("DELETE")){
                assertEquals("fixture-token",token);avatarId=null;return GiverApi.json("ok",true,"avatarId",JSONObject.NULL);
            }
            if(path.equals("/api/feed?tab=latest")||path.equals("/api/feed?tab=following")){
                feedRequests++;lastFeedTab=path.substring(path.indexOf("tab=")+4);if(delayFeed.getAndSet(false))hold(feedEntered,releaseFeed);return GiverApi.json("posts",feedPosts());
            }
            if(multiFeed&&path.equals("/api/posts/"+multiId(6))&&method.equals("GET")){
                JSONArray rows=feedPosts();
                for(int i=0;i<rows.length();i++){
                    JSONObject item=rows.getJSONObject(i);
                    if(multiId(6).equals(item.optString("id"))){
                        dropThreadEarlier=true;return GiverApi.json("post",item,"parent",JSONObject.NULL,"replies",new JSONArray());
                    }
                }
                throw new AssertionError("Deep synthetic thread unavailable");
            }
            if(path.equals("/api/facebook/resolve-share")||path.equals("/api/tiktok/resolve-share")){
                legacyRequests++;throw new AssertionError("Viewer-side resolution is forbidden");
            }
            if(path.equals("/api/share/convert")&&method.equals("POST")){
                assertEquals("fixture-token",token);assertEquals(2,payload.length());assertTrue(payload.getBoolean("consent"));
                requestedShort=payload.getString("url");resolvePath=path;resolveRequests++;
                SocialVideo shortLink=SocialVideo.parse(requestedShort);assertNotNull(shortLink);assertTrue(shortLink.shortLink);assertEquals(shortLink.url,requestedShort);
                return GiverApi.json("url",resolveUrl==null?JSONObject.NULL:resolveUrl);
            }
            if(path.equals("/api/posts/"+ORIGINAL+"/repair-link")&&method.equals("POST")){
                assertEquals("fixture-token",token);assertEquals(2,payload.length());
                if("preview".equals(payload.getString("action"))){
                    assertTrue(payload.getBoolean("consent"));repairPreviews++;
                    return GiverApi.json("url",repairUrl,"ticket",repairTicket);
                }
                assertEquals("confirm",payload.getString("action"));assertEquals(repairTicket,payload.getString("ticket"));repairConfirms++;
                if(repairConflictOnce){repairConflictOnce=false;throw new GiverApi.Failure(409,"This post changed or the repair expired.");}
                ownBody="Older post "+repairUrl;ownEdited=java.time.Instant.now().toString();return GiverApi.json("post",ownPost());
            }
            if(path.startsWith("/api/posts/")&&path.endsWith("/react")&&method.equals("POST")){
                assertEquals("fixture-token",token);
                if(delayReaction.getAndSet(false))hold(reactionEntered,releaseReaction);
                if(failNextReaction){failNextReaction=false;throw new GiverApi.Failure(429,"Synthetic retry");}
                String id=path.substring("/api/posts/".length(),path.length()-"/react".length());assertTrue(Contract.validId(id));
                switch(payload.getString("action")){
                    case "reaction":if(reactionFixture&&id.equals(multiId(8))&&java.util.Arrays.asList("angry","skull").contains(payload.optString("reaction")))throw new GiverApi.Failure(400,"Unknown reaction.");likes.put(id,payload.isNull("reaction")?0:1);if(payload.isNull("reaction"))kinds.remove(id);else kinds.put(id,payload.getString("reaction"));break;
                    case "boost":if(!boosts.add(id))boosts.remove(id);break;
                    case "bookmark":if(!bookmarks.add(id))bookmarks.remove(id);break;
                    default:throw new AssertionError("Unexpected post mutation");
                }
                return GiverApi.json("ok",true);
            }
            if(path.equals("/api/posts")&&method.equals("POST")){
                assertEquals("fixture-token",token);assertFalse(ComposeShareLinks.inspect(payload.getString("body")).blocked);publishAttempts++;
                if(piiMode&&payload.getString("body").contains("Synthetic address")&&!payload.optBoolean("confirmPii"))throw new GiverApi.Failure(409,"This post may contain personal information. Confirm before publishing.",new JSONArray().put("address"));
                if(gifFixture&&payload.has("communityGifId")){
                    assertEquals(multiId(71),payload.optString("communityGifId"));assertFalse(payload.has("mediaId"));assertFalse(payload.has("photoIds"));
                    if(failGIFPublishOnce){failGIFPublishOnce=false;throw new GiverApi.Failure(503,"Synthetic GIF post unavailable. Retry.");}
                }
                if(videoFixture&&failVideoPublishOnce&&payload.has("mediaId")){failVideoPublishOnce=false;throw new GiverApi.Failure(503,"Synthetic post unavailable. Retry.");}
                submitted=payload;
                if(multiFeed&&payload.has("replyToId"))replies.merge(payload.getString("replyToId"),1,Integer::sum);
                return GiverApi.json("ok",true);
            }
            if(path.equals("/api/notifications?unread=1&followers=1&radar=1&moderation=1")){assertEquals("GET",method);return GiverApi.json("unread",2);}
            if(path.equals("/api/notifications?followers=1&radar=1&moderation=1")){
                if(!alertReceiptFixture)return GiverApi.json("items",new JSONArray().put(GiverApi.json("kind",radar?"radar":"reaction","handle","testactor","actorProfile",actor().put("followStatus",followed?"accepted":JSONObject.NULL),"postId",POST,"unread",true)));
                final String first="a".repeat(64),second="b".repeat(64);
                if(method.equals("POST")){
                    assertEquals("fixture-token",token);assertEquals(1,payload.length());assertFalse(payload.has("through"));
                    lastReceipt=payload.getString("readToken");receiptWrites++;assertTrue(java.util.Arrays.asList(first,second).contains(lastReceipt));readReceipts.add(lastReceipt);return GiverApi.json("ok",true,"unread",1);
                }
                assertEquals("GET",method);
                return GiverApi.json("items",new JSONArray()
                    .put(GiverApi.json("kind","reaction","handle","testactor","actorProfile",actor().put("followStatus","accepted"),"postId",POST,"unread",!readReceipts.contains(first),"readToken",first))
                    .put(GiverApi.json("kind","mention","postId",ORIGINAL,"unread",!readReceipts.contains(second),"readToken",second))
                    .put(GiverApi.json("kind","approval","moderationType","gif","unread",false))
                    .put(GiverApi.json("kind","review_needed","moderationType","meme","unread",true,"readToken","c".repeat(64))));
            }
            if(path.equals("/api/users/testactor/relate")&&method.equals("POST")){
                assertEquals("fixture-token",token);String action=payload.getString("action");if(action.equals("mute")||action.equals("unmute")){muted=action.equals("mute");radar=false;return GiverApi.json("muted",muted);}if(action.equals("block")){blocked=true;return GiverApi.json("blocked",true);}if(action.equals("follow")){assertEquals(ACTOR,payload.getString("notificationActorId"));assertFalse(followed);followed=true;return GiverApi.json("status","accepted");}assertTrue(action.equals("radar-on")||action.equals("radar-off"));radar=action.equals("radar-on");return GiverApi.json("radar",radar);
            }
            if(path.equals("/api/users/testactor?tab=posts")){if(blocked)throw new GiverApi.Failure(404,"Account not found.");profileOpened=true;return GiverApi.json("profile",GiverApi.json("id",ACTOR,"handle","testactor","displayName","Test actor","canView",true,"followStatus","accepted","radar",radar,"muted",muted,"blocked",false,"followers",JSONObject.NULL,"following",JSONObject.NULL),"posts",new JSONArray());}
            if(path.equals("/api/users/testviewer?tab=posts"))return GiverApi.json("profile",viewer().put("canView",true).put("pinning",true).put("pinnedPostId",pinned?ORIGINAL:JSONObject.NULL),"posts",new JSONArray().put(ownPost()));
            if(path.equals("/api/posts/"+ORIGINAL+"/pin")){
                assertEquals("fixture-token",token); assertTrue(method.equals("POST")||method.equals("DELETE"));pinned=method.equals("POST");return GiverApi.json("ok",true);
            }
            if(path.equals("/api/posts/"+ORIGINAL)&&method.equals("POST")){assertEquals("fixture-token",token);assertTrue(payload.isNull("expectedEditedAt"));assertFalse(ComposeShareLinks.inspect(payload.getString("body")).blocked);ownBody=payload.getString("body");ownEdited=java.time.Instant.now().toString();return GiverApi.json("post",ownPost());}
            if(path.equals("/api/posts/"+ORIGINAL))return GiverApi.json("post",GiverApi.json("id",ORIGINAL,"body","Original opened","hidden",false,"removed",false,"author",actor()),"replies",new JSONArray());
            throw new AssertionError("Unexpected synthetic API route: "+path);
        }
        @Override public JSONObject uploadAvatar(byte[] image,String token)throws Exception {
            assertEquals("fixture-token",token);
            if(failPhotoOnce){failPhotoOnce=false;throw new GiverApi.Failure(429,"Try again shortly.");}
            android.media.ExifInterface exif=new android.media.ExifInterface(new java.io.ByteArrayInputStream(image));
            assertNull(exif.getAttribute(android.media.ExifInterface.TAG_GPS_LATITUDE));
            assertNull(exif.getAttribute(android.media.ExifInterface.TAG_GPS_LONGITUDE));
            assertNull(exif.getAttribute(android.media.ExifInterface.TAG_ARTIST));
            android.graphics.Bitmap bitmap=android.graphics.BitmapFactory.decodeByteArray(image,0,image.length);
            assertNotNull(bitmap);assertEquals(bitmap.getWidth(),bitmap.getHeight());assertTrue(bitmap.getWidth()<=1024);bitmap.recycle();
            uploaded=image;avatarId=ORIGINAL;return GiverApi.json("avatarId",avatarId,"metadataStripped",true);
        }

        @Override public JSONObject uploadPrivateGIF(byte[] original,String token)throws Exception{
            assertTrue(gifFixture);assertEquals("fixture-token",token);assertArrayEquals(syntheticGIF(),original);gifUploads++;
            return GiverApi.json("id",multiId(71),"reviewStatus","pending");
        }
        @Override public byte[] communityGIFBytes(String id,String postId)throws Exception{
            assertTrue(gifFixture);assertTrue(Contract.validId(id));assertTrue(Contract.validId(postId));
            assertTrue((id.equals(multiId(71))&&postId.equals(multiId(72)))||(id.equals(multiId(73))&&postId.equals(POST)));
            gifReads.add(id);return syntheticAnimatedWebP();
        }
        @Override public JSONObject uploadPostPhoto(byte[] image,String token)throws Exception{
            assertTrue(photoFixture);assertEquals("fixture-token",token);photoUploadCalls++;
            if(failSecondPhotoOnce&&photoUploadCalls==2){failSecondPhotoOnce=false;throw new GiverApi.Failure(429,"Synthetic second photo retry");}
            android.media.ExifInterface exif=new android.media.ExifInterface(new java.io.ByteArrayInputStream(image));
            assertNull(exif.getAttribute(android.media.ExifInterface.TAG_GPS_LATITUDE));assertNull(exif.getAttribute(android.media.ExifInterface.TAG_ARTIST));
            android.graphics.Bitmap b=android.graphics.BitmapFactory.decodeByteArray(image,0,image.length);assertNotNull(b);
            assertTrue(b.getWidth()>b.getHeight());assertTrue(b.getWidth()<=1600);b.recycle();
            String id=multiId(60+(++photoSuccesses));photoUploads.put(id,image);return GiverApi.json("id",id,"metadataStripped",true);
        }

        @Override public JSONObject uploadPostVideo(byte[] bytes,String token)throws Exception{
            assertTrue(videoFixture);assertEquals("fixture-token",token);assertArrayEquals(silentVideo(),bytes);videoUploads++;
            return GiverApi.json("id",multiId(60),"mediaKind","video");
        }
        @Override public long videoSize(String path)throws Exception{
            assertTrue(videoFixture);String id=path.substring("/api/media/".length());assertTrue(path.startsWith("/api/media/")&&Contract.validId(id));videoHeads.add(id);
            if(id.equals(multiId(65)))throw new java.io.IOException("Denied");
            assertTrue(java.util.Arrays.asList(multiId(60),multiId(61),multiId(62),multiId(64)).contains(id));return silentVideo().length;
        }
        @Override public byte[] videoRange(String path,long start,int count,long total)throws Exception{
            assertTrue(videoFixture);String id=path.substring("/api/media/".length());assertTrue(videoHeads.contains(id));assertFalse(id.equals(multiId(65)));
            byte[] bytes=silentVideo();assertEquals(bytes.length,total);assertTrue(start>=0&&count>0&&start+count<=total);videoRanges.add(id);
            return java.util.Arrays.copyOfRange(bytes,(int)start,(int)start+count);
        }
        @Override public byte[] postPhoto(String path)throws Exception{
            assertTrue(photoFixture);assertTrue(path.startsWith("/api/media/"));String id=path.substring("/api/media/".length());assertTrue(Contract.validId(id));photoReads.add(id);photoReadCounts.merge(id,1,Integer::sum);
            if(photoUploads.containsKey(id))return photoUploads.get(id);
            for(int bad:new int[]{34,35,39,40,41})assertNotEquals("Held, hidden or malformed reference must never reach transport",multiId(bad),id);
            if(id.equals(multiId(38)))return null; // server refused access
            assertTrue(java.util.Arrays.asList(multiId(30),multiId(31),multiId(32),multiId(33),multiId(36),multiId(37)).contains(id));
            android.graphics.Bitmap b=android.graphics.Bitmap.createBitmap(60,40,android.graphics.Bitmap.Config.ARGB_8888);b.eraseColor(0xff478c9a);
            java.io.ByteArrayOutputStream out=new java.io.ByteArrayOutputStream();b.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);b.recycle();return out.toByteArray();
        }
        @Override public byte[] avatar(String path)throws Exception{
            if(path.equals("/api/avatars/testviewer?v="+ORIGINAL))return uploaded;
            assertEquals("/api/avatars/testactor?v="+ORIGINAL,path);portraitRequested=true;
            android.graphics.Bitmap photo=android.graphics.Bitmap.createBitmap(32,32,android.graphics.Bitmap.Config.ARGB_8888);
            photo.eraseColor(0xff4c7396);java.io.ByteArrayOutputStream out=new java.io.ByteArrayOutputStream();
            photo.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);photo.recycle();return out.toByteArray();
        }
        @Override public void clear(){sessionCleared=true;if(lifecycleFixture)rememberedSession=false;}
        @Override public boolean mayRestoreSession(){return lifecycleFixture&&rememberedSession;}
    }
    private View find(View root,String text,boolean hint){
        if(root.getVisibility()!=View.VISIBLE)return null;
        if(root instanceof TextView){
            TextView v=(TextView)root;CharSequence value=hint?v.getHint():v.getText();
            if(value!=null&&text.contentEquals(value))return v;
        }
        if(root instanceof ViewGroup){ViewGroup g=(ViewGroup)root;for(int i=0;i<g.getChildCount();i++){View result=find(g.getChildAt(i),text,hint);if(result!=null)return result;}}
        return null;
    }
    private boolean idle(MainActivity a){try{Field field=MainActivity.class.getDeclaredField("busy");field.setAccessible(true);return !field.getBoolean(a);}catch(Exception e){throw new AssertionError(e);}}
    private void awaitText(ActivityScenario<MainActivity> scenario,String text)throws Exception{
        for(int i=0;i<60;i++){AtomicBoolean found=new AtomicBoolean();scenario.onActivity(a->found.set(idle(a)&&find(a.getWindow().getDecorView(),text,false)!=null));if(found.get())return;Thread.sleep(100);}
        fail("Native view never displayed: "+text);
    }
    private void edit(ActivityScenario<MainActivity> scenario,String hint,String text){
        scenario.onActivity(a->{View decor=a.getWindow().getDecorView();
            if("What’s the word, eh?".equals(hint)&&find(decor,hint,true)==null){View plus=findClickable(decor,"New post");assertNotNull(plus);assertTrue(plus.performClick());}
            View v=find(decor,hint,true);assertTrue(v instanceof EditText);((EditText)v).setText(text);});
    }
    private View findClickable(View root,String text){
        if(root.getVisibility()!=View.VISIBLE)return null;
        if(root.isClickable()&&((root.getContentDescription()!=null&&text.contentEquals(root.getContentDescription()))||(root instanceof TextView&&text.contentEquals(((TextView)root).getText()))))return root;
        if(root instanceof ViewGroup){ViewGroup g=(ViewGroup)root;for(int i=0;i<g.getChildCount();i++){View v=findClickable(g.getChildAt(i),text);if(v!=null)return v;}}
        return null;
    }
    private void click(ActivityScenario<MainActivity> scenario,String title){
        AtomicBoolean account=new AtomicBoolean();
        scenario.onActivity(a->{
            View decor=a.getWindow().getDecorView();View v=findClickable(decor,title);
            if(v==null&&java.util.Arrays.asList("Privacy","My profile","Refresh").contains(title)){
                View menu=findClickable(decor,"Account menu");assertNotNull(menu);account.set(true);return;
            }
            if(v==null&&"Alerts".equals(title))v=findClickable(decor,"Alerts, 2 unread");
            if(v==null&&java.util.Arrays.asList("Quote","Edit post","Reactions ▾").contains(title)){
                View more=findClickable(decor,"More post actions");assertNotNull(more);assertTrue(more.performClick());v=findClickable(decor,title);
            }
            assertNotNull("Visible clickable control missing: "+title,v);
            if(v instanceof android.widget.CompoundButton){
                android.widget.CompoundButton toggle=(android.widget.CompoundButton)v;boolean before=toggle.isChecked();
                // CompoundButton.performClick toggles state but can return false without an OnClickListener.
                toggle.performClick();assertNotEquals("Checkbox did not toggle: "+title,before,toggle.isChecked());
            }else assertTrue("Control did not handle click: "+title,v.performClick());
        });
        if(account.get())try{tapAccountMenu(scenario);clickDialogText(title);}catch(Exception e){throw new AssertionError(e);}
    }
    private static final String APP_PACKAGE="ca.joingiver.app";
    private android.app.UiAutomation ui(){
        android.app.UiAutomation automation=InstrumentationRegistry.getInstrumentation().getUiAutomation();
        // Isolated instrumentation accessibility observation only, not an app permission
        // or a change to Android's input-injection security. Needed for active/focused window metadata.
        android.accessibilityservice.AccessibilityServiceInfo info=automation.getServiceInfo();
        int observe=android.accessibilityservice.AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
        if(info!=null&&(info.flags&observe)==0){info.flags|=observe;automation.setServiceInfo(info);}
        return automation;
    }
    private boolean appOwned(android.view.accessibility.AccessibilityNodeInfo node){
        return node!=null&&APP_PACKAGE.contentEquals(node.getPackageName()==null?"":node.getPackageName());
    }
    /** Diagnostics contain only window/package/class/focus/geometry, never node text, account or password data. */
    private String safeWindowState(android.view.accessibility.AccessibilityNodeInfo root){
        if(root==null)return "activeRoot=none";
        android.graphics.Rect bounds=new android.graphics.Rect();root.getBoundsInScreen(bounds);
        android.view.accessibility.AccessibilityWindowInfo window=root.getWindow();
        return "package="+root.getPackageName()+" class="+root.getClassName()+" windowId="+root.getWindowId()+" bounds="+bounds.toShortString()+
            " visible="+root.isVisibleToUser()+(window==null?" windowInfo=unavailable":
            " type="+window.getType()+" active="+window.isActive()+" focused="+window.isFocused());
    }
    private boolean foregroundAppRoot(android.view.accessibility.AccessibilityNodeInfo root){
        if(!appOwned(root)||!root.isVisibleToUser())return false;
        android.graphics.Rect bounds=new android.graphics.Rect();root.getBoundsInScreen(bounds);
        if(bounds.isEmpty())return false;
        // Active root alone is insufficient if an external dialog/overlay has focus.
        // Require actual focused application-window metadata; unavailable means no input.
        android.view.accessibility.AccessibilityWindowInfo window=root.getWindow();
        return window!=null&&window.getType()==android.view.accessibility.AccessibilityWindowInfo.TYPE_APPLICATION&&window.isActive()&&window.isFocused();
    }
    private android.view.accessibility.AccessibilityNodeInfo awaitForegroundApp(String operation)throws Exception{
        assertEquals("Instrumentation target package",APP_PACKAGE,InstrumentationRegistry.getInstrumentation().getTargetContext().getPackageName());
        String last="activeRoot=none";
        for(int i=0;i<60;i++){
            android.view.accessibility.AccessibilityNodeInfo root=ui().getRootInActiveWindow();
            if(foregroundAppRoot(root))return root;
            last=safeWindowState(root);Thread.sleep(100);
        }
        throw new AssertionError(operation+" refused: no verified foreground Giv’er window; "+last);
    }
    private android.view.accessibility.AccessibilityNodeInfo visibleAvatar(android.view.accessibility.AccessibilityNodeInfo root){
        java.util.ArrayDeque<android.view.accessibility.AccessibilityNodeInfo> queue=new java.util.ArrayDeque<>();queue.add(root);int remaining=1024;
        while(!queue.isEmpty()&&remaining-->0){
            android.view.accessibility.AccessibilityNodeInfo node=queue.remove();
            if(appOwned(node)&&node.getWindowId()==root.getWindowId()&&node.isVisibleToUser()&&node.isClickable()&&
                "Account menu".contentEquals(node.getContentDescription()==null?"":node.getContentDescription()))return node;
            for(int i=0;i<node.getChildCount();i++){android.view.accessibility.AccessibilityNodeInfo child=node.getChild(i);if(child!=null)queue.add(child);}
        }
        return null;
    }
    /** Wait for the real account avatar in the focused app-owned activity, then use its
     * exposed accessibility action (not a raw screen-coordinate injection near system bars). */
    private void tapAccountMenu(ActivityScenario<MainActivity> scenario)throws Exception{
        String last="not laid out";
        for(int attempt=0;attempt<60;attempt++){
            AtomicBoolean focused=new AtomicBoolean();final android.graphics.Rect actual=new android.graphics.Rect();
            scenario.onActivity(a->{
                View menu=findClickable(a.getWindow().getDecorView(),"Account menu");
                if(!a.hasWindowFocus()||menu==null||!idle(a)||!menu.isShown()||!menu.isAttachedToWindow()||!menu.isLaidOut()||!menu.hasWindowFocus())return;
                int min=Math.round(48*a.getResources().getDisplayMetrics().density)-1;android.graphics.Rect local=new android.graphics.Rect();
                if(!menu.getLocalVisibleRect(local)||local.width()<min||local.height()<min)return;
                int[] xy=new int[2];menu.getLocationOnScreen(xy);actual.set(xy[0]+local.left,xy[1]+local.top,xy[0]+local.right,xy[1]+local.bottom);
                focused.set(true);
            });
            android.view.accessibility.AccessibilityNodeInfo root=ui().getRootInActiveWindow();
            last="activityFocus="+focused.get()+" "+safeWindowState(root);
            if(focused.get()&&foregroundAppRoot(root)){
                android.view.accessibility.AccessibilityNodeInfo avatar=visibleAvatar(root);
                if(avatar!=null){android.graphics.Rect accessible=new android.graphics.Rect();avatar.getBoundsInScreen(accessible);
                    android.graphics.Rect windowBounds=new android.graphics.Rect();root.getBoundsInScreen(windowBounds);
                    if(!accessible.isEmpty()&&actual.contains(accessible.centerX(),accessible.centerY())&&windowBounds.contains(accessible.centerX(),accessible.centerY())){
                        assertTrue("Real app-owned account avatar accessibility action",avatar.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK));
                        // Do not substitute a direct route; prove the actual dialog appeared.
                        String dialogState="activeRoot=none";
                        for(int i=0;i<60;i++){
                            android.view.accessibility.AccessibilityNodeInfo dialog=ui().getRootInActiveWindow();dialogState=safeWindowState(dialog);
                            if(foregroundAppRoot(dialog))for(android.view.accessibility.AccessibilityNodeInfo title:dialog.findAccessibilityNodeInfosByText("Account menu")){
                                if(appOwned(title)&&title.getWindowId()==dialog.getWindowId()&&title.isVisibleToUser()&&title.getText()!=null&&"Account menu".contentEquals(title.getText()))return;
                            }Thread.sleep(100);
                        }
                        throw new AssertionError("Real account menu title did not appear; "+dialogState);
                    }
                }
            }
            Thread.sleep(100);
        }
        throw new AssertionError("Account avatar was never a visible 48dp app-owned focused target; "+last);
    }
    /** Keep Android's own UID-targeted input guard. Prove active app window and coordinates
     * immediately before injection; never retry by switching to unrestricted shell/automation. */
    private void sendTargetedTap(int x,int y,int expectedWindowId,String operation)throws Exception{
        android.view.accessibility.AccessibilityNodeInfo root=ui().getRootInActiveWindow();
        assertTrue(operation+" active app window lost focus before injection; "+safeWindowState(root),foregroundAppRoot(root));
        android.graphics.Rect bounds=new android.graphics.Rect();root.getBoundsInScreen(bounds);
        assertEquals(operation+" expected app window",expectedWindowId,root.getWindowId());
        assertTrue(operation+" point inside active app window; "+safeWindowState(root),bounds.contains(x,y));
        long down=android.os.SystemClock.uptimeMillis();
        android.view.MotionEvent press=android.view.MotionEvent.obtain(down,down,android.view.MotionEvent.ACTION_DOWN,x,y,0);
        android.view.MotionEvent release=android.view.MotionEvent.obtain(down,down+40,android.view.MotionEvent.ACTION_UP,x,y,0);
        press.setSource(android.view.InputDevice.SOURCE_TOUCHSCREEN);release.setSource(android.view.InputDevice.SOURCE_TOUCHSCREEN);
        try{
            InstrumentationRegistry.getInstrumentation().sendPointerSync(press);
            InstrumentationRegistry.getInstrumentation().sendPointerSync(release);
        }catch(IllegalArgumentException rejected){
            throw new AssertionError(operation+" targeted input rejected (not bypassed); "+safeWindowState(ui().getRootInActiveWindow()),rejected);
        }finally{press.recycle();release.recycle();}
    }
    private boolean hasPortrait(View root){
        if(root instanceof android.widget.ImageView&&((android.widget.ImageView)root).getDrawable()!=null&&root.getParent() instanceof android.widget.FrameLayout)return true;
        if(root instanceof ViewGroup){ViewGroup g=(ViewGroup)root;for(int i=0;i<g.getChildCount();i++)if(hasPortrait(g.getChildAt(i)))return true;}
        return false;
    }
    private void checkFeedLayout(ActivityScenario<MainActivity> scenario,Fixture fixture)throws Exception{
        awaitText(scenario,"1st 100");
        scenario.onActivity(a->{
            for(String title:new String[]{"Home","Search","Messages","Trending","Saved"}){
                View button=findClickable(a.getWindow().getDecorView(),title);assertNotNull(title,button);
                android.graphics.Rect bounds=new android.graphics.Rect();assertTrue(title,button.getGlobalVisibleRect(bounds));
                assertTrue(title+" is clipped",bounds.width()>=button.getWidth()-2&&bounds.height()>=button.getHeight()-2);
                assertTrue(((TextView)button).getCompoundDrawables()[1]!=null);
            }
            assertTrue(findClickable(a.getWindow().getDecorView(),"Home").isSelected());
            assertNotNull(findClickable(a.getWindow().getDecorView(),"Account menu"));
            assertNotNull(findClickable(a.getWindow().getDecorView(),"New post"));
            assertNull(find(a.getWindow().getDecorView(),"What’s the word, eh?",true));
        });
        for(int i=0;i<60;i++){AtomicBoolean visible=new AtomicBoolean();scenario.onActivity(a->visible.set(hasPortrait(a.getWindow().getDecorView())));if(visible.get()){assertTrue(fixture.portraitRequested);return;}Thread.sleep(100);}
        fail("Synthetic profile portrait never rendered");
    }
    private void screenshot(String name)throws Exception{
        assertTrue(java.util.Arrays.asList("giver-feed","giver-alerts","giver-discovery-home","giver-cabins-directory","giver-trending-news","giver-jukebox","giver-photo-draft","giver-photo-gallery").contains(name));
        android.app.Instrumentation instrumentation=InstrumentationRegistry.getInstrumentation();
        instrumentation.waitForIdleSync();
        // Shell-owned temporary file on this isolated, synthetic emulator survives test APK uninstall.
        ParcelFileDescriptor output=instrumentation.getUiAutomation().executeShellCommand("screencap -p /data/local/tmp/"+name+".png");
        try(InputStream stream=new ParcelFileDescriptor.AutoCloseInputStream(output)){
            byte[] buffer=new byte[256];while(stream.read(buffer)!=-1){}
        }
    }
    private void scrollTo(ActivityScenario<MainActivity> scenario,String title){
        scenario.onActivity(a->{View v=findClickable(a.getWindow().getDecorView(),title);assertNotNull(title,v);
            v.requestRectangleOnScreen(new android.graphics.Rect(0,0,v.getWidth(),v.getHeight()),true);
        });
    }
    @Test public void publicShortLinksNeverResolveInViewerAndDirectEmbedsRemainOptIn()throws Exception{
        Fixture fixture=new Fixture();
        fixture.postBody="Watch https://www.facebook.com/share/v/Synthetic123/?tracking=discard";
        java.util.concurrent.atomic.AtomicInteger created=new java.util.concurrent.atomic.AtomicInteger(),released=new java.util.concurrent.atomic.AtomicInteger();
        java.util.concurrent.atomic.AtomicReference<SocialVideo> chosen=new java.util.concurrent.atomic.AtomicReference<>();
        AtomicBoolean auto=new AtomicBoolean();
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{
                a.getSharedPreferences("giver-external-video",0).edit().clear().commit();
                Field apiField=MainActivity.class.getDeclaredField("api");apiField.setAccessible(true);apiField.set(a,new GiverApi(fixture));
                Field factoryField=MainActivity.class.getDeclaredField("inlinePlayerFactory");factoryField.setAccessible(true);
                // Verify real native consent/player controls without contacting external services or fetching media.
                factoryField.set(a,(MainActivity.InlinePlayerFactory)(video,automatic,failure)->{
                    chosen.set(video);auto.set(automatic);created.incrementAndGet();
                    TextView standIn=new TextView(a);standIn.setText("Synthetic official player");
                    return new MainActivity.InlinePlayer(){
                        public View view(){return standIn;}
                        public void release(){released.incrementAndGet();if(standIn.getParent() instanceof ViewGroup)((ViewGroup)standIn.getParent()).removeView(standIn);}
                    };
                });
            }catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");
            awaitText(scenario,"Watch "+ComposeShareLinks.PLACEHOLDER);
            scenario.onActivity(a->{
                assertNull(findClickable(a.getWindow().getDecorView(),"Load Facebook video"));
                assertNull(findClickable(a.getWindow().getDecorView(),"Open original ↗"));
                assertNull(find(a.getWindow().getDecorView(),fixture.postBody,false));
            });
            assertEquals(0,fixture.legacyRequests);assertEquals(0,fixture.resolveRequests);assertEquals(0,created.get());
            fixture.postBody="Watch https://www.facebook.com/story.php?story_fbid=123&id=456";
            click(scenario,"Home");awaitText(scenario,"Load Facebook video");
            assertEquals(0,created.get());
            scrollTo(scenario,"Load Facebook video");click(scenario,"Load Facebook video");awaitText(scenario,"Synthetic official player");
            assertEquals(1,created.get());assertFalse("Manual load must not be automatic",auto.get());
            assertEquals("https://www.facebook.com/story.php?story_fbid=123&id=456",chosen.get().url);
            scenario.onActivity(a->{
                View v=find(a.getWindow().getDecorView(),"Synthetic official player",false);assertNotNull(v);
                int height=v.getLayoutParams().height;assertTrue("Bounded player height: "+height,height>0&&height<=Math.round(a.getResources().getDisplayMetrics().density*420));
                assertNotNull(findClickable(a.getWindow().getDecorView(),"Open original ↗"));
                assertNotNull(findClickable(a.getWindow().getDecorView(),"Retry player"));
            });
            scrollTo(scenario,"Close player");click(scenario,"Close player");awaitText(scenario,"Load Facebook video");assertTrue("Close releases the player",released.get()>=1);
            click(scenario,"Privacy");awaitText(scenario,"Always show Facebook and Instagram videos");click(scenario,"Always show Facebook and Instagram videos");
            click(scenario,"Home");awaitText(scenario,fixture.postBody);
            scrollTo(scenario,"Open original ↗");awaitText(scenario,"Synthetic official player");assertTrue("Provider preference should load visibly",auto.get());
            click(scenario,"Privacy");awaitText(scenario,"Always show Facebook and Instagram videos");
            // Existing Meta consent must not connect to TikTok.
            fixture.postBody="TikTok https://www.tiktok.com/@synthetic/video/1234567890123456789";
            int beforeTikTok=created.get();
            click(scenario,"Home");awaitText(scenario,"Load TikTok video");assertEquals(beforeTikTok,created.get());
            scrollTo(scenario,"Load TikTok video");click(scenario,"Load TikTok video");awaitText(scenario,"Synthetic official player");
            assertEquals("https://www.tiktok.com/@synthetic/video/1234567890123456789",chosen.get().url);assertFalse(auto.get());
            assertTrue("TikTok must never autoplay",chosen.get().frame(true).contains("autoplay=0"));
            click(scenario,"Privacy");awaitText(scenario,"Always show TikTok videos");click(scenario,"Always show TikTok videos");
            click(scenario,"Home");awaitText(scenario,fixture.postBody);scrollTo(scenario,"Open original ↗");awaitText(scenario,"Synthetic official player");
            assertTrue(auto.get());assertTrue(chosen.get().frame(true).contains("autoplay=0"));
            click(scenario,"Privacy");awaitText(scenario,"Always show Facebook and Instagram videos");
            click(scenario,"Always show Facebook and Instagram videos");click(scenario,"Always show TikTok videos");
            int before=created.get();
            fixture.postBody="Instagram https://www.instagram.com/reel/Abc123/?igsh=discard";
            click(scenario,"Home");awaitText(scenario,"Load Instagram post");assertEquals(before,created.get());
            scrollTo(scenario,"Load Instagram post");click(scenario,"Load Instagram post");awaitText(scenario,"Synthetic official player");
            assertFalse(auto.get());assertEquals("https://www.instagram.com/reel/Abc123/embed/",chosen.get().frame);
            assertEquals(0,fixture.legacyRequests);assertEquals(0,fixture.resolveRequests);
            click(scenario,"Privacy");assertTrue("Navigation releases previous players",released.get()>=3);
            scenario.onActivity(a->a.getSharedPreferences("giver-external-video",0).edit().clear().commit());
        }
    }
    private void assertDraftSubmit(ActivityScenario<MainActivity> scenario,String hint,String title,boolean enabled){
        scenario.onActivity(a->{
            View field=find(a.getWindow().getDecorView(),hint,true);assertNotNull(hint,field);
            View button=findClickable((View)field.getParent(),title);assertNotNull(title,button);
            assertEquals("Submit state for "+hint,enabled,button.isEnabled());
            assertFalse("Draft must not persist as view state",field.isSaveEnabled());
        });
    }
    private void clickInDraft(ActivityScenario<MainActivity> scenario,String hint,String title){
        scenario.onActivity(a->{
            View field=find(a.getWindow().getDecorView(),hint,true);assertNotNull(hint,field);
            View button=findClickable((View)field.getParent(),title);assertNotNull(title,button);assertTrue(button.isEnabled());assertTrue(button.performClick());
        });
    }
    @Test public void authorsConvertPrivatelyThenReviewBeforePostReplyQuoteOrEdit()throws Exception{
        Fixture fixture=new Fixture();String homeHint="What’s the word, eh?";
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{
                a.getSharedPreferences("giver-external-video",0).edit().clear().commit();
                Field apiField=MainActivity.class.getDeclaredField("api");apiField.setAccessible(true);apiField.set(a,new GiverApi(fixture));
            }catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic Canadian post");
            edit(scenario,homeHint,"https://www.facebook.com/share/p/PrivatePage123/");
            awaitText(scenario,ComposeShareLinks.WARNING);assertDraftSubmit(scenario,homeHint,"Full Send",false);
            scenario.onActivity(a->assertNull(findClickable(a.getWindow().getDecorView(),"Convert Facebook link privately")));
            assertEquals(0,fixture.resolveRequests);assertNull(fixture.submitted);
            // A supported copy still stays local until deliberate disclosure button tap.
            String body="Look (https://www.facebook.com/share/r/Synthetic123/?mibextid=discard).";
            edit(scenario,homeHint,body);awaitText(scenario,ComposeShareLinks.CONSENT);
            assertDraftSubmit(scenario,homeHint,"Full Send",false);
            assertEquals(0,fixture.resolveRequests);assertNull(fixture.submitted);
            clickInDraft(scenario,homeHint,"Convert Facebook link privately");awaitText(scenario,ComposeShareLinks.FAILURE);
            assertEquals(1,fixture.resolveRequests);assertEquals("/api/share/convert",fixture.resolvePath);assertEquals("https://www.facebook.com/share/r/Synthetic123/",fixture.requestedShort);
            awaitText(scenario,body);assertDraftSubmit(scenario,homeHint,"Full Send",false);assertNull(fixture.submitted);
            // A tracking-bearing result fails safely, too.
            fixture.resolveUrl="https://www.facebook.com/reel/123456789012345/?rdid=private";
            clickInDraft(scenario,homeHint,"Convert Facebook link privately");awaitText(scenario,ComposeShareLinks.FAILURE);assertNull(fixture.submitted);
            assertDraftSubmit(scenario,homeHint,"Full Send",false);
            fixture.resolveUrl="https://www.facebook.com/reel/123456789012345/";
            clickInDraft(scenario,homeHint,"Convert Facebook link privately");awaitText(scenario,ComposeShareLinks.READY);
            String cleaned="Look (https://www.facebook.com/reel/123456789012345/).";awaitText(scenario,cleaned);
            assertDraftSubmit(scenario,homeHint,"Full Send",true);assertNull(fixture.submitted);
            clickInDraft(scenario,homeHint,"Full Send");awaitText(scenario,"Synthetic Canadian post");
            assertEquals(cleaned,fixture.submitted.getString("body"));
            // Reply and quote use the same guard; no auto-publish after conversion.
            fixture.submitted=null;click(scenario,"Reply 0");
            edit(scenario,"Write a reply","Watch https://vm.tiktok.com/Synthetic123/?_t=discard");
            awaitText(scenario,ComposeShareLinks.CONSENT);assertDraftSubmit(scenario,"Write a reply","Full Send",false);
            fixture.resolveUrl="https://www.tiktok.com/@synthetic/video/1234567890123456789";
            clickInDraft(scenario,"Write a reply","Convert TikTok link privately");awaitText(scenario,ComposeShareLinks.READY);
            assertEquals("https://vm.tiktok.com/Synthetic123/",fixture.requestedShort);assertNull(fixture.submitted);
            clickInDraft(scenario,"Write a reply","Full Send");awaitText(scenario,"Synthetic Canadian post");
            assertEquals(POST,fixture.submitted.getString("replyToId"));assertEquals("Watch "+fixture.resolveUrl,fixture.submitted.getString("body"));
            fixture.submitted=null;click(scenario,"Quote");
            edit(scenario,"Quote post","https://www.instagram.com/share/reel/Synthetic123/");
            awaitText(scenario,ComposeShareLinks.WARNING);assertDraftSubmit(scenario,"Quote post","Full Send",false);
            scenario.onActivity(a->assertNull(findClickable(a.getWindow().getDecorView(),"Convert Instagram link privately")));
            edit(scenario,"Quote post","https://facebook.com/some-page/posts/public?rdid=discard&id=42");
            assertDraftSubmit(scenario,"Quote post","Full Send",true);assertNull(fixture.submitted);
            clickInDraft(scenario,"Quote post","Full Send");awaitText(scenario,"Synthetic Canadian post");
            assertEquals(POST,fixture.submitted.getString("quoteOfId"));assertEquals("https://facebook.com/some-page/posts/public?id=42",fixture.submitted.getString("body"));
            // Editing follows the same explicit author-only contract, retaining the original five-minute limit.
            click(scenario,"My profile");click(scenario,"More post actions");awaitText(scenario,"Edit post");click(scenario,"Edit post");
            edit(scenario,"Edit post text","https://fb.watch/Synthetic123/?rdid=discard");
            awaitText(scenario,ComposeShareLinks.CONSENT);assertDraftSubmit(scenario,"Edit post text","Save changes",false);
            fixture.resolveUrl="https://www.facebook.com/reel/987654321012345/";
            clickInDraft(scenario,"Edit post text","Convert Facebook link privately");awaitText(scenario,ComposeShareLinks.READY);
            assertEquals("My own post",fixture.ownBody);assertDraftSubmit(scenario,"Edit post text","Save changes",true);
            clickInDraft(scenario,"Edit post text","Save changes");awaitText(scenario,fixture.resolveUrl);
            assertEquals(fixture.resolveUrl,fixture.ownBody);assertEquals(0,fixture.legacyRequests);
        }
    }
    @Test public void oldHiddenLinkRepairIsAuthorOnlyAndRequiresSeparateConfirmation()throws Exception{
        Fixture fixture=new Fixture();
        fixture.postBody="Other post "+ComposeShareLinks.PLACEHOLDER;
        fixture.ownBody="Older post "+ComposeShareLinks.PLACEHOLDER;
        fixture.ownDeadline=java.time.Instant.now().minusSeconds(3600).toString();
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field apiField=MainActivity.class.getDeclaredField("api");apiField.setAccessible(true);apiField.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");
            awaitText(scenario,fixture.postBody);
            scenario.onActivity(a->assertNull(findClickable(a.getWindow().getDecorView(),"Repair hidden link privately")));
            assertEquals(0,fixture.repairPreviews);assertEquals(0,fixture.repairConfirms);
            click(scenario,"My profile");awaitText(scenario,"Repair hidden link privately");click(scenario,"More post actions");
            scenario.onActivity(a->assertNull("Normal five-minute edit remains expired",findClickable(a.getWindow().getDecorView(),"Edit post")));
            assertEquals(0,fixture.repairPreviews);
            fixture.repairUrl="https://www.facebook.com/reel/12345/?rdid=private";
            click(scenario,"Repair hidden link privately");awaitText(scenario,ComposeShareLinks.FAILURE);
            assertEquals(1,fixture.repairPreviews);assertEquals(0,fixture.repairConfirms);
            scenario.onActivity(a->assertNull(findClickable(a.getWindow().getDecorView(),"Confirm link repair")));
            fixture.repairUrl="https://www.facebook.com/reel/12345/";
            click(scenario,"Repair hidden link privately");awaitText(scenario,"Verified public address: "+fixture.repairUrl);
            assertEquals("Older post "+ComposeShareLinks.PLACEHOLDER,fixture.ownBody);assertEquals(0,fixture.repairConfirms);
            click(scenario,"Cancel repair");awaitText(scenario,"Repair hidden link privately");click(scenario,"More post actions");
            scenario.onActivity(a->assertNull(findClickable(a.getWindow().getDecorView(),"Confirm link repair")));
            assertEquals(0,fixture.repairConfirms);
            click(scenario,"Repair hidden link privately");awaitText(scenario,"Verified public address: "+fixture.repairUrl);
            fixture.repairConflictOnce=true;click(scenario,"Confirm link repair");awaitText(scenario,"This post changed or the repair expired. Review it and try again.");
            assertEquals(1,fixture.repairConfirms);assertEquals("Older post "+ComposeShareLinks.PLACEHOLDER,fixture.ownBody);
            click(scenario,"Repair hidden link privately");awaitText(scenario,"Verified public address: "+fixture.repairUrl);
            assertEquals(1,fixture.repairConfirms);click(scenario,"Confirm link repair");awaitText(scenario,"Older post "+fixture.repairUrl);
            assertEquals(4,fixture.repairPreviews);assertEquals(2,fixture.repairConfirms);
            assertEquals(0,fixture.legacyRequests);assertEquals(0,fixture.resolveRequests);assertNull(fixture.submitted);
            scenario.onActivity(a->assertNull(findClickable(a.getWindow().getDecorView(),"Repair hidden link privately")));
        }
    }
    private android.widget.ScrollView scrollOf(MainActivity a){
        try{Field field=MainActivity.class.getDeclaredField("scroll");field.setAccessible(true);return (android.widget.ScrollView)field.get(a);}
        catch(Exception e){throw new AssertionError(e);}
    }
    private View postView(MainActivity a,String id){return a.getWindow().getDecorView().findViewWithTag("post:"+id);}
    private int postOffset(MainActivity a,String id){
        View v=postView(a,id);assertNotNull("Post "+id,v);
        int[] point=new int[2],viewport=new int[2];v.getLocationOnScreen(point);scrollOf(a).getLocationOnScreen(viewport);return point[1]-viewport[1];
    }
    private void collectPostViews(View root,java.util.ArrayList<View> posts){
        if(root.getTag() instanceof String&&((String)root.getTag()).startsWith("post:"))posts.add(root);
        if(root instanceof ViewGroup){ViewGroup group=(ViewGroup)root;for(int i=0;i<group.getChildCount();i++)collectPostViews(group.getChildAt(i),posts);}
    }
    private String firstVisiblePost(MainActivity a){
        android.widget.ScrollView scroll=scrollOf(a);int[] viewport=new int[2],point=new int[2];scroll.getLocationOnScreen(viewport);
        java.util.ArrayList<View> posts=new java.util.ArrayList<>();collectPostViews(a.getWindow().getDecorView(),posts);
        String id=null;int best=Integer.MAX_VALUE;
        for(View v:posts)if(v.isShown()&&v.getHeight()>0){v.getLocationOnScreen(point);
            if(point[1]+v.getHeight()>viewport[1]&&point[1]<viewport[1]+scroll.getHeight()&&point[1]<best){best=point[1];id=((String)v.getTag()).substring(5);}
        }
        return id;
    }
    private void awaitPostControl(ActivityScenario<MainActivity> scenario,String id,String title)throws Exception{
        for(int i=0;i<80;i++){
            AtomicBoolean found=new AtomicBoolean();
            scenario.onActivity(a->{View post=postView(a,id);found.set(idle(a)&&post!=null&&findClickable(post,title)!=null);});
            if(found.get())return;Thread.sleep(100);
        }
        fail("Post control never displayed: "+title);
    }
    private void clickPostControl(ActivityScenario<MainActivity> scenario,String id,String title){
        scenario.onActivity(a->{View post=postView(a,id);assertNotNull(id,post);View action=findClickable(post,title);
            if(action==null){View more=findClickable(post,"More post actions");assertNotNull(more);assertTrue(more.performClick());action=findClickable(post,title);}
            assertNotNull(title,action);assertTrue(title,action.performClick());});
    }
    private void awaitStableAnchor(ActivityScenario<MainActivity> scenario,String id,int expectedOffset)throws Exception{
        java.util.concurrent.atomic.AtomicReference<String> diagnostic=new java.util.concurrent.atomic.AtomicReference<>("");
        for(int i=0;i<100;i++){
            AtomicBoolean stable=new AtomicBoolean();
            scenario.onActivity(a->{View post=postView(a,id);String first=firstVisiblePost(a);int y=scrollOf(a).getScrollY();
                int offset=post==null?Integer.MAX_VALUE:postOffset(a,id);
                diagnostic.set("first="+first+" offset="+offset+" expected="+expectedOffset+" scrollY="+y);
                stable.set(idle(a)&&id.equals(first)&&y>0&&Math.abs((long)offset-expectedOffset)<=2);
            });
            if(stable.get())return;Thread.sleep(100);
        }
        fail("Mutation lost visible post anchor: "+diagnostic.get());
    }
    @Test public void feedMutationsRestoreNonzeroVisiblePostAnchorAndIntentionalNavigationStartsTop()throws Exception{
        Fixture fixture=new Fixture();fixture.multiFeed=true;
        String anchor=multiId(6);
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field apiField=MainActivity.class.getDeclaredField("api");apiField.setAccessible(true);apiField.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic feed card 10");
            java.util.concurrent.atomic.AtomicInteger expected=new java.util.concurrent.atomic.AtomicInteger();
            scenario.onActivity(a->{
                android.widget.ScrollView scroll=scrollOf(a);View v=postView(a,anchor);assertNotNull(v);assertTrue(v.getHeight()>0);
                int desired=scroll.getScrollY()+postOffset(a,anchor)+Math.round(24*a.getResources().getDisplayMetrics().density);
                scroll.scrollTo(0,desired);assertTrue("Must actually scroll away from top",scroll.getScrollY()>0);
                assertEquals(anchor,firstVisiblePost(a));expected.set(postOffset(a,anchor));assertTrue(expected.get()<0);
            });
            awaitStableAnchor(scenario,anchor,expected.get());
            // Refetch must remove the earlier hidden/deleted/blocked posts but keep the same visible anchor.
            fixture.dropEarlier=true;
            clickPostControl(scenario,anchor,"👍 0");awaitPostControl(scenario,anchor,"👍 1");awaitStableAnchor(scenario,anchor,expected.get());
            scenario.onActivity(a->{
                for(int i:new int[]{2,3,4})assertNull("Must not keep an unauthorized or removed card "+i,postView(a,multiId(i)));
            });
            clickPostControl(scenario,anchor,"↻ Repost");awaitPostControl(scenario,anchor,"↻ Undo");awaitStableAnchor(scenario,anchor,expected.get());
            clickPostControl(scenario,anchor,"Save");awaitPostControl(scenario,anchor,"Saved");awaitStableAnchor(scenario,anchor,expected.get());
            clickPostControl(scenario,anchor,"Reply 0");edit(scenario,"Write a reply","A synthetic reply");
            scenario.onActivity(a->{assertEquals(anchor,firstVisiblePost(a));expected.set(postOffset(a,anchor));});
            clickInDraft(scenario,"Write a reply","Full Send");awaitPostControl(scenario,anchor,"Reply 1");awaitStableAnchor(scenario,anchor,expected.get());
            assertEquals(anchor,fixture.submitted.getString("replyToId"));
            int reads=fixture.feedRequests;fixture.failNextReaction=true;
            clickPostControl(scenario,anchor,"👍 1");awaitText(scenario,"Synthetic retry");awaitStableAnchor(scenario,anchor,expected.get());assertEquals("Failure must not rebuild feed",reads,fixture.feedRequests);
            click(scenario,"Home");awaitText(scenario,"Synthetic feed card 10");
            scenario.onActivity(a->{assertEquals("Intentional Home navigation starts top",0,scrollOf(a).getScrollY());assertNull(postView(a,multiId(2)));assertNull(postView(a,multiId(3)));assertNull(postView(a,multiId(4)));});
            click(scenario,"Following");awaitText(scenario,"Synthetic feed card 10");
            assertEquals("following",fixture.lastFeedTab);
            scenario.onActivity(a->{
                android.widget.ScrollView scroll=scrollOf(a);View row=postView(a,anchor);assertNotNull(row);
                scroll.scrollTo(0,scroll.getScrollY()+postOffset(a,anchor)+Math.round(24*a.getResources().getDisplayMetrics().density));
                assertEquals(anchor,firstVisiblePost(a));expected.set(postOffset(a,anchor));assertTrue(expected.get()<0);
            });
            awaitStableAnchor(scenario,anchor,expected.get());
            int beforeThread=fixture.feedRequests;
            clickPostControl(scenario,anchor,"Open");awaitText(scenario,"Replies");
            scenario.onActivity(a->a.getOnBackPressedDispatcher().onBackPressed());
            awaitStableAnchor(scenario,anchor,expected.get());
            assertTrue("Thread Back must refetch",fixture.feedRequests>beforeThread);
            assertEquals("following",fixture.lastFeedTab);
            scenario.onActivity(a->assertNull("Freshly omitted row must not be resurrected",postView(a,multiId(5))));
            clickPostControl(scenario,anchor,"Open");awaitText(scenario,"Replies");
            click(scenario,"Home");awaitStableAnchor(scenario,anchor,expected.get());
            assertEquals("following",fixture.lastFeedTab);
            click(scenario,"Home");awaitText(scenario,"Synthetic feed card 10");
            scenario.onActivity(a->assertEquals("Return anchor is consumed; deliberate Home still starts at top",0,scrollOf(a).getScrollY()));
        }
    }
    private android.view.accessibility.AccessibilityNodeInfo reactionOption(String text)throws Exception{
        String last="activeRoot=none";
        for(int i=0;i<60;i++){
            android.view.accessibility.AccessibilityNodeInfo root=ui().getRootInActiveWindow();last=safeWindowState(root);
            if(foregroundAppRoot(root))for(android.view.accessibility.AccessibilityNodeInfo node:root.findAccessibilityNodeInfosByText(text))
                if(appOwned(node)&&node.getWindowId()==root.getWindowId()&&node.isVisibleToUser()&&text.contentEquals(node.getText()==null?"":node.getText()))return node;
            Thread.sleep(100);
        }
        throw new AssertionError("Missing accessible reaction menu option: "+text+"; "+last);
    }
    private void chooseReactionOption(String name)throws Exception{
        android.view.accessibility.AccessibilityNodeInfo node=reactionOption(name);
        android.graphics.Rect bounds=new android.graphics.Rect();node.getBoundsInScreen(bounds);
        assertTrue("Reaction item must be visible and tappable: "+name,appOwned(node)&&node.isVisibleToUser()&&!bounds.isEmpty());
        sendTargetedTap(bounds.centerX(),bounds.centerY(),node.getWindowId(),"Reaction picker");
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();
    }
    private void longPressReaction(ActivityScenario<MainActivity> scenario,String id,String title){
        scenario.onActivity(a->{View action=findClickable(postView(a,id),title);assertNotNull(action);assertTrue(action.performLongClick());});
    }
    @Test public void expandedReactionsMenuPersistsChoicesAndKeepsUnknownTotals()throws Exception{
        Fixture fixture=new Fixture();fixture.multiFeed=true;fixture.reactionFixture=true;
        String target=multiId(6);
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field apiField=MainActivity.class.getDeclaredField("api");apiField.setAccessible(true);apiField.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic feed card 10");
            awaitPostControl(scenario,target,"👍 10");awaitPostControl(scenario,multiId(7),"• 4");awaitPostControl(scenario,multiId(8),"👍 3");
            scenario.onActivity(a->{View v=findClickable(postView(a,target),"👍 10");assertTrue(v.getContentDescription().toString().contains("10 total reactions"));assertTrue(v.isLongClickable());});
            longPressReaction(scenario,target,"👍 10");
            for(String title:new String[]{"👍 Like","❤️ Love","😂 Laugh","😮 Wow","😢 Sad","🙌 Cheer","😡 Angry","💀 Skull"})reactionOption(title+" · 0");
            chooseReactionOption("😡 Angry · 0");awaitPostControl(scenario,target,"😡 11");assertEquals("angry",fixture.kinds.get(target));
            longPressReaction(scenario,target,"😡 11");reactionOption("😡 Angry · 1 (selected)");chooseReactionOption("💀 Skull · 0");
            awaitPostControl(scenario,target,"💀 11");assertEquals("skull",fixture.kinds.get(target));
            click(scenario,"Home");awaitPostControl(scenario,target,"💀 11");longPressReaction(scenario,target,"💀 11");chooseReactionOption("💀 Skull · 1 (selected)");
            awaitPostControl(scenario,target,"👍 10");assertFalse(fixture.kinds.containsKey(target));
            longPressReaction(scenario,target,"👍 10");chooseReactionOption("❤️ Love · 0");awaitPostControl(scenario,target,"❤️ 11");assertEquals("love",fixture.kinds.get(target));
            clickPostControl(scenario,multiId(7),"• 4");awaitPostControl(scenario,multiId(7),"👍 4");
            longPressReaction(scenario,multiId(8),"👍 3");chooseReactionOption("😡 Angry");awaitText(scenario,"Unknown reaction.");awaitPostControl(scenario,multiId(8),"👍 3");
        }
    }
    private void deliverPhotoPickerResult(ActivityScenario<MainActivity> scenario, android.net.Uri uri){
        scenario.onActivity(a->{try{
            // Synthetic result at the same ActivityResult callback as the device picker; no real account or photo.
            Field editor=MainActivity.class.getDeclaredField("profileEditor");editor.setAccessible(true);
            Field picker=MainActivity.class.getDeclaredField("photoPickerTarget");picker.setAccessible(true);picker.set(a,editor.get(a));
            java.lang.reflect.Method callback=MainActivity.class.getDeclaredMethod("onProfilePhotoPicked",android.net.Uri.class);
            callback.setAccessible(true);callback.invoke(a,uri);
        }catch(Exception e){throw new AssertionError(e);}});
    }
    @Test public void ownProfileEditorSavesTextAndSelectedPhotoWithRetry()throws Exception{
        Fixture fixture=new Fixture();
        android.content.Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        android.net.Uri selected=null;java.io.File original=null;
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic Canadian post");
            click(scenario,"View profile of Test actor @testactor");awaitText(scenario,"@testactor");
            scenario.onActivity(a->assertNull(findClickable(a.getWindow().getDecorView(),"Edit Profile")));
            click(scenario,"Home");awaitText(scenario,"Synthetic Canadian post");click(scenario,"My profile");awaitText(scenario,"Edit Profile");click(scenario,"Edit Profile");awaitText(scenario,"Choose photo");
            edit(scenario,"Display name","Updated viewer");edit(scenario,"Bio","New bio");edit(scenario,"Location (optional)","Belleville, ON");
            deliverPhotoPickerResult(scenario,null);assertNull(fixture.uploaded);
            // An original synthetic JPEG contains fake GPS and artist tags; output must not contain them.
            original=java.io.File.createTempFile("synthetic-avatar-",".jpg",context.getCacheDir());
            android.graphics.Bitmap sample=android.graphics.Bitmap.createBitmap(1500,1100,android.graphics.Bitmap.Config.ARGB_8888);
            sample.eraseColor(0xff167c9e);try(java.io.FileOutputStream out=new java.io.FileOutputStream(original)){assertTrue(sample.compress(android.graphics.Bitmap.CompressFormat.JPEG,95,out));}finally{sample.recycle();}
            android.media.ExifInterface before=new android.media.ExifInterface(original.getAbsolutePath());
            before.setAttribute(android.media.ExifInterface.TAG_GPS_LATITUDE,"12/1,0/1,0/1");
            before.setAttribute(android.media.ExifInterface.TAG_GPS_LATITUDE_REF,"N");
            before.setAttribute(android.media.ExifInterface.TAG_GPS_LONGITUDE,"34/1,0/1,0/1");
            before.setAttribute(android.media.ExifInterface.TAG_GPS_LONGITUDE_REF,"E");
            before.setAttribute(android.media.ExifInterface.TAG_ARTIST,"Synthetic fixture");before.saveAttributes();
            assertNotNull(new android.media.ExifInterface(original.getAbsolutePath()).getAttribute(android.media.ExifInterface.TAG_GPS_LATITUDE));
            android.content.ContentValues values=new android.content.ContentValues();
            values.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME,"giver-synthetic-avatar-"+System.nanoTime()+".jpg");
            values.put(android.provider.MediaStore.Images.Media.MIME_TYPE,"image/jpeg");
            selected=context.getContentResolver().insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI,values);assertNotNull(selected);
            try(java.io.InputStream in=new java.io.FileInputStream(original);java.io.OutputStream out=context.getContentResolver().openOutputStream(selected)){
                assertNotNull(out);byte[] buffer=new byte[8192];int n;while((n=in.read(buffer))!=-1)out.write(buffer,0,n);
            }
            deliverPhotoPickerResult(scenario,selected);awaitText(scenario,"Photo preview ready. Tap Save photo.");
            assertNull(fixture.uploaded);
            fixture.failPhotoOnce=true;click(scenario,"Save photo");awaitText(scenario,"Try again shortly.");
            assertNull(fixture.uploaded);click(scenario,"Save photo");awaitText(scenario,"Profile picture saved.");assertNotNull(fixture.uploaded);
            click(scenario,"Save changes");awaitText(scenario,"Updated viewer");awaitText(scenario,"New bio");awaitText(scenario,"Belleville, ON");
            assertEquals("Updated viewer",fixture.name);assertEquals("New bio",fixture.bio);assertEquals("Belleville, ON",fixture.province);
            assertEquals(ORIGINAL,fixture.avatarId);
        }finally{if(selected!=null)context.getContentResolver().delete(selected,null,null);if(original!=null)original.delete();}
    }

    @Test public void nativeCabinsNewsAndJukeboxUseServerRoutesWithoutMediaFetch()throws Exception{
        Fixture fixture=new Fixture();fixture.parityFixture=true;
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic Canadian post");
            for(String title:new String[]{"Cabins","Trending News","Jukebox"}){scrollTo(scenario,title);InstrumentationRegistry.getInstrumentation().waitForIdleSync();scenario.onActivity(a->{
                View v=findClickable(a.getWindow().getDecorView(),title);assertNotNull(title,v);
                android.graphics.Rect bounds=new android.graphics.Rect();assertTrue(title+" is hidden",v.getGlobalVisibleRect(bounds));assertTrue(title+" is clipped",bounds.width()>=v.getWidth()-2&&bounds.height()>=v.getHeight()-2);
            });}scrollTo(scenario,"Anywhere");screenshot("giver-discovery-home");
            scrollTo(scenario,"Cabins");click(scenario,"Cabins");awaitText(scenario,"🛖 Books");
            scenario.onActivity(a->{
                for(String name:new String[]{"Hockey","Canadian Politics","Gaming","Cooking","Local News","Music","Cinema","Books"})assertNotNull(findClickable(a.getWindow().getDecorView(),"🛖 "+name));
                assertNull(findClickable(a.getWindow().getDecorView(),"🛖 Unsafe Cabin"));
            });
            screenshot("giver-cabins-directory");click(scenario,"🛖 Books");awaitText(scenario,"Synthetic books discussion");
            scenario.onActivity(a->{assertNull(find(a.getWindow().getDecorView(),"Start a conversation",true));assertNull(find(a.getWindow().getDecorView(),"Unrelated cabin must not appear",false));assertNull(find(a.getWindow().getDecorView(),"Hidden cabin post must not appear",false));});
            click(scenario,"Join Cabin");awaitText(scenario,"Leave Cabin");assertTrue(fixture.booksJoined);
            edit(scenario,"Start a conversation","Synthetic new Books post");clickInDraft(scenario,"Start a conversation","Full Send");awaitText(scenario,"Synthetic new Books post");
            assertEquals("Synthetic new Books post",fixture.cabinSubmitted.getString("body"));assertNull(fixture.submitted);
            click(scenario,"Leave Cabin");awaitText(scenario,"Join Cabin");assertFalse(fixture.booksJoined);
            scenario.onActivity(a->assertNull(find(a.getWindow().getDecorView(),"Start a conversation",true)));
            click(scenario,"Home");awaitText(scenario,"Synthetic Canadian post");
            scenario.onActivity(a->assertNull(find(a.getWindow().getDecorView(),"Synthetic new Books post",false)));
            click(scenario,"Trending News");awaitText(scenario,"Synthetic Canada headline");screenshot("giver-trending-news");
            scenario.onActivity(a->assertNull(find(a.getWindow().getDecorView(),"Unsafe publisher must not appear",false)));
            click(scenario,"🌎 World");awaitText(scenario,"Synthetic world headline");assertEquals(2,fixture.newsReads);
            scenario.onActivity(a->assertNull(find(a.getWindow().getDecorView(),"Synthetic Canada headline",false)));
            click(scenario,"Home");awaitText(scenario,"Synthetic Canadian post");click(scenario,"Jukebox");awaitText(scenario,"Synthetic track 6");
            awaitText(scenario,"Featured now");awaitText(scenario,"Up next");awaitText(scenario,"Recently featured");screenshot("giver-jukebox");
            scenario.onActivity(a->{
                assertNotNull(findClickable(a.getWindow().getDecorView(),"Listen on Spotify ↗"));
                assertNotNull(findClickable(a.getWindow().getDecorView(),"Listen on Apple Music ↗"));
                assertNotNull(findClickable(a.getWindow().getDecorView(),"Listen on Bandcamp ↗"));
                assertNull(find(a.getWindow().getDecorView(),"Synthetic track 9",false));assertNull(find(a.getWindow().getDecorView(),"Synthetic track 10",false));
                assertNull(find(a.getWindow().getDecorView(),"Song title",true));
            });
            click(scenario,"Join Music Cabin to add a song");awaitText(scenario,"Add to queue");assertTrue(fixture.musicJoined);
            edit(scenario,"Song title","Synthetic title");edit(scenario,"Artist or band","Synthetic artist");edit(scenario,"Official music link","https://open.spotify.com/track/0123456789012345678901?si=discard");
            edit(scenario,"Why this song?","Synthetic comment");click(scenario,"Add to queue");awaitText(scenario,"Add to queue");
            assertNotNull(fixture.queuedSong);assertEquals("Synthetic title",fixture.queuedSong.getString("title"));assertEquals("Synthetic comment",fixture.queuedSong.getString("comment"));
            scenario.onActivity(a->assertEquals("",((EditText)find(a.getWindow().getDecorView(),"Song title",true)).getText().toString()));
            click(scenario,"Home");awaitText(scenario,"Synthetic Canadian post");assertTrue(fixture.jukeboxReads>=3);assertEquals(0,fixture.legacyRequests);
        }
    }

    private void clickDialogText(String text)throws Exception{
        String last="activeRoot=none";
        for(int i=0;i<60;i++){
            android.view.accessibility.AccessibilityNodeInfo root=ui().getRootInActiveWindow();last=safeWindowState(root);
            if(foregroundAppRoot(root))for(android.view.accessibility.AccessibilityNodeInfo node:root.findAccessibilityNodeInfosByText(text)){
                if(appOwned(node)&&node.getWindowId()==root.getWindowId()&&node.isVisibleToUser()&&node.getText()!=null&&text.equalsIgnoreCase(node.getText().toString())){
                    android.view.accessibility.AccessibilityNodeInfo target=node;
                    while(target!=null&&appOwned(target)&&target.getWindowId()==root.getWindowId()&&!target.isClickable())target=target.getParent();
                    if(target!=null&&appOwned(target)&&target.getWindowId()==root.getWindowId()&&target.isVisibleToUser()&&target.isClickable()&&target.performAction(android.view.accessibility.AccessibilityNodeInfo.ACTION_CLICK))return;
                }
            }
            Thread.sleep(100);
        }
        fail("Dialog option unavailable in foreground Giv’er window: "+text+"; "+last);
    }
    @Test public void accountPrivacyFollowRequestsKeywordsAndProfileSafetyStayServerScoped()throws Exception{
        Fixture fixture=new Fixture();
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic Canadian post");
            click(scenario,"Privacy");awaitText(scenario,"Save privacy settings");
            click(scenario,"Visibility: Approved followers only");click(scenario,"Hide your Crew and Crowd lists");click(scenario,"Opt out of public search indexing");
            click(scenario,"Mentions: People I follow");click(scenario,"Replies: Mentioned only");click(scenario,"Messages: Off");
            assertNull(fixture.privacySubmitted);click(scenario,"Save privacy settings");awaitText(scenario,"Save privacy settings");
            assertEquals("approved",fixture.vis);assertTrue(fixture.hideLists);assertFalse(fixture.indexable);assertEquals("following",fixture.mentionPolicy);assertEquals("mentioned",fixture.replyPolicy);assertEquals("off",fixture.dmPolicy);
            scenario.onActivity(a->{for(String title:new String[]{"Visibility: Approved followers only","Hide your Crew and Crowd lists","Opt out of public search indexing","Mentions: People I follow","Replies: Mentioned only","Messages: Off"})
                assertTrue(title,((android.widget.CompoundButton)findClickable(a.getWindow().getDecorView(),title)).isChecked());});
            click(scenario,"Follow requests");awaitText(scenario,"Approve @pendingone");
            scenario.onActivity(a->assertNull(find(a.getWindow().getDecorView(),"Unsafe request @../bad",false)));
            click(scenario,"Approve @pendingone");awaitText(scenario,"Deny @pendingtwo");assertFalse(fixture.request1);
            click(scenario,"Deny @pendingtwo");awaitText(scenario,"No pending follow requests.");assertFalse(fixture.request2);
            click(scenario,"← Privacy");awaitText(scenario,"Muted keywords");click(scenario,"Muted keywords");awaitText(scenario,"No muted phrases.");
            edit(scenario,"Word or phrase","synthetic phrase");click(scenario,"Mute phrase");awaitText(scenario,"Remove synthetic phrase");assertTrue(fixture.keywordMuted);
            click(scenario,"Remove synthetic phrase");awaitText(scenario,"No muted phrases.");assertFalse(fixture.keywordMuted);
            click(scenario,"Home");awaitText(scenario,"Synthetic Canadian post");click(scenario,"View profile of Test actor @testactor");awaitText(scenario,"Crew and Crowd lists are hidden.");
            scenario.onActivity(a->{assertNull(findClickable(a.getWindow().getDecorView(),"Crew 0"));assertNull(findClickable(a.getWindow().getDecorView(),"Crowd 0"));assertNotNull(findClickable(a.getWindow().getDecorView(),"Report"));});
            click(scenario,"Mute");awaitText(scenario,"Unmute");assertTrue(fixture.muted);
            scenario.onActivity(a->assertNull(findClickable(a.getWindow().getDecorView(),"◎ Radar")));
            click(scenario,"Unmute");awaitText(scenario,"Mute");assertFalse(fixture.muted);
            click(scenario,"Report");clickDialogText("Doxxing");clickDialogText("Submit report");awaitText(scenario,"Report submitted.");assertEquals("profile",fixture.reported.getString("targetType"));assertEquals("testactor",fixture.reported.getString("handle"));
            click(scenario,"Hard block");assertFalse(fixture.blocked);clickDialogText("Confirm");awaitText(scenario,"No posts here yet.");assertTrue(fixture.blocked);
            scenario.onActivity(a->{assertNull(findClickable(a.getWindow().getDecorView(),"Unblock"));assertNull(find(a.getWindow().getDecorView(),"Synthetic Canadian post",false));});
        }
    }
    @Test public void structuredPiiConfirmationAppliesToExactDraftAndEveryPostKind()throws Exception{
        Fixture fixture=new Fixture();fixture.piiMode=true;fixture.parityFixture=true;
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic Canadian post");
            String confirm="I confirm publishing this exact draft containing possible personal information";
            edit(scenario,"What’s the word, eh?","Synthetic address one");clickInDraft(scenario,"What’s the word, eh?","Full Send");awaitText(scenario,confirm);assertNull(fixture.submitted);
            click(scenario,confirm);edit(scenario,"What’s the word, eh?","Synthetic address two");scenario.onActivity(a->assertNull(findClickable(a.getWindow().getDecorView(),confirm)));
            clickInDraft(scenario,"What’s the word, eh?","Full Send");awaitText(scenario,confirm);assertNull(fixture.submitted);
            click(scenario,confirm);clickInDraft(scenario,"What’s the word, eh?","Full Send");awaitText(scenario,"Synthetic Canadian post");
            assertTrue(fixture.submitted.getBoolean("confirmPii"));assertEquals("Synthetic address two",fixture.submitted.getString("body"));
            click(scenario,"Reply 0");edit(scenario,"Write a reply","Synthetic address reply");clickInDraft(scenario,"Write a reply","Full Send");awaitText(scenario,confirm);
            click(scenario,confirm);clickInDraft(scenario,"Write a reply","Full Send");awaitText(scenario,"Synthetic Canadian post");
            assertEquals(POST,fixture.submitted.getString("replyToId"));assertTrue(fixture.submitted.getBoolean("confirmPii"));
            click(scenario,"Quote");edit(scenario,"Quote post","Synthetic address quote");clickInDraft(scenario,"Quote post","Full Send");awaitText(scenario,confirm);
            click(scenario,confirm);int before=fixture.publishAttempts;
            edit(scenario,"Quote post","Synthetic address quote https://www.facebook.com/share/r/Synthetic123/");
            scenario.onActivity(a->{assertNull(findClickable(a.getWindow().getDecorView(),confirm));View draft=find(a.getWindow().getDecorView(),"Quote post",true);View button=findClickable((View)draft.getParent(),"Full Send");assertFalse(button.isEnabled());});
            assertEquals(before,fixture.publishAttempts);edit(scenario,"Quote post","Synthetic address clean quote");
            clickInDraft(scenario,"Quote post","Full Send");awaitText(scenario,confirm);click(scenario,confirm);clickInDraft(scenario,"Quote post","Full Send");awaitText(scenario,"Synthetic Canadian post");
            assertEquals(POST,fixture.submitted.getString("quoteOfId"));assertTrue(fixture.submitted.getBoolean("confirmPii"));assertEquals("Synthetic address clean quote",fixture.submitted.getString("body"));
            click(scenario,"Cabins");awaitText(scenario,"🛖 Books");click(scenario,"🛖 Books");awaitText(scenario,"Join Cabin");click(scenario,"Join Cabin");awaitText(scenario,"Leave Cabin");
            edit(scenario,"Start a conversation","Synthetic address cabin");clickInDraft(scenario,"Start a conversation","Full Send");awaitText(scenario,confirm);assertNull(fixture.cabinSubmitted);
            click(scenario,confirm);clickInDraft(scenario,"Start a conversation","Full Send");awaitText(scenario,"Synthetic address cabin");assertTrue(fixture.cabinSubmitted.getBoolean("confirmPii"));
        }
    }
    @Test public void eightReactionChoicesPreserveScrolledPostAndAllowUndo()throws Exception{
        Fixture fixture=new Fixture();fixture.multiFeed=true;String anchor=multiId(6);
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic feed card 10");
            java.util.concurrent.atomic.AtomicInteger expected=new java.util.concurrent.atomic.AtomicInteger();
            scenario.onActivity(a->{android.widget.ScrollView scroll=scrollOf(a);scroll.scrollTo(0,scroll.getScrollY()+postOffset(a,anchor)+Math.round(24*a.getResources().getDisplayMetrics().density));
                assertTrue(scroll.getScrollY()>0);assertEquals(anchor,firstVisiblePost(a));expected.set(postOffset(a,anchor));});
            awaitStableAnchor(scenario,anchor,expected.get());
            String[] values={"like","love","laugh","wow","sad","cheer","angry","skull"},labels={"Like","Love","Laugh","Wow","Sad","Cheer","Angry","Skull"},emoji={"👍","❤️","😂","😮","😢","🙌","😡","💀"};
            for(int i=0;i<values.length;i++){
                clickPostControl(scenario,anchor,"Reactions ▾");clickDialogText(emoji[i]+" "+labels[i]+" · 0");
                awaitPostControl(scenario,anchor,emoji[i]+" 1");awaitStableAnchor(scenario,anchor,expected.get());assertEquals(values[i],fixture.kinds.get(anchor));
            }
            clickPostControl(scenario,anchor,"Reactions ▾");clickDialogText("💀 Skull · 1 (selected)");awaitPostControl(scenario,anchor,"👍 0");awaitStableAnchor(scenario,anchor,expected.get());assertNull(fixture.kinds.get(anchor));
        }
    }

    private void deliverPostPickerResult(ActivityScenario<MainActivity> scenario,java.util.List<android.net.Uri> uris){
        scenario.onActivity(a->{try{
            if(find(a.getWindow().getDecorView(),"What’s the word, eh?",true)==null){View plus=findClickable(a.getWindow().getDecorView(),"New post");assertNotNull(plus);assertTrue(plus.performClick());}
            Field drafts=MainActivity.class.getDeclaredField("photoDrafts");drafts.setAccessible(true);
            java.util.List<?> all=(java.util.List<?>)drafts.get(a);assertFalse(all.isEmpty());
            Field f=MainActivity.class.getDeclaredField("postPhotoPickerTarget");f.setAccessible(true);f.set(a,all.get(0));
            java.lang.reflect.Method callback=MainActivity.class.getDeclaredMethod("onPostPhotosPicked",java.util.List.class);callback.setAccessible(true);callback.invoke(a,uris);
        }catch(Exception e){throw new AssertionError(e);}});
    }
    private static byte[] syntheticGIF(){return java.util.Base64.getDecoder().decode("R0lGODlhEAAQAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAKAAAACwAAAAAEAAQAAAIHQABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFgQEBACH5BAEoAAEALAAAAAAQABAAgQAA/wAAAAAAAAAAAAgdAAEIHEiwoMGDCBMqXMiwocOHECNKnEixosWBAQEAOw==");}
    private static byte[] syntheticAnimatedWebP(){return java.util.Base64.getDecoder().decode("UklGRsQAAABXRUJQVlA4WAoAAAACAAAADwAADwAAQU5JTQYAAAAAAAAAAABBTk1GSgAAAAAAAAAAAA8AAA8AAJABAAJWUDggMgAAADABAJ0BKhAAEAABQCYloAADcAD+8ut///mwP/bz/wR6Af//0uD//pcH//S4P/SkAAAAQU5NRkYAAAAAAAAAAAAPAAAPAACQAQAAVlA4IC4AAAA0AQCdASoQABAAAAAmJaAAA3AA/vtV4///S4P/+lwf/9Lg/9Lg//rV5Vesq6AA");}
    @Test public void nativeOriginalGifPickerUploadKeepsAnimationAndPrivateReview()throws Exception{
        Fixture fixture=new Fixture();fixture.gifFixture=true;fixture.failGIFPublishOnce=true;
        android.content.Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        android.content.ContentValues values=new android.content.ContentValues();values.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME,"synthetic-"+System.nanoTime()+".gif");values.put(android.provider.MediaStore.Images.Media.MIME_TYPE,"image/gif");
        android.net.Uri uri=context.getContentResolver().insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI,values);assertNotNull(uri);
        try(java.io.OutputStream out=context.getContentResolver().openOutputStream(uri)){assertNotNull(out);out.write(syntheticGIF());}
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic Canadian post");
            deliverPostPickerResult(scenario,java.util.Collections.singletonList(uri));
            if(android.os.Build.VERSION.SDK_INT<28){awaitText(scenario,"Use Giv’er in your browser for animated GIFs on this Android version.");assertEquals(0,fixture.gifUploads);return;}
            awaitText(scenario,"GIF attachment");assertEquals(0,fixture.gifUploads);
            clickInDraft(scenario,"What’s the word, eh?","Full Send");awaitText(scenario,"Choose one GIF with no other attachments and confirm your sharing rights.");assertEquals(0,fixture.gifUploads);
            click(scenario,"I made this GIF or have permission to share it.");
            clickInDraft(scenario,"What’s the word, eh?","Full Send");awaitText(scenario,"Synthetic GIF post unavailable. Retry.");assertEquals(1,fixture.gifUploads);
            clickInDraft(scenario,"What’s the word, eh?","Full Send");awaitText(scenario,"Synthetic GIF post");assertEquals(1,fixture.gifUploads);assertEquals(multiId(71),fixture.submitted.optString("communityGifId"));
            scrollPostIntoView(scenario,multiId(72));assertFalse(fixture.gifReads.contains(multiId(71)));
            clickPostControl(scenario,multiId(72),"Play GIF");awaitPhotoDrawable(scenario,multiId(72),"GIF attachment");
            assertTrue(fixture.gifReads.contains(multiId(71)));clickPostControl(scenario,multiId(72),"Stop GIF");
            scenario.onActivity(a->assertFalse(photoDrawable(postView(a,multiId(72)),"GIF attachment")));
            scrollPostIntoView(scenario,multiId(74));scenario.onActivity(a->assertNull(findClickable(postView(a,multiId(74)),"Play GIF")));
            assertFalse(fixture.gifReads.contains(multiId(75)));assertFalse(fixture.gifReads.contains(multiId(77)));
        }finally{context.getContentResolver().delete(uri,null,null);}
    }
    @Test public void openingOneAlertMarksOnlyItsReceiptAndHidesUnauthorizedReview()throws Exception{
        Fixture fixture=new Fixture();fixture.alertReceiptFixture=true;
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic Canadian post");
            click(scenario,"Alerts");awaitText(scenario,"● reacted to your post");awaitText(scenario,"● mentioned you");awaitText(scenario,"Your GIF was approved");
            scenario.onActivity(a->assertNull(findClickable(a.getWindow().getDecorView(),"Open review")));
            assertEquals(0,fixture.receiptWrites);click(scenario,"View profile of Test actor @testactor");awaitText(scenario,"@testactor");
            assertEquals(1,fixture.receiptWrites);assertEquals("a".repeat(64),fixture.lastReceipt);assertFalse(fixture.readReceipts.contains("b".repeat(64)));
            click(scenario,"Alerts");awaitText(scenario,"reacted to your post");awaitText(scenario,"● mentioned you");assertEquals(1,fixture.receiptWrites);
        }
    }
    private void scrollPostIntoView(ActivityScenario<MainActivity> scenario,String id){
        scenario.onActivity(a->{android.widget.ScrollView scroll=scrollOf(a);View v=postView(a,id);assertNotNull(id,v);scroll.scrollTo(0,Math.max(0,scroll.getScrollY()+postOffset(a,id)));});
    }
    private boolean photoDrawable(View root,String description){
        if(root instanceof android.widget.ImageView&&description.contentEquals(root.getContentDescription()==null?"":root.getContentDescription())&&((android.widget.ImageView)root).getDrawable()!=null)return true;
        if(root instanceof ViewGroup){ViewGroup g=(ViewGroup)root;for(int i=0;i<g.getChildCount();i++)if(photoDrawable(g.getChildAt(i),description))return true;}
        return false;
    }
    private void awaitPhotoDrawable(ActivityScenario<MainActivity> scenario,String postId,String description)throws Exception{
        for(int i=0;i<60;i++){AtomicBoolean found=new AtomicBoolean();scenario.onActivity(a->{View v=postView(a,postId);found.set(v!=null&&photoDrawable(v,description));});if(found.get())return;Thread.sleep(100);}
        fail("Visible photo did not render: "+description);
    }
    private void awaitPhotoRead(Fixture fixture,String id)throws Exception{
        for(int i=0;i<60;i++){if(fixture.photoReads.contains(id))return;Thread.sleep(100);}fail("Photo was not requested: "+id);
    }
    @Test public void postPhotosAreExplicitMetadataFreeBoundedAndVisibilityScoped()throws Exception{
        Fixture fixture=new Fixture();fixture.photoFixture=true;fixture.failSecondPhotoOnce=true;
        android.content.Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        java.util.ArrayList<android.net.Uri> selected=new java.util.ArrayList<>();
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            for(int i=0;i<4;i++){
                java.io.File original=java.io.File.createTempFile("synthetic-post-photo-",".jpg",context.getCacheDir());
                try{
                    android.graphics.Bitmap source=android.graphics.Bitmap.createBitmap(1800,1000,android.graphics.Bitmap.Config.ARGB_8888);source.eraseColor(0xff123456+i);
                    try(java.io.FileOutputStream out=new java.io.FileOutputStream(original)){assertTrue(source.compress(android.graphics.Bitmap.CompressFormat.JPEG,96,out));}finally{source.recycle();}
                    android.media.ExifInterface exif=new android.media.ExifInterface(original.getAbsolutePath());exif.setAttribute(android.media.ExifInterface.TAG_GPS_LATITUDE,"12/1,0/1,0/1");exif.setAttribute(android.media.ExifInterface.TAG_GPS_LATITUDE_REF,"N");exif.setAttribute(android.media.ExifInterface.TAG_ARTIST,"Synthetic private tag");exif.saveAttributes();
                    android.content.ContentValues values=new android.content.ContentValues();values.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME,"giver-post-photo-"+i+"-"+System.nanoTime()+".jpg");values.put(android.provider.MediaStore.Images.Media.MIME_TYPE,"image/jpeg");
                    android.net.Uri uri=context.getContentResolver().insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI,values);assertNotNull(uri);selected.add(uri);
                    try(java.io.InputStream in=new java.io.FileInputStream(original);java.io.OutputStream out=context.getContentResolver().openOutputStream(uri)){assertNotNull(out);byte[] buffer=new byte[8192];int n;while((n=in.read(buffer))!=-1)out.write(buffer,0,n);}
                }finally{original.delete();}
            }
            scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic Canadian post");
            java.util.ArrayList<android.net.Uri> tooMany=new java.util.ArrayList<>(selected);tooMany.add(selected.get(0));
            deliverPostPickerResult(scenario,tooMany);awaitText(scenario,"Choose up to 4 more photos.");assertEquals(0,fixture.photoUploadCalls);
            deliverPostPickerResult(scenario,selected);awaitText(scenario,"4 of 4 photos selected");assertEquals(0,fixture.photoUploadCalls);screenshot("giver-photo-draft");
            click(scenario,"Remove photo 2");awaitText(scenario,"3 of 4 photos selected");assertEquals(0,fixture.photoUploadCalls);
            click(scenario,"Close composer");scrollPostIntoView(scenario,POST);int priorReads=fixture.feedRequests;clickPostControl(scenario,POST,"👍 2");awaitPostControl(scenario,POST,"👍 2");assertTrue(fixture.feedRequests>priorReads);click(scenario,"New post");awaitText(scenario,"3 of 4 photos selected");assertEquals(0,fixture.photoUploadCalls);
            clickInDraft(scenario,"What’s the word, eh?","Full Send");awaitText(scenario,"Synthetic second photo retry");assertNull(fixture.submitted);assertEquals(1,fixture.photoSuccesses);
            clickInDraft(scenario,"What’s the word, eh?","Full Send");awaitText(scenario,"Synthetic Canadian post");assertNotNull(fixture.submitted);assertEquals("",fixture.submitted.getString("body"));
            JSONArray ids=fixture.submitted.getJSONArray("photoIds");assertEquals(3,ids.length());assertEquals(3,fixture.photoSuccesses);assertEquals(4,fixture.photoUploadCalls);
            // The exact uploaded photo references are displayed via same-origin authorized media only.
            scrollPostIntoView(scenario,multiId(20));awaitPhotoRead(fixture,ids.getString(0));awaitPhotoDrawable(scenario,multiId(20),"Post photo 1 of 3");
            scrollPostIntoView(scenario,POST);awaitPhotoRead(fixture,multiId(30));awaitPhotoRead(fixture,multiId(31));awaitPhotoDrawable(scenario,POST,"Post photo 1 of 2");
            scenario.onActivity(a->{android.widget.ScrollView scroll=scrollOf(a);scroll.smoothScrollBy(0,Math.round(320*a.getResources().getDisplayMetrics().density));});
            awaitPhotoRead(fixture,multiId(32));awaitPhotoRead(fixture,multiId(33));awaitPhotoDrawable(scenario,POST,"Quoted photo 1 of 2");screenshot("giver-photo-gallery");
            scrollPostIntoView(scenario,multiId(21));awaitText(scenario,"Attachment awaiting safety review.");
            scrollPostIntoView(scenario,multiId(22));awaitText(scenario,"Attachment not approved for sharing.");
            scrollPostIntoView(scenario,multiId(23));awaitPhotoRead(fixture,multiId(36));
            scrollPostIntoView(scenario,multiId(24));awaitPhotoRead(fixture,multiId(37));
            scrollPostIntoView(scenario,multiId(25));awaitPhotoRead(fixture,multiId(38));awaitText(scenario,"Photo unavailable");
            scenario.onActivity(a->{assertNull(postView(a,multiId(26)));assertNull(postView(a,multiId(27)));});
            for(int bad:new int[]{34,35,39,40,41,42})assertFalse(fixture.photoReads.contains(multiId(bad)));
            scrollPostIntoView(scenario,multiId(20));clickPostControl(scenario,multiId(20),"Delete");clickDialogText("Confirm");awaitText(scenario,"Synthetic Canadian post");assertNull(fixture.submitted);
            scenario.onActivity(a->assertNull(postView(a,multiId(20))));
        }finally{for(android.net.Uri uri:selected)context.getContentResolver().delete(uri,null,null);}
    }

    private Object gallery(MainActivity activity){try{Field f=MainActivity.class.getDeclaredField("activeGallery");f.setAccessible(true);return f.get(activity);}catch(Exception e){throw new AssertionError(e);}}
    private Object galleryField(Object gallery,String name){try{Field f=gallery.getClass().getDeclaredField(name);f.setAccessible(true);return f.get(gallery);}catch(Exception e){throw new AssertionError(e);}}
    private void awaitGalleryPhoto(ActivityScenario<MainActivity> scenario,String position)throws Exception{
        for(int i=0;i<60;i++){
            AtomicBoolean ready=new AtomicBoolean();scenario.onActivity(a->{Object current=gallery(a);if(current!=null){
                TextView count=(TextView)galleryField(current,"count");android.widget.ImageView image=(android.widget.ImageView)galleryField(current,"fullPhoto");
                ready.set(position.contentEquals(count.getText())&&image.getDrawable()!=null);
            }});if(ready.get())return;Thread.sleep(100);
        }fail("Full screen photo did not render: "+position);
    }
    private void swipeGallery(ActivityScenario<MainActivity> scenario,boolean left)throws Exception{
        awaitForegroundApp("Gallery swipe");
        scenario.onActivity(a->{Object current=gallery(a);assertNotNull(current);
            View area=(View)((View)galleryField(current,"fullPhoto")).getParent();assertTrue("Visible focused gallery",area.isShown()&&area.isAttachedToWindow()&&area.hasWindowFocus());float aX=area.getWidth()*(left?0.8f:0.2f),bX=area.getWidth()*(left?0.2f:0.8f),y=area.getHeight()*0.5f;
            long t=android.os.SystemClock.uptimeMillis();android.view.MotionEvent down=android.view.MotionEvent.obtain(t,t,android.view.MotionEvent.ACTION_DOWN,aX,y,0);
            android.view.MotionEvent up=android.view.MotionEvent.obtain(t,t+150,android.view.MotionEvent.ACTION_UP,bX,y,0);
            assertTrue(area.dispatchTouchEvent(down));assertTrue(area.dispatchTouchEvent(up));down.recycle();up.recycle();
        });
    }
    @Test public void swipeGalleryStartsAtTappedPhotoAndPreservesFeed()throws Exception{
        Fixture fixture=new Fixture();fixture.photoFixture=true;
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");
            awaitText(scenario,"Synthetic Canadian post");scrollPostIntoView(scenario,POST);awaitPhotoDrawable(scenario,POST,"Post photo 1 of 2");awaitPhotoDrawable(scenario,POST,"Post photo 2 of 2");
            final int[] scrollY={0};scenario.onActivity(a->{scrollY[0]=scrollOf(a).getScrollY();assertTrue(scrollY[0]>0);});
            int firstBefore=fixture.photoReadCounts.getOrDefault(multiId(30),0);
            clickPostControl(scenario,POST,"Post photo 2 of 2");awaitGalleryPhoto(scenario,"Photo 2 of 2");
            scenario.onActivity(a->{Object current=gallery(a);assertTrue(((View)galleryField(current,"previous")).isEnabled());assertFalse(((View)galleryField(current,"next")).isEnabled());});
            assertEquals("No prefetch of first photo on opening second",firstBefore,fixture.photoReadCounts.getOrDefault(multiId(30),0).intValue());
            swipeGallery(scenario,false);awaitGalleryPhoto(scenario,"Photo 1 of 2");
            assertTrue(fixture.photoReadCounts.getOrDefault(multiId(30),0)>firstBefore);
            swipeGallery(scenario,true);awaitGalleryPhoto(scenario,"Photo 2 of 2");
            clickDialogText("Previous photo");awaitGalleryPhoto(scenario,"Photo 1 of 2");
            clickDialogText("Next photo");awaitGalleryPhoto(scenario,"Photo 2 of 2");
            clickDialogText("Close gallery");scenario.onActivity(a->{assertNull(gallery(a));assertEquals(scrollY[0],scrollOf(a).getScrollY());});
            scenario.onActivity(a->scrollOf(a).scrollBy(0,Math.round(320*a.getResources().getDisplayMetrics().density)));
            awaitPhotoDrawable(scenario,POST,"Quoted photo 2 of 2");clickPostControl(scenario,POST,"Quoted photo 2 of 2");
            awaitGalleryPhoto(scenario,"Photo 2 of 2");swipeGallery(scenario,false);awaitGalleryPhoto(scenario,"Photo 1 of 2");
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);scenario.onActivity(a->assertNull(gallery(a)));
            for(int bad:new int[]{34,35,39,40,41,42})assertFalse(fixture.photoReads.contains(multiId(bad)));
        }
    }

    private static byte[] silentVideo(){return android.util.Base64.decode("AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAASjbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAB9AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAA850cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAB9AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAUAAAAC0AAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAfQAAAIAAABAAAAAANGbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAA8AAAAeABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAAC8W1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAArFzdGJsAAAAwXN0c2QAAAAAAAAAAQAAALFhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAUAAtABIAAAASAAAAAAAAAABFUxhdmM2MS4xOS4xMDEgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAAN2F2Y0MBZAAM/+EAGmdkAAys2UFBn58BEAAAAwAQAAADAeDxQplgAQAGaOvjyyLA/fj4AAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAABL8AAAAAAAAABhzdHRzAAAAAAAAAAEAAAAeAAAEAAAAABRzdHNzAAAAAAAAAAEAAAABAAABAGN0dHMAAAAAAAAAHgAAAAEAAAgAAAAAAQAAFAAAAAABAAAIAAAAAAEAAAAAAAAAAQAABAAAAAABAAAUAAAAAAEAAAgAAAAAAQAAAAAAAAABAAAEAAAAAAEAABQAAAAAAQAACAAAAAABAAAAAAAAAAEAAAQAAAAAAQAAFAAAAAABAAAIAAAAAAEAAAAAAAAAAQAABAAAAAABAAAUAAAAAAEAAAgAAAAAAQAAAAAAAAABAAAEAAAAAAEAABQAAAAAAQAACAAAAAABAAAAAAAAAAEAAAQAAAAAAQAAFAAAAAABAAAIAAAAAAEAAAAAAAAAAQAABAAAAAABAAAIAAAAABxzdHNjAAAAAAAAAAEAAAABAAAAHgAAAAEAAACMc3RzegAAAAAAAAAAAAAAHgAAAvUAAAARAAAADQAAAA0AAAANAAAAFwAAAA8AAAANAAAADQAAABcAAAAPAAAADQAAAA0AAAAWAAAADwAAAA0AAAANAAAAFgAAAA8AAAANAAAADQAAABYAAAAPAAAADQAAAA0AAAAWAAAADwAAAA0AAAANAAAAFgAAABRzdGNvAAAAAAAAAAEAAATTAAAAYXVkdGEAAABZbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAsaWxzdAAAACSpdG9vAAAAHGRhdGEAAAABAAAAAExhdmY2MS43LjEwMwAAAAhmcmVlAAAEx21kYXQAAAKuBgX//6rcRem95tlIt5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY0IHIzMTA4IDMxZTE5ZjkgLSBILjI2NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQgMjAwMy0yMDIzIC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1sIC0gb3B0aW9uczogY2FiYWM9MSByZWY9MyBkZWJsb2NrPTE6MDowIGFuYWx5c2U9MHgzOjB4MTEzIG1lPWhleCBzdWJtZT03IHBzeT0xIHBzeV9yZD0xLjAwOjAuMDAgbWl4ZWRfcmVmPTEgbWVfcmFuZ2U9MTYgY2hyb21hX21lPTEgdHJlbGxpcz0xIDh4OGRjdD0xIGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PS0yIHRocmVhZHM9NiBsb29rYWhlYWRfdGhyZWFkcz0xIHNsaWNlZF90aHJlYWRzPTAgbnI9MCBkZWNpbWF0ZT0xIGludGVybGFjZWQ9MCBibHVyYXlfY29tcGF0PTAgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTMgYl9weXJhbWlkPTIgYl9hZGFwdD0xIGJfYmlhcz0wIGRpcmVjdD0xIHdlaWdodGI9MSBvcGVuX2dvcD0wIHdlaWdodHA9MiBrZXlpbnQ9MjUwIGtleWludF9taW49MTUgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD00MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAA/ZYiEABD//ubA+ZZKDx3+1obvPcrSLlJeKTDK3g+nEAy5DQ8ufAAJ6lOvcXEQixXC2AiwAAB0Q2ICtlMlm8aXAAAADUGaJGxBD/6qVQAAhYAAAAAJQZ5CeIb/AAF3AAAACQGeYXRC/wACbgAAAAkBnmNqQv8AAm8AAAATQZpoSahBaJlMCCH//qpVAACFgQAAAAtBnoZFESw3/wABdwAAAAkBnqV0Qv8AAm8AAAAJAZ6nakL/AAJuAAAAE0GarEmoQWyZTAgh//6qVQAAhYAAAAALQZ7KRRUsN/8AAXcAAAAJAZ7pdEL/AAJuAAAACQGe62pC/wACbgAAABJBmvBJqEFsmUwIf//+qZYAAgcAAAALQZ8ORRUsN/8AAXcAAAAJAZ8tdEL/AAJvAAAACQGfL2pC/wACbgAAABJBmzRJqEFsmUwIf//+qZYAAgYAAAALQZ9SRRUsN/8AAXcAAAAJAZ9xdEL/AAJuAAAACQGfc2pC/wACbgAAABJBm3hJqEFsmUwIf//+qZYAAgcAAAALQZ+WRRUsN/8AAXcAAAAJAZ+1dEL/AAJvAAAACQGft2pC/wACbwAAABJBm7xJqEFsmUwIb//+p4QAA/wAAAALQZ/aRRUsN/8AAXcAAAAJAZ/5dEL/AAJuAAAACQGf+2pC/wACbwAAABJBm/1JqEFsmUwIX//+jLAAD7k=",android.util.Base64.DEFAULT);}
    private void deliverVideoResult(ActivityScenario<MainActivity> scenario,android.net.Uri uri){
        scenario.onActivity(a->{try{
            if(find(a.getWindow().getDecorView(),"What’s the word, eh?",true)==null){View plus=findClickable(a.getWindow().getDecorView(),"New post");assertNotNull(plus);assertTrue(plus.performClick());}
            Field drafts=MainActivity.class.getDeclaredField("photoDrafts");drafts.setAccessible(true);java.util.List<?> all=(java.util.List<?>)drafts.get(a);assertFalse(all.isEmpty());
            Field f=MainActivity.class.getDeclaredField("videoPickerTarget");f.setAccessible(true);f.set(a,all.get(0));
            java.lang.reflect.Method callback=MainActivity.class.getDeclaredMethod("onPostVideoPicked",android.net.Uri.class);callback.setAccessible(true);callback.invoke(a,uri);
        }catch(Exception e){throw new AssertionError(e);}});
    }
    private Object activeClip(MainActivity activity){try{Field f=MainActivity.class.getDeclaredField("activeClip");f.setAccessible(true);return f.get(activity);}catch(Exception e){throw new AssertionError(e);}}
    private void awaitClipPlaying(ActivityScenario<MainActivity> scenario,Fixture fixture,String id)throws Exception{
        for(int i=0;i<80;i++){AtomicBoolean ready=new AtomicBoolean();scenario.onActivity(a->{Object clip=activeClip(a);if(clip!=null)ready.set(id.equals(galleryField(clip,"id"))&&Boolean.TRUE.equals(galleryField(clip,"playing")));});if(ready.get()){assertTrue(fixture.videoRanges.contains(id));return;}Thread.sleep(75);}
        fail("Manual video did not play: "+id+" HEAD="+fixture.videoHeads+" range="+fixture.videoRanges);
    }
    @Test public void nativeSilentVideoExplicitUploadAndManualRangePlayback()throws Exception{
        Fixture fixture=new Fixture();fixture.videoFixture=true;fixture.failVideoPublishOnce=true;
        android.content.Context context=InstrumentationRegistry.getInstrumentation().getTargetContext();
        android.content.ContentValues values=new android.content.ContentValues();values.put(android.provider.MediaStore.Video.Media.DISPLAY_NAME,"synthetic-silent.mp4");values.put(android.provider.MediaStore.Video.Media.MIME_TYPE,"video/mp4");
        android.net.Uri selected=context.getContentResolver().insert(android.provider.MediaStore.Video.Media.EXTERNAL_CONTENT_URI,values);assertNotNull(selected);
        try(java.io.OutputStream output=context.getContentResolver().openOutputStream(selected)){output.write(silentVideo());}
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic Canadian post");
            assertTrue(fixture.videoHeads.isEmpty());assertTrue(fixture.videoRanges.isEmpty());
            deliverVideoResult(scenario,selected);awaitText(scenario,"Video selected · 2 s · 320×180");
            scenario.onActivity(a->{View choose=findClickable(a.getWindow().getDecorView(),"Choose photos or a GIF");assertNotNull(choose);assertFalse(choose.isEnabled());});
            assertEquals(0,fixture.videoUploads);click(scenario,"Full Send");awaitText(scenario,"Synthetic post unavailable. Retry.");assertEquals(1,fixture.videoUploads);assertNull(fixture.submitted);
            click(scenario,"Full Send");for(int i=0;i<60&&fixture.submitted==null;i++)Thread.sleep(100);assertNotNull(fixture.submitted);assertEquals(multiId(60),fixture.submitted.optString("mediaId"));assertEquals("",fixture.submitted.optString("body"));assertFalse(fixture.submitted.has("photoIds"));assertEquals(1,fixture.videoUploads);
            awaitText(scenario,"Synthetic Canadian post");scrollPostIntoView(scenario,multiId(50));assertTrue(fixture.videoHeads.isEmpty());
            clickPostControl(scenario,multiId(50),"Play video");awaitClipPlaying(scenario,fixture,multiId(60));
            scenario.onActivity(a->{scrollOf(a).scrollTo(0,0);});
            for(int i=0;i<30;i++){AtomicBoolean stopped=new AtomicBoolean();scenario.onActivity(a->stopped.set(activeClip(a)==null));if(stopped.get())break;Thread.sleep(75);}
            scenario.onActivity(a->assertNull(activeClip(a)));
            scrollPostIntoView(scenario,multiId(51));scenario.onActivity(a->assertNull(findClickable(postView(a,multiId(51)),"Play video")));
            scrollPostIntoView(scenario,multiId(52));clickPostControl(scenario,multiId(52),"Play video");awaitClipPlaying(scenario,fixture,multiId(64));
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);scenario.onActivity(a->assertNull(activeClip(a)));
            scrollPostIntoView(scenario,multiId(53));clickPostControl(scenario,multiId(53),"Play video");awaitText(scenario,"Video unavailable. Tap Play to retry.");
            scenario.onActivity(a->{assertNull(postView(a,multiId(54)));assertNull(postView(a,multiId(55)));});
            for(int bad:new int[]{63,66,67}){assertFalse(fixture.videoHeads.contains(multiId(bad)));assertFalse(fixture.videoRanges.contains(multiId(bad)));}
        }finally{context.getContentResolver().delete(selected,null,null);}
    }

    private Object room(MainActivity a){try{Field f=MainActivity.class.getDeclaredField("musicSession");f.setAccessible(true);return f.get(a);}catch(Exception e){throw new AssertionError(e);}}
    private void invokeRoom(Object r,String method){try{java.lang.reflect.Method m=r.getClass().getDeclaredMethod(method);m.setAccessible(true);m.invoke(r);}catch(Exception e){throw new AssertionError(e);}}
    @Test public void appleMusicManualPinnedDiscussionAndForegroundPresence()throws Exception{
        Fixture fixture=new Fixture();fixture.parityFixture=true;java.util.concurrent.atomic.AtomicInteger loads=new java.util.concurrent.atomic.AtomicInteger(),releases=new java.util.concurrent.atomic.AtomicInteger();
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));
                Field factory=MainActivity.class.getDeclaredField("applePlayerFactory");factory.setAccessible(true);
                factory.set(a,(MainActivity.ApplePlayerFactory)(url,failure)->{assertEquals("https://music.apple.com/ca/song/synthetic/123456789",url);loads.incrementAndGet();
                    TextView silent=new TextView(a);silent.setText("Silent Apple player mock");
                    return new MainActivity.InlinePlayer(){public View view(){return silent;}public void release(){releases.incrementAndGet();if(silent.getParent() instanceof ViewGroup)((ViewGroup)silent.getParent()).removeView(silent);}};
                });
            }catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic Canadian post");
            assertEquals(0,fixture.roomHeartbeats);click(scenario,"Jukebox");awaitText(scenario,"Synthetic track 7");awaitText(scenario,"2 active in the Jukebox (approximate)");assertEquals(0,loads.get());
            scenario.onActivity(a->{assertNotNull(findClickable(a.getWindow().getDecorView(),"Listen on Spotify ↗"));assertNotNull(findClickable(a.getWindow().getDecorView(),"Load Apple Music player"));assertNull(findClickable(a.getWindow().getDecorView(),"Load Spotify player"));});
            click(scenario,"Load Apple Music player");awaitText(scenario,"Silent Apple player mock");awaitText(scenario,"Synthetic direct song reply");assertEquals(1,loads.get());
            final int[] pinY={0};scenario.onActivity(a->{Object r=room(a);View pin=(View)galleryField(r,"pinned");int[] loc=new int[2];pin.getLocationOnScreen(loc);pinY[0]=loc[1];assertSame(pin.getParent(),scrollOf(a).getParent());
                assertNull(find(a.getWindow().getDecorView(),"Cross cabin must not show",false));assertNull(find(a.getWindow().getDecorView(),"Wrong parent must not show",false));assertNull(find(a.getWindow().getDecorView(),"Hidden reply must not show",false));
                scrollOf(a).scrollTo(0,400);
            });
            scenario.onActivity(a->{Object r=room(a);View pin=(View)galleryField(r,"pinned");int[] loc=new int[2];pin.getLocationOnScreen(loc);assertEquals(pinY[0],loc[1]);assertTrue(pin.isShown());assertTrue(scrollOf(a).getScrollY()>0);});
            edit(scenario,"Reply about this song","Synthetic new track reply");clickInDraft(scenario,"Reply about this song","Full Send");awaitText(scenario,"Synthetic new track reply");
            assertEquals(multiId(7),fixture.submitted.optString("replyToId"));assertFalse(fixture.submitted.has("cabinId"));assertEquals(1,loads.get());assertEquals(0,releases.get());
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);
            for(int j=0;j<50&&fixture.roomLeaves<1;j++)Thread.sleep(100);assertTrue(fixture.roomLeaves>=1);assertEquals(1,releases.get());assertEquals(1,loads.get());
            click(scenario,"Load Apple Music player");awaitText(scenario,"Silent Apple player mock");assertEquals(2,loads.get());
            fixture.hideAppleTrack=true;scenario.onActivity(a->invokeRoom(room(a),"verifySelectedTrack"));awaitText(scenario,"This track discussion is no longer available.");assertEquals(2,releases.get());
            click(scenario,"Home");awaitText(scenario,"Synthetic Canadian post");scenario.onActivity(a->assertNull(room(a)));assertTrue(fixture.trackThreadReads>=2);
        }
    }
    @Test public void nativeSessionSurvivesBackgroundAndActivityRecreationAndHonorsServerRevocation()throws Exception{
        Fixture fixture=new Fixture();fixture.lifecycleFixture=true;
        Field factory=MainActivity.class.getDeclaredField("apiFactory");factory.setAccessible(true);Object previous=factory.get(null);
        factory.set(null,(java.util.function.Function<android.content.Context,GiverApi>)context->new GiverApi(fixture));
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic Canadian post");assertEquals(1,fixture.lifecycleLogins);
            scenario.moveToState(androidx.lifecycle.Lifecycle.State.CREATED);scenario.moveToState(androidx.lifecycle.Lifecycle.State.RESUMED);awaitText(scenario,"Synthetic Canadian post");assertEquals(1,fixture.lifecycleLogins);
            scenario.recreate();awaitText(scenario,"Synthetic Canadian post");assertEquals(1,fixture.lifecycleLogins);assertTrue(fixture.sessionReads>=2);
            fixture.sessionOutage=true;scenario.recreate();awaitText(scenario,"Could not connect to Giv’er. Try again.");assertTrue(fixture.rememberedSession);
            scenario.onActivity(a->{assertNull(find(a.getWindow().getDecorView(),"Synthetic Canadian post",false));assertNotNull(findClickable(a.getWindow().getDecorView(),"Retry"));});
            fixture.sessionOutage=false;click(scenario,"Retry");awaitText(scenario,"Synthetic Canadian post");assertEquals(1,fixture.lifecycleLogins);
            fixture.sessionRevoked=true;scenario.recreate();awaitText(scenario,"Your session expired. Please sign in again.");assertFalse(fixture.rememberedSession);
            scenario.recreate();awaitText(scenario,"Sign in");assertEquals(1,fixture.lifecycleLogins);
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic Canadian post");assertEquals(2,fixture.lifecycleLogins);
            click(scenario,"Privacy");awaitText(scenario,"Sign out");fixture.logoutOutage=true;click(scenario,"Sign out");awaitText(scenario,"Signed out on this device. Server revocation could not be confirmed; use Sessions on another signed-in device.");assertFalse(fixture.rememberedSession);assertEquals(1,fixture.logoutAttempts);
            scenario.recreate();awaitText(scenario,"Sign in");assertEquals(2,fixture.lifecycleLogins);
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");awaitText(scenario,"Synthetic Canadian post");fixture.logoutOutage=false;
            click(scenario,"Privacy");awaitText(scenario,"Sign out");click(scenario,"Sign out");awaitText(scenario,"Sign in");assertFalse(fixture.rememberedSession);assertEquals(2,fixture.logoutAttempts);
        }finally{factory.set(null,previous);}
    }
    @Test public void signInEyePreservesPasswordInputAndMasksBeforeAuthenticating()throws Exception{
        Fixture fixture=new Fixture();fixture.loginEyeFixture=true;
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","wrong synthetic login password");
            final EditText[] original=new EditText[1];
            scenario.onActivity(a->{View root=a.getWindow().getDecorView();EditText p=(EditText)find(root,"Password",true);original[0]=p;assertTrue(p.getTransformationMethod() instanceof android.text.method.PasswordTransformationMethod);assertFalse(p.isSaveEnabled());assertTrue(java.util.Arrays.asList(p.getAutofillHints()).contains(View.AUTOFILL_HINT_PASSWORD));p.requestFocus();p.setSelection(2,5);View eye=findClickable(root,"Show password");assertNotNull(eye);assertTrue(eye.getWidth()>=48*a.getResources().getDisplayMetrics().density-1);assertTrue(eye.getHeight()>=48*a.getResources().getDisplayMetrics().density-1);});
            click(scenario,"Show password");
            scenario.onActivity(a->{EditText p=(EditText)find(a.getWindow().getDecorView(),"Password",true);assertSame(original[0],p);assertNull(p.getTransformationMethod());assertEquals("wrong synthetic login password",p.getText().toString());assertEquals(2,p.getSelectionStart());assertEquals(5,p.getSelectionEnd());assertEquals(android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD,p.getInputType()&android.text.InputType.TYPE_MASK_VARIATION);});
            click(scenario,"Hide password");scenario.onActivity(a->assertTrue(original[0].getTransformationMethod() instanceof android.text.method.PasswordTransformationMethod));assertEquals(0,fixture.loginAttempts);
            click(scenario,"Show password");click(scenario,"Forgot password");click(scenario,"Back to sign in");
            scenario.onActivity(a->{EditText p=(EditText)find(a.getWindow().getDecorView(),"Password",true);assertTrue(p.getTransformationMethod() instanceof android.text.method.PasswordTransformationMethod);assertEquals(0,p.length());});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","wrong synthetic login password");click(scenario,"Show password");click(scenario,"Sign in");awaitText(scenario,"Those sign-in details did not match.");
            scenario.onActivity(a->{EditText p=(EditText)find(a.getWindow().getDecorView(),"Password",true);assertTrue(p.getTransformationMethod() instanceof android.text.method.PasswordTransformationMethod);assertEquals(0,p.length());});assertEquals(1,fixture.loginAttempts);
            edit(scenario,"Password","valid synthetic login password");click(scenario,"Show password");click(scenario,"Hide password");click(scenario,"Show password");assertEquals(1,fixture.loginAttempts);click(scenario,"Sign in");awaitText(scenario,"Synthetic Canadian post");assertEquals(2,fixture.loginAttempts);
        }
    }
    @Test public void deletionRequiresPasswordAndConfirmationInNormalAndRestrictedAccountControls()throws Exception{
        for(boolean restricted:new boolean[]{false,true}){
            Fixture fixture=new Fixture();fixture.restrictedAccount=restricted;
            try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
                scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
                edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");
                if(!restricted){awaitText(scenario,"Synthetic Canadian post");click(scenario,"Privacy");awaitText(scenario,"Delete account");}
                else awaitText(scenario,"Delete account");
                fixture.sessionCleared=false;
                click(scenario,"Delete account");awaitText(scenario,"Permanently delete my account");
                String title="Permanently delete my account",hint="Current account password",confirm="I understand this permanently deletes my account.";
                scenario.onActivity(a->{EditText password=(EditText)find(a.getWindow().getDecorView(),hint,true);assertNotNull(password);assertFalse(password.isSaveEnabled());assertTrue(password.getTransformationMethod() instanceof android.text.method.PasswordTransformationMethod);assertFalse(findClickable(a.getWindow().getDecorView(),title).isEnabled());});
                edit(scenario,hint,"valid synthetic deletion password");scenario.onActivity(a->assertFalse(findClickable(a.getWindow().getDecorView(),title).isEnabled()));
                click(scenario,confirm);click(scenario,"Cancel");awaitText(scenario,"Delete account");assertEquals(0,fixture.deletionAttempts);
                click(scenario,"Delete account");awaitText(scenario,title);scenario.onActivity(a->assertEquals("",((EditText)find(a.getWindow().getDecorView(),hint,true)).getText().toString()));
                edit(scenario,hint,"wrong synthetic deletion password");click(scenario,confirm);click(scenario,title);awaitText(scenario,"That password did not match.");
                assertEquals(1,fixture.deletionAttempts);assertFalse(fixture.sessionCleared);assertFalse(fixture.deletionSucceeded);
                scenario.onActivity(a->{assertEquals("",((EditText)find(a.getWindow().getDecorView(),hint,true)).getText().toString());assertFalse(findClickable(a.getWindow().getDecorView(),title).isEnabled());});
                edit(scenario,hint,"valid synthetic deletion password");click(scenario,confirm);click(scenario,title);awaitText(scenario,"Account deleted.");
                assertEquals(2,fixture.deletionAttempts);assertTrue(fixture.deletionSucceeded);assertTrue(fixture.sessionCleared);
            }
        }
    }
    @Test public void existingAccountPostsAndOpensAuthorizedReactionActor()throws Exception{
        Fixture fixture=new Fixture();
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");
            awaitText(scenario,"Synthetic Canadian post");checkFeedLayout(scenario,fixture);screenshot("giver-feed");
            edit(scenario,"What’s the word, eh?","👍🏽 🇨🇦");click(scenario,"Full Send");
            for(int i=0;i<60&&fixture.submitted==null;i++)Thread.sleep(100);
            assertNotNull(fixture.submitted);assertEquals("👍🏽 🇨🇦",fixture.submitted.getString("body"));
            awaitText(scenario,"Synthetic Canadian post");click(scenario,"Open original");awaitText(scenario,"Original opened");
            click(scenario,"Alerts");awaitText(scenario,"Test actor");screenshot("giver-alerts");
            click(scenario,"Follow @testactor");awaitText(scenario,"Following");assertTrue(fixture.followed);assertFalse(fixture.profileOpened);
            click(scenario,"View profile of Test actor @testactor");awaitText(scenario,"@testactor");assertTrue(fixture.profileOpened);
            awaitText(scenario,"◎ Radar");click(scenario,"◎ Radar");awaitText(scenario,"◎ On my radar");assertTrue(fixture.radar);
            click(scenario,"Alerts");awaitText(scenario,"● posted · On my radar");click(scenario,"View profile of Test actor @testactor");awaitText(scenario,"◎ On my radar");click(scenario,"◎ On my radar");awaitText(scenario,"◎ Radar");assertFalse(fixture.radar);
            click(scenario,"Home");awaitText(scenario,"Synthetic Canadian post");click(scenario,"Privacy");awaitText(scenario,"My profile");click(scenario,"My profile");awaitText(scenario,"Pin to profile");click(scenario,"Pin to profile");awaitText(scenario,"📌 Pinned post");assertTrue(fixture.pinned);click(scenario,"Unpin from profile");awaitText(scenario,"Pin to profile");assertFalse(fixture.pinned);
            click(scenario,"More post actions");awaitText(scenario,"Edit post");click(scenario,"Edit post");edit(scenario,"Edit post text","My corrected post");click(scenario,"Save changes");awaitText(scenario,"My corrected post");awaitText(scenario,"Edited");assertEquals("My corrected post",fixture.ownBody);
        }
    }
    private void touchPostControl(ActivityScenario<MainActivity> scenario,String id,String title)throws Exception{touchPostView(scenario,id,title,true);}
    private void touchPostView(ActivityScenario<MainActivity> scenario,String id,String title,boolean control)throws Exception{
        final int[] point={0,0};
        awaitForegroundApp("Post tap before layout");
        scenario.onActivity(a->{View action=control?findClickable(postView(a,id),title):find(postView(a,id),title,false);assertNotNull(title,action);
            assertTrue("App activity has window focus before post tap",a.hasWindowFocus()&&action.hasWindowFocus());
            action.requestRectangleOnScreen(new android.graphics.Rect(0,0,action.getWidth(),action.getHeight()),true);});
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();
        android.view.accessibility.AccessibilityNodeInfo root=awaitForegroundApp("Post tap after layout");
        scenario.onActivity(a->{View action=control?findClickable(postView(a,id),title):find(postView(a,id),title,false);assertNotNull(title,action);android.graphics.Rect rect=new android.graphics.Rect();
            assertTrue("Visible focused post control",a.hasWindowFocus()&&action.hasWindowFocus()&&action.isAttachedToWindow()&&action.isShown()&&action.getGlobalVisibleRect(rect));
            if(control)assertTrue("Touchable control",rect.height()>=Math.round(45*a.getResources().getDisplayMetrics().density));
            int[] location=new int[2];action.getLocationOnScreen(location);android.graphics.Rect local=new android.graphics.Rect();assertTrue(action.getLocalVisibleRect(local));point[0]=location[0]+local.centerX();point[1]=location[1]+local.centerY();});
        sendTargetedTap(point[0],point[1],root.getWindowId(),"Post control");
    }
    /** A frame that actually reaches onDraw must not show loading, the top of the feed,
     * an open composer, a missing/reattached media row, or a different visible anchor. */
    private void requireNoReactionFlash(MainActivity a,View viewport,View row,String media,String anchor,int offset,java.util.concurrent.atomic.AtomicReference<String> error){
        if(error.get()!=null)return;
        String reason=null;View decor=a.getWindow().getDecorView();
        if(!a.hasWindowFocus())reason="Giv’er activity lost foreground window focus during a reaction frame";
        else if(scrollOf(a)!=viewport||!viewport.isAttachedToWindow())reason="Home viewport detached";
        else if(row!=null&&(postView(a,media)!=row||!row.isAttachedToWindow()))reason="Unchanged media row was remounted";
        else if(find(decor,"Loading…",false)!=null||find(decor,"Loading...",false)!=null)reason="Page Loading appeared";
        else if(find(decor,"What’s the word, eh?",true)!=null)reason="Composer flashed open";
        else if(scrollOf(a).getScrollY()<=0||!anchor.equals(firstVisiblePost(a)))reason="Feed jumped to top or other row";
        else if(Math.abs((long)postOffset(a,anchor)-offset)>2)reason="A drawn frame changed visible offset";
        if(reason!=null)error.compareAndSet(null,reason);
    }
    private void awaitDraw(java.util.concurrent.atomic.AtomicInteger frames,int before)throws Exception{
        for(int i=0;i<40&&frames.get()<=before;i++)Thread.sleep(75);
        assertTrue("Actual draw observed",frames.get()>before);
    }
    @Test public void realTouchMediaFeedReactionsAndComposerPreserveVisibleAnchorAndCopyCanonicalLink()throws Exception{
        Fixture fixture=new Fixture();fixture.multiFeed=true;fixture.mediaScrollFixture=true;
        String media=multiId(6);
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            scenario.onActivity(a->{try{Field f=MainActivity.class.getDeclaredField("api");f.setAccessible(true);f.set(a,new GiverApi(fixture));}catch(Exception e){throw new AssertionError(e);}});
            edit(scenario,"Handle or email","testviewer");edit(scenario,"Password","synthetic password");click(scenario,"Sign in");
            awaitText(scenario,"Synthetic feed card 10");awaitText(scenario,"22m");checkFeedLayout(scenario,fixture);
            scenario.onActivity(a->{int offset=postOffset(a,multiId(1));float density=a.getResources().getDisplayMetrics().density;
                System.out.println("Giver compact Home first card offset = "+offset+"px / "+(offset/density)+"dp");
                assertTrue(offset<Math.round(170*density));});
            scrollPostIntoView(scenario,media);
            scenario.onActivity(a->{View action=findClickable(postView(a,media),"👍 0");assertNotNull(action);action.requestRectangleOnScreen(new android.graphics.Rect(0,0,action.getWidth(),action.getHeight()),true);});
            InstrumentationRegistry.getInstrumentation().waitForIdleSync();
            final String[] anchor={null};final int[] y={0};final View[] originalViewport={null};scenario.onActivity(a->{originalViewport[0]=scrollOf(a);anchor[0]=firstVisiblePost(a);assertNotNull(anchor[0]);y[0]=postOffset(a,anchor[0]);assertTrue(scrollOf(a).getScrollY()>0);});
            final View[] originalRow={null};final android.view.ViewTreeObserver.OnDrawListener[] watch={null};
            java.util.concurrent.atomic.AtomicReference<String> flash=new java.util.concurrent.atomic.AtomicReference<>();
            java.util.concurrent.atomic.AtomicInteger frames=new java.util.concurrent.atomic.AtomicInteger();
            scenario.onActivity(a->{
                originalRow[0]=postView(a,media);assertNotNull(originalRow[0]);
                watch[0]=()->{frames.incrementAndGet();requireNoReactionFlash(a,originalViewport[0],originalRow[0],media,anchor[0],y[0],flash);};
                a.getWindow().getDecorView().getViewTreeObserver().addOnDrawListener(watch[0]);
            });
            fixture.delayReaction.set(true);fixture.delayFeed.set(true);
            try{
                touchPostControl(scenario,media,"👍 0");
                assertTrue("Reaction request reaches held synthetic server",fixture.reactionEntered.await(5,java.util.concurrent.TimeUnit.SECONDS));
                int beforeDraw=frames.get();
                scenario.onActivity(a->{requireNoReactionFlash(a,originalViewport[0],originalRow[0],media,anchor[0],y[0],flash);a.getWindow().getDecorView().invalidate();assertNotNull(findClickable(originalRow[0],"👍 0"));});
                awaitDraw(frames,beforeDraw);assertNull(flash.get());
                fixture.releaseReaction.countDown();
                assertTrue("Fresh feed request reaches held synthetic server",fixture.feedEntered.await(5,java.util.concurrent.TimeUnit.SECONDS));
                beforeDraw=frames.get();
                scenario.onActivity(a->{requireNoReactionFlash(a,originalViewport[0],originalRow[0],media,anchor[0],y[0],flash);a.getWindow().getDecorView().invalidate();assertNotNull(findClickable(originalRow[0],"👍 0"));});
                awaitDraw(frames,beforeDraw);assertNull(flash.get());
                fixture.releaseFeed.countDown();
                awaitPostControl(scenario,media,"👍 1");awaitStableAnchor(scenario,anchor[0],y[0]);
                beforeDraw=frames.get();scenario.onActivity(a->{assertSame(originalRow[0],postView(a,media));a.getWindow().getDecorView().invalidate();});awaitDraw(frames,beforeDraw);assertNull(flash.get());
                for(String value:new String[]{"👍 1","👍 0"}){
                    touchPostControl(scenario,media,value);awaitPostControl(scenario,media,"👍 0".equals(value)?"👍 1":"👍 0");awaitStableAnchor(scenario,anchor[0],y[0]);scenario.onActivity(a->{assertSame(originalViewport[0],scrollOf(a));assertSame(originalRow[0],postView(a,media));});
                }
                assertNull("No displayed reaction flicker",flash.get());
            }finally{
                fixture.releaseReaction.countDown();fixture.releaseFeed.countDown();
                scenario.onActivity(a->{if(watch[0]!=null)a.getWindow().getDecorView().getViewTreeObserver().removeOnDrawListener(watch[0]);});
            }
            fixture.failNextReaction=true;int prior=fixture.feedRequests;
            touchPostControl(scenario,media,"👍 1");awaitText(scenario,"Synthetic retry");awaitPostControl(scenario,media,"👍 1");awaitStableAnchor(scenario,anchor[0],y[0]);assertEquals(prior,fixture.feedRequests);scenario.onActivity(a->assertSame(originalViewport[0],scrollOf(a)));
            // A genuine changed feed must remove newly unauthorized/removed earlier rows,
            // not blindly retain old content just to preserve the viewport. Monitor actual draws.
            scenario.onActivity(a->{View control=findClickable(postView(a,media),"👍 1");assertNotNull(control);control.requestRectangleOnScreen(new android.graphics.Rect(0,0,control.getWidth(),control.getHeight()),true);});
            InstrumentationRegistry.getInstrumentation().waitForIdleSync();
            flash.set(null);
            scenario.onActivity(a->{anchor[0]=firstVisiblePost(a);assertNotNull(anchor[0]);y[0]=postOffset(a,anchor[0]);
                watch[0]=()->{frames.incrementAndGet();requireNoReactionFlash(a,originalViewport[0],null,media,anchor[0],y[0],flash);};
                a.getWindow().getDecorView().getViewTreeObserver().addOnDrawListener(watch[0]);});
            fixture.dropEarlier=true;
            try{
                touchPostControl(scenario,media,"👍 1");awaitPostControl(scenario,media,"👍 0");awaitStableAnchor(scenario,anchor[0],y[0]);
                int beforeDraw=frames.get();scenario.onActivity(a->{assertSame(originalViewport[0],scrollOf(a));assertNotSame("Changed feed rebuilt guarded rows",originalRow[0],postView(a,media));
                    for(int index:new int[]{2,3,4})assertNull("Unauthorized earlier row removed",postView(a,multiId(index)));a.getWindow().getDecorView().invalidate();});
                awaitDraw(frames,beforeDraw);assertNull("Changed fresh feed must not draw an intermediate top frame",flash.get());
            }finally{scenario.onActivity(a->a.getWindow().getDecorView().getViewTreeObserver().removeOnDrawListener(watch[0]));}
            click(scenario,"New post");edit(scenario,"What’s the word, eh?","A synthetic preserved draft");
            click(scenario,"Close composer");awaitStableAnchor(scenario,anchor[0],y[0]);assertNull(fixture.submitted);
            click(scenario,"New post");scenario.onActivity(a->{View editor=find(a.getWindow().getDecorView(),"What’s the word, eh?",true);assertEquals("A synthetic preserved draft",((EditText)editor).getText().toString());});
            clickInDraft(scenario,"What’s the word, eh?","Full Send");awaitText(scenario,"Synthetic feed card 10");awaitStableAnchor(scenario,anchor[0],y[0]);assertEquals("A synthetic preserved draft",fixture.submitted.getString("body"));
            touchPostControl(scenario,media,"More post actions");touchPostControl(scenario,media,"Copy Link");awaitText(scenario,"Post link copied.");
            scenario.onActivity(a->{android.content.ClipboardManager clipboard=(android.content.ClipboardManager)a.getSystemService(android.content.Context.CLIPBOARD_SERVICE);assertEquals("https://joingiver.ca/p/"+media,clipboard.getPrimaryClip().getItemAt(0).getText().toString());});
            touchPostView(scenario,media,"Synthetic feed card 6",false);awaitText(scenario,"Replies");
        }
    }

}
