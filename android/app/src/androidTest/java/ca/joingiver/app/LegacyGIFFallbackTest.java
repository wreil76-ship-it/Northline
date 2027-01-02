package ca.joingiver.app;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.PatternMatcher;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.lang.reflect.Field;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import static org.junit.Assert.*;

/** API26/27 fallback, synthetic transport and no external-storage file or permission.
 * Intercept the exact first-party browser intent; never open any website. */
@RunWith(AndroidJUnit4.class)
public class LegacyGIFFallbackTest {
    private static final String VIEWER="00000000-0000-4000-8000-000000000101";
    private static final String AUTHOR="00000000-0000-4000-8000-000000000102";
    private static final String POST="00000000-0000-4000-8000-000000000103";
    private static final String ASSET="00000000-0000-4000-8000-000000000104";

    private static final class Fixture implements GiverApi.Transport {
        final AtomicInteger gifReads=new AtomicInteger(),gifUploads=new AtomicInteger();
        @Override public boolean mayRestoreSession(){return true;}
        @Override public void clear(){}
        @Override public JSONObject request(String method,String path,JSONObject body,String csrf)throws Exception{
            assertEquals("GET",method);
            if(path.equals("/api/me"))return GiverApi.json("csrf","synthetic-token","user",GiverApi.json(
                "id",VIEWER,"handle","fixtureviewer","displayName","Fixture Viewer","agePolicy",GiverApi.json("access","normal"),"visibility","public"));
            if(path.equals("/api/notifications?unread=1&followers=1&radar=1&moderation=1"))return GiverApi.json("unread",0);
            if(path.equals("/api/feed?tab=latest"))return GiverApi.json("posts",new JSONArray().put(GiverApi.json(
                "id",POST,"body","Synthetic approved GIF on legacy Android","hidden",false,"removed",false,
                "author",GiverApi.json("id",AUTHOR,"handle","fixtureauthor","displayName","Fixture Author"),
                "communityGif",GiverApi.json("id",ASSET,"title","GIF","status","approved","width",16,"height",16),
                "replyCount",0,"likeCount",0,"reaction",JSONObject.NULL)));
            throw new AssertionError("Unexpected synthetic GET: "+path);
        }
        @Override public byte[] communityGIFBytes(String id,String postId){
            gifReads.incrementAndGet();throw new AssertionError("Legacy platform must never fetch animation bytes.");
        }
        @Override public JSONObject uploadPrivateGIF(byte[] gif,String csrf){
            gifUploads.incrementAndGet();throw new AssertionError("No GIF upload belongs to this test.");
        }
    }
    private Button fallbackButton(View view){
        if(view instanceof Button&&"Open GIF in browser".contentEquals(((Button)view).getText())&&view.isShown())return (Button)view;
        if(view instanceof ViewGroup){ViewGroup group=(ViewGroup)view;for(int i=0;i<group.getChildCount();i++){Button b=fallbackButton(group.getChildAt(i));if(b!=null)return b;}}
        return null;
    }
    @Test public void approvedGifOpensExplicitBrowserInsteadOfStaticDecode()throws Exception{
        Assume.assumeTrue(Build.VERSION.SDK_INT==26||Build.VERSION.SDK_INT==27);
        Fixture fixture=new Fixture();
        Field factory=MainActivity.class.getDeclaredField("apiFactory");factory.setAccessible(true);
        Object previous=factory.get(null);factory.set(null,(Function<Context,GiverApi>)context->new GiverApi(fixture));
        Instrumentation instrumentation=InstrumentationRegistry.getInstrumentation();
        IntentFilter filter=new IntentFilter(Intent.ACTION_VIEW);
        filter.addDataScheme("https");filter.addDataAuthority("joingiver.ca",null);
        filter.addDataPath("/p/"+POST,PatternMatcher.PATTERN_LITERAL);
        Instrumentation.ActivityMonitor monitor=instrumentation.addMonitor(filter,new Instrumentation.ActivityResult(Activity.RESULT_OK,null),true);
        try(ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)){
            final AtomicReference<Button> found=new AtomicReference<>();
            for(int n=0;n<80&&found.get()==null;n++){scenario.onActivity(a->found.set(fallbackButton(a.getWindow().getDecorView())));if(found.get()==null)Thread.sleep(100);}
            assertNotNull("Legacy SDK must offer a browser fallback after rendering the authorized post.",found.get());
            scenario.onActivity(a->{
                Button b=fallbackButton(a.getWindow().getDecorView());assertNotNull(b);assertTrue(b.isEnabled());
                b.requestRectangleOnScreen(new android.graphics.Rect(0,0,b.getWidth(),b.getHeight()),true);
                assertTrue(b.performClick());
            });
            for(int n=0;n<20&&monitor.getHits()==0;n++)Thread.sleep(50);
            assertEquals("Exactly one intercepted first-party browser intent.",1,monitor.getHits());
            assertEquals(0,fixture.gifReads.get());assertEquals(0,fixture.gifUploads.get());
        }finally{
            instrumentation.removeMonitor(monitor);factory.set(null,previous);
        }
    }
}
