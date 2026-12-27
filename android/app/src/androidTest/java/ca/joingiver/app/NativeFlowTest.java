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
    private static final class Fixture implements GiverApi.Transport {
        volatile JSONObject submitted;
        volatile boolean profileOpened, radar, pinned, followed, portraitRequested;
        volatile String postBody="Synthetic Canadian post",resolveUrl;
        volatile int resolveRequests,legacyRequests;
        volatile String requestedShort,resolvePath;
        volatile String ownBody="My own post", ownEdited=null;
        volatile String name="Test viewer",bio="Original bio",province="",avatarId=null;
        volatile byte[] uploaded;volatile boolean failPhotoOnce;
        final String ownDeadline=java.time.Instant.now().plusSeconds(300).toString();
        JSONObject ownPost() throws Exception {return GiverApi.json("id",ORIGINAL,"body",ownBody,"hidden",false,"removed",false,"author",viewer(),"replyToId",JSONObject.NULL,"editUntil",ownDeadline,"editedAt",ownEdited==null?JSONObject.NULL:ownEdited); }
        JSONObject viewer() throws Exception {return GiverApi.json("id",VIEWER,"handle","testviewer","displayName",name,"bio",bio,"province",province,"avatarId",avatarId==null?JSONObject.NULL:avatarId,"agePolicy",GiverApi.json("access","normal"));}
        JSONObject actor() throws Exception {return GiverApi.json("id",ACTOR,"handle","testactor","displayName","Test actor","founderBadge",true,"avatarId",ORIGINAL);}
        JSONObject post() throws Exception {return GiverApi.json("id",POST,"body",postBody,"hidden",false,"removed",false,"author",actor(),"reaction",JSONObject.NULL,"likeCount",2,"replyCount",0,"quote",GiverApi.json("id",ORIGINAL,"body","Synthetic original","authorName","Test actor","unavailable",false,"removed",false,"hidden",false));}
        @Override public JSONObject request(String method,String path,JSONObject payload,String token)throws Exception{
            if(path.equals("/api/auth/login"))return GiverApi.json("ok",true);
            if(path.equals("/api/me")&&method.equals("PATCH")){
                assertEquals("fixture-token",token);assertEquals(3,payload.length());
                name=payload.getString("displayName");bio=payload.getString("bio");province=payload.getString("location");return GiverApi.json("ok",true);
            }
            if(path.equals("/api/me"))return GiverApi.json("csrf","fixture-token","user",viewer());
            if(path.equals("/api/me/avatar")&&method.equals("DELETE")){
                assertEquals("fixture-token",token);avatarId=null;return GiverApi.json("ok",true,"avatarId",JSONObject.NULL);
            }
            if(path.equals("/api/feed?tab=latest"))return GiverApi.json("posts",new JSONArray().put(post()));
            if(path.equals("/api/facebook/resolve-share")||path.equals("/api/tiktok/resolve-share")){
                legacyRequests++;throw new AssertionError("Viewer-side resolution is forbidden");
            }
            if(path.equals("/api/share/convert")&&method.equals("POST")){
                assertEquals("fixture-token",token);assertEquals(2,payload.length());assertTrue(payload.getBoolean("consent"));
                requestedShort=payload.getString("url");resolvePath=path;resolveRequests++;
                SocialVideo shortLink=SocialVideo.parse(requestedShort);assertNotNull(shortLink);assertTrue(shortLink.shortLink);assertEquals(shortLink.url,requestedShort);
                return GiverApi.json("url",resolveUrl==null?JSONObject.NULL:resolveUrl);
            }
            if(path.equals("/api/posts")&&method.equals("POST")){
                assertEquals("fixture-token",token);assertFalse(ComposeShareLinks.inspect(payload.getString("body")).blocked);submitted=payload;return GiverApi.json("ok",true);
            }
            if(path.equals("/api/notifications?followers=1&radar=1"))return GiverApi.json("items",new JSONArray().put(GiverApi.json("kind",radar?"radar":"reaction","handle","testactor","actorProfile",actor().put("followStatus",followed?"accepted":JSONObject.NULL),"postId",POST,"unread",true)));
            if(path.equals("/api/users/testactor/relate")&&method.equals("POST")){
                assertEquals("fixture-token",token);String action=payload.getString("action");if(action.equals("follow")){assertEquals(ACTOR,payload.getString("notificationActorId"));assertFalse(followed);followed=true;return GiverApi.json("status","accepted");}assertTrue(action.equals("radar-on")||action.equals("radar-off"));radar=action.equals("radar-on");return GiverApi.json("radar",radar);
            }
            if(path.equals("/api/users/testactor?tab=posts")){profileOpened=true;return GiverApi.json("profile",GiverApi.json("id",ACTOR,"handle","testactor","displayName","Test actor","canView",true,"followStatus","accepted","radar",radar),"posts",new JSONArray());}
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
        @Override public byte[] avatar(String path)throws Exception{
            if(path.equals("/api/avatars/testviewer?v="+ORIGINAL))return uploaded;
            assertEquals("/api/avatars/testactor?v="+ORIGINAL,path);portraitRequested=true;
            android.graphics.Bitmap photo=android.graphics.Bitmap.createBitmap(32,32,android.graphics.Bitmap.Config.ARGB_8888);
            photo.eraseColor(0xff4c7396);java.io.ByteArrayOutputStream out=new java.io.ByteArrayOutputStream();
            photo.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);photo.recycle();return out.toByteArray();
        }
        @Override public void clear(){}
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
        scenario.onActivity(a->{View v=find(a.getWindow().getDecorView(),hint,true);assertTrue(v instanceof EditText);((EditText)v).setText(text);});
    }
    private View findClickable(View root,String text){
        if(root.getVisibility()!=View.VISIBLE)return null;
        if(root.isClickable()&&((root.getContentDescription()!=null&&text.contentEquals(root.getContentDescription()))||(root instanceof TextView&&text.contentEquals(((TextView)root).getText()))))return root;
        if(root instanceof ViewGroup){ViewGroup g=(ViewGroup)root;for(int i=0;i<g.getChildCount();i++){View v=findClickable(g.getChildAt(i),text);if(v!=null)return v;}}
        return null;
    }
    private void click(ActivityScenario<MainActivity> scenario,String title){
        scenario.onActivity(a->{
            View v=findClickable(a.getWindow().getDecorView(),title);assertNotNull("Visible clickable control missing: "+title,v);
            if(v instanceof android.widget.CompoundButton){
                android.widget.CompoundButton toggle=(android.widget.CompoundButton)v;boolean before=toggle.isChecked();
                // CompoundButton.performClick toggles state but can return false without an OnClickListener.
                toggle.performClick();assertNotEquals("Checkbox did not toggle: "+title,before,toggle.isChecked());
            }else assertTrue("Control did not handle click: "+title,v.performClick());
        });
    }
    private boolean hasPortrait(View root){
        if(root instanceof android.widget.ImageView&&((android.widget.ImageView)root).getDrawable()!=null&&root.getParent() instanceof android.widget.FrameLayout)return true;
        if(root instanceof ViewGroup){ViewGroup g=(ViewGroup)root;for(int i=0;i<g.getChildCount();i++)if(hasPortrait(g.getChildAt(i)))return true;}
        return false;
    }
    private void checkFeedLayout(ActivityScenario<MainActivity> scenario,Fixture fixture)throws Exception{
        awaitText(scenario,"1st 100");
        scenario.onActivity(a->{
            for(String title:new String[]{"Home","Search","Alerts","Messages","Saved","Privacy"}){
                View button=findClickable(a.getWindow().getDecorView(),title);assertNotNull(title,button);
                android.graphics.Rect bounds=new android.graphics.Rect();assertTrue(title,button.getGlobalVisibleRect(bounds));
                assertTrue(title+" is clipped",bounds.width()>=button.getWidth()-2&&bounds.height()>=button.getHeight()-2);
                assertTrue(((TextView)button).getCompoundDrawables()[1]!=null);
            }
            assertTrue(findClickable(a.getWindow().getDecorView(),"Home").isSelected());
        });
        for(int i=0;i<60;i++){AtomicBoolean visible=new AtomicBoolean();scenario.onActivity(a->visible.set(hasPortrait(a.getWindow().getDecorView())));if(visible.get()){assertTrue(fixture.portraitRequested);return;}Thread.sleep(100);}
        fail("Synthetic profile portrait never rendered");
    }
    private void screenshot(String name)throws Exception{
        assertTrue(name.equals("giver-feed")||name.equals("giver-alerts"));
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
            click(scenario,"My profile");awaitText(scenario,"Edit post");click(scenario,"Edit post");
            edit(scenario,"Edit post text","https://fb.watch/Synthetic123/?rdid=discard");
            awaitText(scenario,ComposeShareLinks.CONSENT);assertDraftSubmit(scenario,"Edit post text","Save changes",false);
            fixture.resolveUrl="https://www.facebook.com/reel/987654321012345/";
            clickInDraft(scenario,"Edit post text","Convert Facebook link privately");awaitText(scenario,ComposeShareLinks.READY);
            assertEquals("My own post",fixture.ownBody);assertDraftSubmit(scenario,"Edit post text","Save changes",true);
            clickInDraft(scenario,"Edit post text","Save changes");awaitText(scenario,fixture.resolveUrl);
            assertEquals(fixture.resolveUrl,fixture.ownBody);assertEquals(0,fixture.legacyRequests);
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
            awaitText(scenario,"Edit post");click(scenario,"Edit post");edit(scenario,"Edit post text","My corrected post");click(scenario,"Save changes");awaitText(scenario,"My corrected post");awaitText(scenario,"Edited");assertEquals("My corrected post",fixture.ownBody);
        }
    }
}
