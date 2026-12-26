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
        volatile String ownBody="My own post", ownEdited=null;
        final String ownDeadline=java.time.Instant.now().plusSeconds(300).toString();
        JSONObject ownPost() throws Exception {return GiverApi.json("id",ORIGINAL,"body",ownBody,"hidden",false,"removed",false,"author",viewer(),"replyToId",JSONObject.NULL,"editUntil",ownDeadline,"editedAt",ownEdited==null?JSONObject.NULL:ownEdited); }
        JSONObject viewer() throws Exception {return GiverApi.json("id",VIEWER,"handle","testviewer","displayName","Test viewer","agePolicy",GiverApi.json("access","normal"));}
        JSONObject actor() throws Exception {return GiverApi.json("id",ACTOR,"handle","testactor","displayName","Test actor","founderBadge",true,"avatarId",ORIGINAL);}
        JSONObject post() throws Exception {return GiverApi.json("id",POST,"body","Synthetic Canadian post","hidden",false,"removed",false,"author",actor(),"reaction",JSONObject.NULL,"likeCount",2,"replyCount",0,"quote",GiverApi.json("id",ORIGINAL,"body","Synthetic original","authorName","Test actor","unavailable",false,"removed",false,"hidden",false));}
        @Override public JSONObject request(String method,String path,JSONObject payload,String token)throws Exception{
            if(path.equals("/api/auth/login"))return GiverApi.json("ok",true);
            if(path.equals("/api/me"))return GiverApi.json("csrf","fixture-token","user",viewer());
            if(path.equals("/api/feed?tab=latest"))return GiverApi.json("posts",new JSONArray().put(post()));
            if(path.equals("/api/posts")&&method.equals("POST")){
                assertEquals("fixture-token",token);submitted=payload;return GiverApi.json("ok",true);
            }
            if(path.equals("/api/notifications?followers=1&radar=1"))return GiverApi.json("items",new JSONArray().put(GiverApi.json("kind",radar?"radar":"reaction","handle","testactor","actorProfile",actor().put("followStatus",followed?"accepted":JSONObject.NULL),"postId",POST,"unread",true)));
            if(path.equals("/api/users/testactor/relate")&&method.equals("POST")){
                assertEquals("fixture-token",token);String action=payload.getString("action");if(action.equals("follow")){assertEquals(ACTOR,payload.getString("notificationActorId"));assertFalse(followed);followed=true;return GiverApi.json("status","accepted");}assertTrue(action.equals("radar-on")||action.equals("radar-off"));radar=action.equals("radar-on");return GiverApi.json("radar",radar);
            }
            if(path.equals("/api/users/testactor?tab=posts")){profileOpened=true;return GiverApi.json("profile",GiverApi.json("id",ACTOR,"handle","testactor","displayName","Test actor","canView",true,"followStatus","accepted","radar",radar),"posts",new JSONArray());}
            if(path.equals("/api/users/testviewer?tab=posts"))return GiverApi.json("profile",GiverApi.json("id",VIEWER,"handle","testviewer","displayName","Test viewer","canView",true,"pinning",true,"pinnedPostId",pinned?ORIGINAL:JSONObject.NULL),"posts",new JSONArray().put(ownPost()));
            if(path.equals("/api/posts/"+ORIGINAL+"/pin")){
                assertEquals("fixture-token",token); assertTrue(method.equals("POST")||method.equals("DELETE"));pinned=method.equals("POST");return GiverApi.json("ok",true);
            }
            if(path.equals("/api/posts/"+ORIGINAL)&&method.equals("POST")){assertEquals("fixture-token",token);assertTrue(payload.isNull("expectedEditedAt"));ownBody=payload.getString("body");ownEdited=java.time.Instant.now().toString();return GiverApi.json("post",ownPost());}
            if(path.equals("/api/posts/"+ORIGINAL))return GiverApi.json("post",GiverApi.json("id",ORIGINAL,"body","Original opened","hidden",false,"removed",false,"author",actor()),"replies",new JSONArray());
            throw new AssertionError("Unexpected synthetic API route: "+path);
        }
        @Override public byte[] avatar(String path)throws Exception{
            assertEquals("/api/avatars/testactor?v="+ORIGINAL,path);portraitRequested=true;
            android.graphics.Bitmap photo=android.graphics.Bitmap.createBitmap(32,32,android.graphics.Bitmap.Config.ARGB_8888);
            photo.eraseColor(0xff4c7396);java.io.ByteArrayOutputStream out=new java.io.ByteArrayOutputStream();
            photo.compress(android.graphics.Bitmap.CompressFormat.PNG,100,out);photo.recycle();return out.toByteArray();
        }
        @Override public void clear(){}
    }
    private View find(View root,String text,boolean hint){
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
        if(root.isClickable()&&((root.getContentDescription()!=null&&text.contentEquals(root.getContentDescription()))||(root instanceof TextView&&text.contentEquals(((TextView)root).getText()))))return root;
        if(root instanceof ViewGroup){ViewGroup g=(ViewGroup)root;for(int i=0;i<g.getChildCount();i++){View v=findClickable(g.getChildAt(i),text);if(v!=null)return v;}}
        return null;
    }
    private void click(ActivityScenario<MainActivity> scenario,String title){
        scenario.onActivity(a->{View v=findClickable(a.getWindow().getDecorView(),title);assertNotNull(title,v);assertTrue(v.performClick());});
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
