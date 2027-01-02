package ca.joingiver.app;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.ActivityNotFoundException;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.ColorFilter;
import android.graphics.PixelFormat;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.text.TextUtils;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.MotionEvent;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.*;
import org.json.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends ComponentActivity {
    private int BG=0xff10141b, CARD=0xff181f28, TEXT=0xfff3f5f8, MUTED=0xffaab6c4, RED=0xffb84150, ACCENT=0xffff7c88, LINE=0xff303945, GOLD=0xffffd675, GOLD_INK=0xff30200a;
    private final ExecutorService executor=Executors.newSingleThreadExecutor();
    private final java.util.concurrent.ThreadPoolExecutor avatarExecutor=new java.util.concurrent.ThreadPoolExecutor(2,2,30,java.util.concurrent.TimeUnit.SECONDS,new java.util.concurrent.ArrayBlockingQueue<>(24),new java.util.concurrent.ThreadPoolExecutor.DiscardPolicy());
    private static java.util.function.Function<android.content.Context,GiverApi> apiFactory=GiverApi::new;
    private GiverApi api;
    private JSONObject viewer;
    private LinearLayout root, content;
    private TextView status;
    private ScrollView scroll;
    private boolean busy, destroyed, canada;
    private String tab="latest", currentTitle="";
    private boolean lightTheme;
    private Button alertButton;
    private FrameLayout homeViewport;
    private LinearLayout homeFeed;
    private final java.util.ArrayList<HomePostRow> homeRows=new java.util.ArrayList<>();
    private LinearLayout homeSheet;
    private View homeScrim;
    private EditText homeEditor;
    private boolean homeComposerOpen;
    private PhotoDraftSnapshot homeDraft;
    private final java.util.LinkedHashMap<String,Long> campfireSeen=new java.util.LinkedHashMap<>();
    private String campfireOwner="";
    private long touchEpoch;
    private float touchDownX,touchDownY;
    private boolean touchMoved;
    @Override public boolean dispatchTouchEvent(MotionEvent event){
        switch(event.getActionMasked()){
            case MotionEvent.ACTION_DOWN:touchDownX=event.getX();touchDownY=event.getY();touchMoved=false;break;
            case MotionEvent.ACTION_MOVE:if(!touchMoved&&(Math.abs(event.getX()-touchDownX)>ViewConfiguration.get(this).getScaledTouchSlop()||Math.abs(event.getY()-touchDownY)>ViewConfiguration.get(this).getScaledTouchSlop())){touchMoved=true;touchEpoch++;}break;
        }
        return super.dispatchTouchEvent(event);
    }
    private void applyAppearance(){
        lightTheme=getSharedPreferences("giver-appearance",MODE_PRIVATE).getBoolean("light",false);
        BG=lightTheme?0xfff4f5f7:0xff10141b; CARD=lightTheme?0xffffffff:0xff181f28;
        TEXT=lightTheme?0xff18212d:0xfff3f5f8; MUTED=lightTheme?0xff53606e:0xffaab6c4;
        LINE=lightTheme?0xffd4d8de:0xff303945; ACCENT=lightTheme?0xffa92939:0xffff7c88;
        getWindow().setStatusBarColor(CARD);getWindow().setNavigationBarColor(CARD);
        getWindow().getDecorView().setSystemUiVisibility(lightTheme?(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR):0);
    }
    private AlertDialog.Builder dialog(){return new AlertDialog.Builder(this,lightTheme?android.R.style.Theme_Material_Light_Dialog_Alert:android.R.style.Theme_Material_Dialog_Alert);}
    private void changeAppearance(){
        if(busy)return;
        if(!routeKey.startsWith("home:")){
            dialog().setTitle("Change appearance?").setMessage("This returns Home. Cancel to keep working on your current screen.").setNegativeButton("Cancel",null).setPositiveButton("Change",(d,i)->{if(!busy){getSharedPreferences("giver-appearance",MODE_PRIVATE).edit().putBoolean("light",!lightTheme).apply();applyAppearance();home();}}).show();return;
        }
        getSharedPreferences("giver-appearance",MODE_PRIVATE).edit().putBoolean("light",!lightTheme).apply();
        applyAppearance();refreshPreservingPostScroll(this::home);
    }
    private void accountMenu(){
        if(viewer==null||!Contract.normalAccess(viewer))return;
        final String member=owner(); final LinearLayout expected=root;
        java.util.ArrayList<String> names=new java.util.ArrayList<>();
        java.util.ArrayList<Runnable> actions=new java.util.ArrayList<>();
        names.add("My profile");actions.add(()->profile(viewer.optString("handle"),null));
        names.add("Privacy");actions.add(this::privacy);
        names.add("Safety");actions.add(this::privacy);
        names.add("Cabins");actions.add(this::cabins);
        names.add("Jukebox");actions.add(this::jukebox);
        names.add("Charter");actions.add(()->site("/charter"));names.add("Support");actions.add(()->site("/support"));
        names.add("Local Alerts");actions.add(()->site("/local-alerts"));
        if(viewer.optBoolean("podcastPilot")){names.add("Podcast Hub");actions.add(()->site("/podcasts"));}
        if("moderator".equals(viewer.optString("role"))||viewer.optBoolean("isAdmin")){names.add("Mod tools");actions.add(()->site("/moderation"));names.add("Context reviews");actions.add(()->site("/context-review"));}
        if(viewer.optBoolean("isAdmin")){names.add("Admin");actions.add(()->site("/admin"));}
        names.add(lightTheme?"Dark theme":"Light theme");actions.add(this::changeAppearance);
        if(routeKey.startsWith("home:")){names.add("Refresh");actions.add(()->refreshPreservingPostScroll(this::home));}
        names.add("Sign out");actions.add(this::logout);
        dialog().setTitle("Account menu").setItems(names.toArray(new String[0]),(d,i)->{if(!busy&&expected==root&&member.equals(owner()))actions.get(i).run();}).setNegativeButton("Close",null).show();
    }
    private void saveHomeDraft(){
        if(viewer==null||!Contract.normalAccess(viewer)){homeDraft=null;homeComposerOpen=false;campfireSeen.clear();campfireOrder.clear();campfireOwner="";return;}
        if(homeDraft!=null&&!owner().equals(homeDraft.owner)){homeDraft=null;homeComposerOpen=false;}
        if(homeEditor==null)return;
        for(PhotoDraft d:photoDrafts)if(d.draft==homeEditor&&owner().equals(d.owner)){
            homeDraft=new PhotoDraftSnapshot(owner(),"home",d.draft.getText().toString(),d.snapshot(),d.video,d.gif);break;
        }
    }
    private void toggleHomeComposer(boolean open){
        if(homeSheet==null||busy)return;
        homeComposerOpen=open;
        homeSheet.setVisibility(open?View.VISIBLE:View.GONE);if(homeOverlay!=null)homeOverlay.setVisibility(open?View.VISIBLE:View.GONE);homeScrim.setVisibility(open?View.VISIBLE:View.GONE);
        scroll.setImportantForAccessibility(open?View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS:View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        if(!open){
            if(homeEditor!=null){((android.view.inputmethod.InputMethodManager)getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(homeEditor.getWindowToken(),0);homeEditor.clearFocus();}
            root.requestFocus();
        }else if(homeEditor!=null){homeEditor.requestFocus();}
    }
    private void attachHomeComposer(){
        if(homeViewport==null)return;
        homeScrim=new View(this);homeScrim.setBackgroundColor(0x88000000);homeScrim.setContentDescription("Close composer");
        homeScrim.setOnClickListener(v->toggleHomeComposer(false));
        homeViewport.addView(homeScrim,new FrameLayout.LayoutParams(-1,-1));homeScrim.setVisibility(View.GONE);
        ScrollView editorScroll=new ScrollView(this); editorScroll.setFillViewport(false);
        homeSheet=column();homeSheet.setBackgroundColor(CARD);homeSheet.setPadding(dp(8),dp(4),dp(8),dp(8));
        LinearLayout head=horizontal();TextView title=heading("New post");head.addView(title,new LinearLayout.LayoutParams(0,-2,1));head.addView(flatButton("Close composer",MUTED,()->toggleHomeComposer(false)));add(homeSheet,head);
        homeEditor=composer(homeSheet,"What’s the word, eh?",null,null,()->{homeComposerOpen=false;homeDraft=null;toggleHomeComposer(false);refreshHomePosts(capturePostScroll());});
        editorScroll.addView(homeSheet,new ScrollView.LayoutParams(-1,-2));
        FrameLayout.LayoutParams lp=new FrameLayout.LayoutParams(-1,-1,Gravity.BOTTOM);homeViewport.addView(editorScroll,lp);
        // Hide the entire overlay (including its touch surface) while closed.
        editorScroll.setVisibility(View.GONE);
        homeSheet.setVisibility(View.GONE);
        if(homeDraft!=null&&owner().equals(homeDraft.owner)){
            homeEditor.setText(homeDraft.text);
            for(PhotoDraft d:photoDrafts)if(d.draft==homeEditor){d.items.addAll(homeDraft.photos);d.video=homeDraft.video;d.gif=homeDraft.gif;d.update();break;}
        }
        final View overlay=editorScroll;
        homeOverlay=overlay;
        toggleHomeComposer(homeComposerOpen);
    }
    private View homeOverlay;
    private final java.util.ArrayList<String> campfireOrder=new java.util.ArrayList<>();
    private boolean stableCampfire;
    private void regionChip(LinearLayout row,String title,boolean selected,Runnable click){Button b=button(title,click,false);b.setSelected(selected);b.setTextColor(selected?ACCENT:MUTED);LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-2,-2);lp.setMarginEnd(dp(6));row.addView(b,lp);}
    private void feedTab(LinearLayout bar,String title,String value){
        LinearLayout slot=column();Button b=flatButton(title,tab.equals(value)?ACCENT:MUTED,()->{tab=value;home();});
        b.setSelected(tab.equals(value));b.setTypeface(null,tab.equals(value)?Typeface.BOLD:Typeface.NORMAL);add(slot,b);
        View line=new View(this);line.setBackgroundColor(tab.equals(value)?ACCENT:Color.TRANSPARENT);slot.addView(line,new LinearLayout.LayoutParams(-1,dp(2)));bar.addView(slot,new LinearLayout.LayoutParams(0,-2,1));
    }
    private void recordCampfireVisible(){
        if(!"campfire".equals(tab)||!routeKey.startsWith("home:")||scroll==null||!scroll.isLaidOut()||busy||pendingAnchor!=null||homeComposerOpen||!foreground||!owner().equals(campfireOwner))return;
        int[] viewport=new int[2],point=new int[2];scroll.getLocationOnScreen(viewport);int top=viewport[1],bottom=top+scroll.getHeight();long now=System.currentTimeMillis();
        for(PostMarker item:postMarkers){View v=item.view;if(!v.isShown()||!v.isAttachedToWindow()||v.getHeight()==0)continue;v.getLocationOnScreen(point);
            int visible=Math.min(bottom,point[1]+v.getHeight())-Math.max(top,point[1]);
            if(visible>0&&visible>=Math.min(v.getHeight(),scroll.getHeight())/2){campfireSeen.remove(item.id);campfireSeen.put(item.id,now);}
        }
        while(campfireSeen.size()>250)campfireSeen.remove(campfireSeen.keySet().iterator().next());
    }
    private JSONArray campfire(JSONArray rows){
        if(rows==null)return rows;
        String member=owner();if(!member.equals(campfireOwner)){campfireSeen.clear();campfireOrder.clear();campfireOwner=member;}
        long now=System.currentTimeMillis();campfireSeen.entrySet().removeIf(e->now-e.getValue()>7L*24*60*60*1000);
        java.util.ArrayList<JSONObject> fresh=new java.util.ArrayList<>(),rest=new java.util.ArrayList<>();
        for(int i=0;i<rows.length();i++){JSONObject p=rows.optJSONObject(i);if(!Contract.visiblePost(p))continue;
            if(HomeParity.fresh(p.optString("createdAt"),now)&&!campfireSeen.containsKey(p.optString("id")))fresh.add(p);else rest.add(p);}
        JSONArray result=new JSONArray();String author="";
        if(stableCampfire){
            java.util.LinkedHashMap<String,JSONObject> current=new java.util.LinkedHashMap<>();
            for(int i=0;i<rows.length();i++){JSONObject p=rows.optJSONObject(i);if(Contract.visiblePost(p))current.put(p.optString("id"),p);}
            for(String id:campfireOrder){JSONObject p=current.remove(id);if(p!=null)result.put(p);}
            for(JSONObject p:current.values())result.put(p);
            campfireOrder.clear();for(int i=0;i<result.length();i++)campfireOrder.add(result.optJSONObject(i).optString("id"));
            return result;
        }
        while(!fresh.isEmpty()){int pick=0;for(int i=0;i<Math.min(4,fresh.size());i++)if(!author.equals(fresh.get(i).optJSONObject("author").optString("id"))){pick=i;break;}
            JSONObject p=fresh.remove(pick);author=p.optJSONObject("author").optString("id");result.put(p);}
        for(JSONObject p:rest)result.put(p);
        campfireOrder.clear();for(int i=0;i<result.length();i++)campfireOrder.add(result.optJSONObject(i).optString("id"));
        while(campfireSeen.size()>250)campfireSeen.remove(campfireSeen.keySet().iterator().next());
        return result;
    }
    private Runnable refresh=()->{};
    private String newsRegion="canada";
    private final android.os.Handler sectionHandler=new android.os.Handler(android.os.Looper.getMainLooper());
    private Runnable sectionTimer;
    private EditText[] jukeboxFields;
    private String jukeboxOwner;
    private EditText cabinDraft;
    private String cabinDraftOwner;
    private EditText accountDeletionPassword;
    private EditText loginPasswordField;
    private ImageButton loginPasswordEye;
    private CheckBox accountDeletionConfirmation;
    private void stopSectionTimer(){if(sectionTimer!=null)sectionHandler.removeCallbacks(sectionTimer);sectionTimer=null;}
    private boolean hasActiveDraft(View view){
        if(view instanceof EditText&&(((EditText)view).length()>0||view.hasFocus()||selectedPhotos((EditText)view)))return true;
        if(view instanceof ViewGroup){ViewGroup g=(ViewGroup)view;for(int i=0;i<g.getChildCount();i++)if(hasActiveDraft(g.getChildAt(i)))return true;}
        return false;
    }
    private void scheduleSectionRefresh(long interval,Runnable action){
        stopSectionTimer();
        final LinearLayout expected=root;final String route=routeKey;
        sectionTimer=new Runnable(){@Override public void run(){
            if(destroyed||root!=expected||!route.equals(routeKey)||sectionTimer!=this)return;
            if(foreground&&!busy&&activeGallery==null&&!hasActiveDraft(content)&&preservedPhotoDrafts.isEmpty()&&scroll!=null&&scroll.getScrollY()==0){sectionTimer=null;action.run();}
            else sectionHandler.postDelayed(this,interval);
        }};
        sectionHandler.postDelayed(sectionTimer,interval);
    }
    private String routeKey="";
    private final java.util.ArrayList<PostMarker> postMarkers=new java.util.ArrayList<>();
    private static final class PostMarker {
        final String id;final View view;
        PostMarker(String id,View view){this.id=id;this.view=view;}
    }
    private static final class PostOffset {
        final String id;final int offset;
        PostOffset(String id,int offset){this.id=id;this.offset=offset;}
    }
    private static final class ScrollAnchor {
        final String owner,route;final int fallbackY;final java.util.ArrayList<PostOffset> visible;
        ScrollAnchor(String owner,String route,int fallbackY,java.util.ArrayList<PostOffset> visible){
            this.owner=owner;this.route=route;this.fallbackY=fallbackY;this.visible=visible;
        }
    }
    // Only one ephemeral Home → thread return; no posts, drafts or credentials stored.
    private ScrollAnchor threadReturnAnchor;
    private long threadReturnAt;
    private boolean openingPostThread;
    private void clearThreadReturn(){threadReturnAnchor=null;threadReturnAt=0;}
    private void openPostThread(String id){
        if(busy||!Contract.validId(id))return;
        if(routeKey.startsWith("home:")){
            threadReturnAnchor=capturePostScroll();
            threadReturnAt=android.os.SystemClock.elapsedRealtime();
        }else if(!routeKey.startsWith("thread:"))clearThreadReturn();
        openingPostThread=true;
        try{thread(id);}finally{openingPostThread=false;}
    }
    private void returnFromThreadOrHome(){
        if(busy&&routeKey.startsWith("thread:"))return;
        ScrollAnchor anchor=threadReturnAnchor;
        long age=android.os.SystemClock.elapsedRealtime()-threadReturnAt;
        clearThreadReturn();
        if(!routeKey.startsWith("thread:")||anchor==null||age<0||age>30*60*1000L||
            viewer==null||!Contract.normalAccess(viewer)||!anchor.owner.equals(viewer.optString("id"))||
            !anchor.route.equals("home:"+tab+":"+canada)){
            home();return;
        }
        // Same guarded fresh-render path as the existing mutation restoration.
        // Never reinsert cached post views; only match IDs in the new feed.
        cancelAnchor();pendingAnchor=anchor;preservingScreen=true;
        try{home();}finally{
            preservingScreen=false;
            if(pendingAnchor==anchor&&anchorScope(anchor)){pendingAnchorRoot=root;restoreAfterRender();}
            else{cancelAnchor();scheduleVideoScan();}
        }
    }
    private ScrollAnchor pendingAnchor;
    private LinearLayout pendingAnchorRoot;
    private boolean preservingScreen;
    private android.view.ViewTreeObserver anchorObserver;
    private android.view.ViewTreeObserver.OnPreDrawListener anchorLayout;
    private void removeAnchorListener(){
        if(anchorObserver!=null&&anchorLayout!=null&&anchorObserver.isAlive())anchorObserver.removeOnPreDrawListener(anchorLayout);
        anchorObserver=null;anchorLayout=null;
    }
    private void cancelAnchor(){
        removeAnchorListener();pendingAnchor=null;pendingAnchorRoot=null;
    }
    private ScrollAnchor capturePostScroll(){
        if(scroll==null||!scroll.isLaidOut()||scroll.getScrollY()<=0||viewer==null||!Contract.normalAccess(viewer))return null;
        String owner=viewer.optString("id");if(!Contract.validId(owner))return null;
        int[] viewport=new int[2],point=new int[2];scroll.getLocationOnScreen(viewport);
        int top=viewport[1],bottom=top+scroll.getHeight();
        java.util.ArrayList<PostOffset> visible=new java.util.ArrayList<>();
        for(PostMarker marker:new java.util.ArrayList<>(postMarkers)){
            View v=marker.view;
            if(!v.isAttachedToWindow()||!v.isShown()||v.getHeight()<=0)continue;
            v.getLocationOnScreen(point);
            if(point[1]+v.getHeight()>top&&point[1]<bottom)visible.add(new PostOffset(marker.id,point[1]-top));
        }
        visible.sort((a,b)->Integer.compare(a.offset,b.offset));
        return new ScrollAnchor(owner,routeKey,scroll.getScrollY(),visible);
    }
    private boolean anchorScope(ScrollAnchor anchor){
        return anchor!=null&&viewer!=null&&Contract.normalAccess(viewer)&&anchor.owner.equals(viewer.optString("id"))&&anchor.route.equals(routeKey);
    }
    /** Preserve only mutation-driven refreshes of the same account and logical screen. */
    private void refreshPreservingPostScroll(Runnable refreshScreen){refreshPreservingPostScroll(capturePostScroll(),refreshScreen);}
    private void refreshPreservingPostScroll(ScrollAnchor anchor,Runnable refreshScreen){
        if(anchor==null){preservingScreen=true;try{refreshScreen.run();}finally{preservingScreen=false;scheduleVideoScan();}return;}
        cancelAnchor();pendingAnchor=anchor;preservingScreen=true;
        try{refreshScreen.run();}finally{
            preservingScreen=false;
            if(pendingAnchor==anchor&&anchorScope(anchor)){pendingAnchorRoot=root;restoreAfterRender();}
            else{cancelAnchor();scheduleVideoScan();}
        }
    }
    private void restoreAfterRender(){
        ScrollAnchor anchor=pendingAnchor;
        if(anchor==null||busy||preservingScreen||anchorLayout!=null)return;
        if(pendingAnchorRoot!=root||!anchorScope(anchor)||scroll==null){cancelAnchor();scheduleVideoScan();return;}
        final ScrollView target=scroll;final LinearLayout targetRoot=root;
        anchorObserver=target.getViewTreeObserver();
        if(!anchorObserver.isAlive()){cancelAnchor();scheduleVideoScan();return;}
        final long epoch=touchEpoch;final int[] attempts={0};
        anchorLayout=()->{
            if(pendingAnchor!=anchor||pendingAnchorRoot!=targetRoot||root!=targetRoot||scroll!=target||!anchorScope(anchor)||epoch!=touchEpoch){
                cancelAnchor();scheduleVideoScan();return true;
            }
            int desired=anchor.fallbackY;int[] viewport=new int[2],point=new int[2];target.getLocationOnScreen(viewport);
            // Never resurrect old rows: only match a surviving fresh visible ID.
            outer:for(PostOffset old:anchor.visible)for(PostMarker marker:new java.util.ArrayList<>(postMarkers)){
                if(old.id.equals(marker.id)&&marker.view.isAttachedToWindow()&&marker.view.isShown()&&marker.view.getHeight()>0){
                    marker.view.getLocationOnScreen(point);desired=target.getScrollY()+point[1]-viewport[1]-old.offset;break outer;
                }
            }
            int prior=target.getScrollY();target.scrollTo(0,Math.max(0,desired));
            // If fresh layout moved the anchor, cancel this draw. Next pre-draw rechecks
            // the actual position before it can be presented. Bound retries near a short/empty feed.
            if(target.getScrollY()!=prior&&attempts[0]++<2){target.postInvalidateOnAnimation();return false;}
            cancelAnchor();scheduleVideoScan();return true;
        };
        anchorObserver.addOnPreDrawListener(anchorLayout);target.requestLayout();
    }
    private void markPost(String id,View box){
        box.setTag("post:"+id);PostMarker marker=new PostMarker(id,box);postMarkers.add(marker);
        box.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener(){
            public void onViewAttachedToWindow(View view){}
            public void onViewDetachedFromWindow(View view){postMarkers.remove(marker);}
        });
    }

    private EditProfileSession profileEditor, photoPickerTarget;
    private ActivityResultLauncher<String> photoPicker;
    private ActivityResultLauncher<androidx.activity.result.PickVisualMediaRequest> postPhotoPicker;
    private PhotoDraft postPhotoPickerTarget,videoPickerTarget;
    private ActivityResultLauncher<androidx.activity.result.PickVisualMediaRequest> postVideoPicker;
    private final java.util.ArrayList<PhotoDraft> photoDrafts=new java.util.ArrayList<>();
    private final java.util.HashMap<String,PhotoDraftSnapshot> preservedPhotoDrafts=new java.util.HashMap<>();
    private static final class PhotoDraftSnapshot {
        final String owner,route,text;final java.util.ArrayList<PendingPhoto> photos;final PostVideo.Prepared video;final PendingGIF gif;
        PhotoDraftSnapshot(String owner,String route,String text,java.util.ArrayList<PendingPhoto> photos,PostVideo.Prepared video,PendingGIF gif){this.owner=owner;this.route=route;this.text=text;this.photos=photos;this.video=video;this.gif=gif;}
    }
    private final java.util.ArrayList<PhotoCell> photoCells=new java.util.ArrayList<>();
    private final java.util.ArrayList<CommunityGIFCell> gifCells=new java.util.ArrayList<>();
    private static final class PendingGIF {
        final byte[] bytes;boolean rights;String uploadedId;
        PendingGIF(byte[] bytes){this.bytes=bytes;}
    }
    private final java.util.concurrent.ExecutorService photoExecutor=java.util.concurrent.Executors.newFixedThreadPool(2);
    private final android.os.Handler photoHandler=new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable photoScan=this::scanPhotos;
    private int photoLoads;
    private static final class PendingPhoto {
        final byte[] bytes; final android.graphics.Bitmap thumbnail; String uploadedId;
        PendingPhoto(byte[] bytes,android.graphics.Bitmap thumbnail){this.bytes=bytes;this.thumbnail=thumbnail;}
    }
    private final class PhotoDraft {
        final LinearLayout screen,holder;final String owner,key;final EditText draft;final GiverApi draftClient;final long draftEpoch;
        final java.util.ArrayList<PendingPhoto> items=new java.util.ArrayList<>();
        final Button choose,chooseVideo;final Runnable changed;PostVideo.Prepared video;PendingGIF gif;
        PhotoDraft(LinearLayout box,EditText draft,String key,Runnable changed){
            screen=root;owner=owner();draftClient=api;draftEpoch=draftClient.sessionVersion();this.key=key;this.draft=draft;this.changed=changed;holder=column();add(box,holder);
            choose=button("Choose photos or a GIF",()->choosePostPhotos(this),false);add(box,choose);
            chooseVideo=button("Choose a video",()->choosePostVideo(this),false);add(box,chooseVideo);
            add(box,label("Choose up to four photos or one video or GIF. Giv’er processes media before sharing.",13,MUTED));
            photoDrafts.add(this);
            PhotoDraftSnapshot saved=preservedPhotoDrafts.remove(key);
            if(saved!=null&&owner.equals(saved.owner)&&routeKey.equals(saved.route)){items.addAll(saved.photos);video=saved.video;gif=saved.gif;draft.setText(saved.text);update();}
            holder.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener(){
                public void onViewAttachedToWindow(View v){}
                public void onViewDetachedFromWindow(View v){items.clear();video=null;gif=null;photoDrafts.remove(PhotoDraft.this);if(postPhotoPickerTarget==PhotoDraft.this)postPhotoPickerTarget=null;if(videoPickerTarget==PhotoDraft.this)videoPickerTarget=null;}
            });
        }
        boolean current(){return !destroyed&&root==screen&&draftClient==api&&draftEpoch==draftClient.sessionVersion()&&holder.isAttachedToWindow()&&viewer!=null&&Contract.normalAccess(viewer)&&owner.equals(owner());}
        boolean hasPhotos(){return !items.isEmpty();}
        boolean hasMedia(){return hasPhotos()||video!=null||gif!=null;}
        java.util.ArrayList<PendingPhoto> snapshot(){return new java.util.ArrayList<>(items);}
        void update(){
            holder.removeAllViews();choose.setEnabled(gif==null&&video==null&&items.size()<4);chooseVideo.setEnabled(!hasMedia());
            if(gif!=null){
                add(holder,label("GIF attachment",14,TEXT));
                add(holder,label("Your GIF is not added to the public GIF library. Attaching it to a post requests safety review before other members can see it.",13,MUTED));
                CheckBox rights=new CheckBox(MainActivity.this);rights.setTextColor(TEXT);rights.setText("I made this GIF or have permission to share it.");rights.setChecked(gif.rights);
                rights.setOnCheckedChangeListener((v,checked)->{if(!busy&&current()&&gif!=null){gif.rights=checked;changed.run();}});add(holder,rights);
                add(holder,button("Remove GIF",()->{if(!busy&&current()){gif=null;changed.run();update();}},false));return;
            }
            if(video!=null){LinearLayout row=horizontal();if(video.thumbnail!=null){ImageView preview=new ImageView(MainActivity.this);preview.setContentDescription("Selected video preview");preview.setScaleType(ImageView.ScaleType.FIT_CENTER);preview.setImageBitmap(video.thumbnail);row.addView(preview,new LinearLayout.LayoutParams(dp(100),dp(80)));}LinearLayout info=column();add(info,label("Video selected · "+((video.duration+999)/1000)+" s · "+video.width+"×"+video.height,13,MUTED));add(info,button("Remove video",()->{if(current()){video=null;changed.run();update();}},false));row.addView(info,new LinearLayout.LayoutParams(0,-2,1));add(holder,row);return;}
            if(items.isEmpty())return;
            add(holder,label(items.size()+" of 4 photos selected",13,MUTED));
            for(int i=0;i<items.size();i++){
                PendingPhoto item=items.get(i);
                LinearLayout row=horizontal();android.widget.ImageView preview=new android.widget.ImageView(MainActivity.this);
                preview.setContentDescription("Selected photo "+(i+1));preview.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);preview.setImageBitmap(item.thumbnail);
                row.addView(preview,new LinearLayout.LayoutParams(dp(100),dp(80)));
                row.addView(button("Remove photo "+(i+1),()->{if(current()){items.remove(item);changed.run();update();}},false),new LinearLayout.LayoutParams(0,-2,1));add(holder,row);
            }
        }
        void clear(){items.clear();video=null;gif=null;holder.removeAllViews();}
    }


    private NativeClip activeClip;
    private final java.util.concurrent.ExecutorService clipExecutor=Executors.newFixedThreadPool(2);
    private final class NativeClip {
        final String id,owner,route;final LinearLayout screen,holder;
        final GiverApi client;final FrameLayout playerBox;final Button play,pause,close;final TextView message;
        android.view.TextureView texture;android.view.Surface surface;android.media.MediaPlayer player;
        VideoRangeSource source;boolean started,ready,playing;int generation;
        NativeClip(LinearLayout box,String id){
            this.id=id;owner=owner();screen=root;route=routeKey;client=api;
            holder=column();playerBox=new FrameLayout(MainActivity.this);playerBox.setBackgroundColor(Color.BLACK);
            add(holder,playerBox);playerBox.getLayoutParams().height=dp(220);
            message=label("Video • Tap to play",16,TEXT);message.setGravity(Gravity.CENTER);playerBox.addView(message,new FrameLayout.LayoutParams(-1,-1));
            LinearLayout controls=horizontal();play=flatButton("Play video",ACCENT,this::start);pause=flatButton("Pause video",ACCENT,this::toggle);close=flatButton("Close video",ACCENT,()->stop("Video • Tap to play"));
            controls.addView(play,new LinearLayout.LayoutParams(0,dp(48),1));controls.addView(pause,new LinearLayout.LayoutParams(0,dp(48),1));controls.addView(close,new LinearLayout.LayoutParams(0,dp(48),1));add(holder,controls);
            pause.setVisibility(View.GONE);close.setVisibility(View.GONE);add(box,holder);
            holder.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener(){
                public void onViewAttachedToWindow(View v){}
                public void onViewDetachedFromWindow(View v){stop("Video • Tap to play");}
            });
        }
        boolean current(){return !destroyed&&foreground&&activeGallery==null&&root==screen&&route.equals(routeKey)&&client==api&&viewer!=null&&Contract.normalAccess(viewer)&&owner.equals(owner())&&holder.isAttachedToWindow();}
        boolean visible(){Rect visible=new Rect();return current()&&playerBox.getGlobalVisibleRect(visible)&&visible.width()>0&&visible.height()>=Math.max(dp(40),playerBox.getHeight()/4);}
        void start(){
            if(!visible()||busy||activeClip==this)return;
            if(musicSession!=null)musicSession.closePlayer(false);
            if(activeClip!=null)activeClip.stop("Video • Tap to play");
            activeClip=this;for(VideoCard card:new java.util.ArrayList<>(videoCards))card.stop(false);videoHandler.removeCallbacks(videoScan);
            int ticket=++generation;started=true;play.setEnabled(false);pause.setVisibility(View.GONE);close.setVisibility(View.VISIBLE);message.setText("Loading video…");message.setVisibility(View.VISIBLE);
            texture=new android.view.TextureView(MainActivity.this);texture.setOpaque(true);playerBox.addView(texture,0,new FrameLayout.LayoutParams(-1,-1));
            texture.setSurfaceTextureListener(new android.view.TextureView.SurfaceTextureListener(){
                public void onSurfaceTextureAvailable(android.graphics.SurfaceTexture st,int width,int height){if(ticket!=generation||activeClip!=NativeClip.this)return;surface=new android.view.Surface(st);maybePrepare(ticket);}
                public void onSurfaceTextureSizeChanged(android.graphics.SurfaceTexture st,int w,int h){fit();}
                public boolean onSurfaceTextureDestroyed(android.graphics.SurfaceTexture st){if(ticket==generation)stop("Video • Tap to play");return true;}
                public void onSurfaceTextureUpdated(android.graphics.SurfaceTexture st){}
            });
            clipExecutor.execute(()->{
                VideoRangeSource range=null;try{range=new VideoRangeSource(client,id,client.videoSize(id));}catch(Exception ignored){}
                final VideoRangeSource reply=range;
                runOnUiThread(()->{
                    if(ticket!=generation||activeClip!=this||!visible()){if(reply!=null)reply.close();if(activeClip==this&&ticket==generation)stop("Video • Tap to play");return;}
                    if(reply==null){stop("Video unavailable. Tap Play to retry.");return;}
                    source=reply;maybePrepare(ticket);
                });
            });
        }
        void fit(){
            if(texture==null||player==null)return;
            try{float w=texture.getWidth(),h=texture.getHeight(),vw=player.getVideoWidth(),vh=player.getVideoHeight();if(w<=0||h<=0||vw<=0||vh<=0)return;
                float target=Math.min(w/vw,h/vh);android.graphics.Matrix matrix=new android.graphics.Matrix();matrix.setScale(target*vw/w,target*vh/h,w/2,h/2);texture.setTransform(matrix);
            }catch(RuntimeException ignored){}
        }
        void maybePrepare(int ticket){
            if(ticket!=generation||activeClip!=this||!visible()||surface==null||source==null||player!=null)return;
            try{
                player=new android.media.MediaPlayer();android.media.MediaPlayer expected=player;
                player.setSurface(surface);player.setAudioAttributes(new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_MEDIA).setContentType(android.media.AudioAttributes.CONTENT_TYPE_MOVIE).build());
                player.setDataSource(source);
                player.setOnVideoSizeChangedListener((p,w,h)->{if(expected==player)fit();});
                player.setOnPreparedListener(p->{
                    if(ticket!=generation||expected!=player||activeClip!=this||!visible()){if(expected==player)stop("Video • Tap to play");return;}
                    ready=true;fit();
                    try{p.start();playing=true;message.setVisibility(View.GONE);pause.setVisibility(View.VISIBLE);pause.setText("Pause video");playerBox.setContentDescription("Playing video");}
                    catch(RuntimeException e){stop("Video unavailable. Tap Play to retry.");}
                });
                player.setOnCompletionListener(p->{if(expected==player)stop("Video finished. Tap Play to replay.");});
                player.setOnErrorListener((p,what,extra)->{if(expected==player)stop("Video unavailable. Tap Play to retry.");return true;});
                player.prepareAsync();
            }catch(Exception e){stop("Video unavailable. Tap Play to retry.");}
        }
        void toggle(){
            if(!ready||player==null||activeClip!=this||!visible())return;
            try{if(playing){player.pause();playing=false;pause.setText("Resume video");playerBox.setContentDescription("Video paused");}
                else{player.start();playing=true;pause.setText("Pause video");playerBox.setContentDescription("Playing video");}
            }catch(RuntimeException e){stop("Video unavailable. Tap Play to retry.");}
        }
        void stop(String state){
            if(activeClip!=this&&!started)return;
            if(activeClip==this)activeClip=null;generation++;started=false;ready=false;
            VideoRangeSource oldSource=source;source=null;if(oldSource!=null)oldSource.close();
            android.media.MediaPlayer old=player;player=null;
            if(old!=null){
                if(playing)try{old.pause();}catch(RuntimeException ignored){}
                try{old.setSurface(null);}catch(RuntimeException ignored){}
                clipExecutor.execute(()->{try{old.release();}catch(RuntimeException ignored){}});
            }
            playing=false;if(surface!=null){surface.release();surface=null;}
            if(texture!=null){android.view.TextureView oldTexture=texture;texture=null;oldTexture.setSurfaceTextureListener(null);playerBox.removeView(oldTexture);}
            message.setText(state);message.setVisibility(View.VISIBLE);playerBox.setContentDescription(state);
            play.setEnabled(true);pause.setVisibility(View.GONE);close.setVisibility(View.GONE);
        }
    }
    private void closeNativeClip(){if(activeClip!=null)activeClip.stop("Video • Tap to play");}
    private void renderNativeClip(LinearLayout box,JSONObject data,boolean quoted){
        String id=PostVideo.visibleVideoId(data,owner(),viewer==null?"":viewer.optString("handle"),quoted);if(id!=null)new NativeClip(box,id);
    }
    private PhotoGallery activeGallery;
    private final class PhotoGallery {
        final java.util.List<String> ids;final String owner,route;final LinearLayout screen;final GiverApi client;
        final android.app.Dialog dialog;final ImageView fullPhoto;final TextView count,message;
        final Button previous,next,retry; int index;volatile int generation;volatile boolean closed;float startX,startY;
        android.graphics.Bitmap displayed;
        PhotoGallery(java.util.List<String> ids,int selected){
            this.ids=java.util.Collections.unmodifiableList(new java.util.ArrayList<>(ids));index=selected;
            owner=owner();route=routeKey;screen=root;client=api;
            dialog=new android.app.Dialog(MainActivity.this,android.R.style.Theme_Material_NoActionBar);
            dialog.requestWindowFeature(android.view.Window.FEATURE_NO_TITLE);
            dialog.setCanceledOnTouchOutside(false);
            LinearLayout layout=column();layout.setBackgroundColor(BG);layout.setPadding(dp(12),dp(12),dp(12),dp(12));
            LinearLayout top=horizontal();count=label("",18,TEXT);count.setGravity(Gravity.CENTER_VERTICAL);
            top.addView(count,new LinearLayout.LayoutParams(0,dp(48),1));Button close=flatButton("Close gallery",ACCENT,this::close);top.addView(close);add(layout,top);
            FrameLayout photoArea=new FrameLayout(MainActivity.this);photoArea.setBackgroundColor(Color.BLACK);
            fullPhoto=new ImageView(MainActivity.this);fullPhoto.setScaleType(ImageView.ScaleType.FIT_CENTER);
            photoArea.addView(fullPhoto,new FrameLayout.LayoutParams(-1,-1));
            message=label("",16,TEXT);message.setGravity(Gravity.CENTER);photoArea.addView(message,new FrameLayout.LayoutParams(-1,-1));
            layout.addView(photoArea,new LinearLayout.LayoutParams(-1,0,1));
            photoArea.setOnTouchListener((v,event)->{
                switch(event.getActionMasked()){
                    case android.view.MotionEvent.ACTION_DOWN:startX=event.getX();startY=event.getY();return true;
                    case android.view.MotionEvent.ACTION_UP:
                        float dx=event.getX()-startX,dy=event.getY()-startY;
                        if(Math.abs(dx)>=dp(48)&&Math.abs(dx)>Math.abs(dy)*1.3f)move(dx<0?1:-1);else v.performClick();
                        return true;
                    case android.view.MotionEvent.ACTION_CANCEL:return true;
                    default:return true;
                }
            });
            LinearLayout buttons=horizontal();
            previous=flatButton("Previous photo",ACCENT,()->move(-1));next=flatButton("Next photo",ACCENT,()->move(1));
            buttons.addView(previous,new LinearLayout.LayoutParams(0,dp(48),1));buttons.addView(next,new LinearLayout.LayoutParams(0,dp(48),1));add(layout,buttons);
            retry=flatButton("Retry gallery photo",ACCENT,this::load);add(layout,retry);retry.setVisibility(View.GONE);
            add(layout,label("Swipe left or right, or use Previous and Next.",13,MUTED));
            dialog.setContentView(layout);dialog.setOnDismissListener(d->close());
        }
        boolean current(){return !closed&&activeGallery==this&&foreground&&!destroyed&&root==screen&&route.equals(routeKey)&&client==api&&viewer!=null&&Contract.normalAccess(viewer)&&owner.equals(owner());}
        void show(){
            if(dialog.getWindow()!=null)dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);dialog.show();if(dialog.getWindow()!=null)dialog.getWindow().setLayout(-1,-1);
            load();
        }
        void clearBitmap(){fullPhoto.setImageDrawable(null);displayed=null;}
        void move(int delta){if(!current())return;int target=index+delta;if(target>=0&&target<ids.size()){index=target;load();}}
        void load(){
            if(!current()){close();return;}
            clearBitmap();int ticket=++generation;String selected=ids.get(index);
            String position="Photo "+(index+1)+" of "+ids.size();count.setText(position);fullPhoto.setContentDescription("Gallery "+position);
            count.announceForAccessibility(position);previous.setEnabled(index>0);next.setEnabled(index+1<ids.size());
            retry.setVisibility(View.GONE);message.setText("Loading photo…");message.setVisibility(View.VISIBLE);
            photoExecutor.execute(()->{
                if(closed||ticket!=generation)return;
                android.graphics.Bitmap result=null;
                try{result=PostPhoto.decode(client.postPhoto(selected),1600);}catch(Exception ignored){}
                final android.graphics.Bitmap bitmap=result;
                runOnUiThread(()->{
                    if(!current()||ticket!=generation){if(bitmap!=null)bitmap.recycle();return;}
                    if(bitmap==null){message.setText("Photo unavailable");retry.setVisibility(View.VISIBLE);return;}
                    displayed=bitmap;fullPhoto.setImageBitmap(displayed);message.setVisibility(View.GONE);
                });
            });
        }
        void close(){
            if(closed)return;closed=true;generation++;clearBitmap();
            if(activeGallery==this)activeGallery=null;if(dialog.isShowing())dialog.dismiss();
            if(!destroyed&&foreground&&root==screen)scheduleVideoScan();
        }
    }
    private void dismissGallery(){if(activeGallery!=null)activeGallery.close();}
    private void openGallery(PhotoCell cell,java.util.List<String> ids,int index){
        if(busy||activeGallery!=null||!cell.visible()||index<0||index>=ids.size())return;
        if(musicSession!=null)musicSession.closePlayer(false);closeNativeClip();photoHandler.removeCallbacks(photoScan);for(PhotoCell other:new java.util.ArrayList<>(photoCells))other.release();releaseCommunityGIFs();
        videoHandler.removeCallbacks(videoScan);for(VideoCard card:new java.util.ArrayList<>(videoCards))card.stop(false);
        PhotoGallery gallery=new PhotoGallery(ids,index);activeGallery=gallery;gallery.show();
    }
    private final class PhotoCell {
        final FrameLayout view;final android.widget.ImageView image;final TextView placeholder;final Button retry;
        final String owner,id,description;final LinearLayout screen;
        boolean loading,loaded,failed;int generation;
        PhotoCell(String id,String description,java.util.List<String> galleryIds,int selected){
            this.id=id;this.description=description;owner=owner();screen=root;view=new FrameLayout(MainActivity.this);
            view.setBackground(bg(BG,8));image=new android.widget.ImageView(MainActivity.this);image.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);
            image.setContentDescription(description);image.setOnClickListener(v->openGallery(this,galleryIds,selected));view.setOnClickListener(v->openGallery(this,galleryIds,selected));view.addView(image,new FrameLayout.LayoutParams(-1,-1));
            placeholder=label("Photo",13,MUTED);placeholder.setGravity(Gravity.CENTER);view.addView(placeholder,new FrameLayout.LayoutParams(-1,-1));
            retry=flatButton("Retry photo",ACCENT,this::retryLoad);
            FrameLayout.LayoutParams p=new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER);view.addView(retry,p);retry.setVisibility(View.GONE);
            photoCells.add(this);view.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener(){
                public void onViewAttachedToWindow(View v){schedulePhotoScan();}
                public void onViewDetachedFromWindow(View v){release();photoCells.remove(PhotoCell.this);}
            });
        }
        void retryLoad(){failed=false;retry.setVisibility(View.GONE);placeholder.setVisibility(View.VISIBLE);schedulePhotoScan();}
        boolean active(){return foreground&&!destroyed&&root==screen&&viewer!=null&&Contract.normalAccess(viewer)&&owner.equals(owner())&&activeGallery==null&&view.isAttachedToWindow();}
        boolean visible(){Rect bounds=new Rect();return active()&&view.getGlobalVisibleRect(bounds)&&bounds.width()>0&&bounds.height()>0;}
        void release(){
            generation++;loading=false;loaded=false;image.setImageDrawable(null);placeholder.setText("Photo");placeholder.setVisibility(View.VISIBLE);
            retry.setVisibility(failed?View.VISIBLE:View.GONE);
        }
        void load(){
            if(loading||loaded||failed||photoLoads>=2||!visible())return;
            loading=true;photoLoads++;int ticket=++generation;GiverApi client=api;placeholder.setText("Loading photo…");
            photoExecutor.execute(()->{
                android.graphics.Bitmap result=null;try{result=PostPhoto.decode(client.postPhoto(id),800);}catch(Exception ignored){}
                final android.graphics.Bitmap bitmap=result;
                runOnUiThread(()->{
                    photoLoads=Math.max(0,photoLoads-1);
                    if(ticket!=generation||client!=api||!visible()){if(bitmap!=null)bitmap.recycle();schedulePhotoScan();return;}
                    loading=false;loaded=bitmap!=null;failed=bitmap==null;
                    if(bitmap!=null){image.setImageBitmap(bitmap);placeholder.setVisibility(View.GONE);}
                    else{placeholder.setText("Photo unavailable");placeholder.setVisibility(View.VISIBLE);retry.setVisibility(View.VISIBLE);}
                    schedulePhotoScan();
                });
            });
        }
    }
    // Approved, post-scoped first-party animations. Do not fetch hidden,
    // offscreen, background or pending non-owner media, or auto-retry failures.
    private final class CommunityGIFCell {
        final String assetId,postId,member;final boolean pending;final GiverApi client;final long epoch;
        final LinearLayout screen,holder;final ImageView image;final Button play;
        Drawable animation;boolean attempted,loading,manual;int generation;
        CommunityGIFCell(LinearLayout box,String assetId,String postId,boolean pending){
            this.assetId=assetId;this.postId=postId;this.pending=pending;member=owner();client=api;epoch=client.sessionVersion();screen=root;
            holder=column();image=new ImageView(MainActivity.this);image.setScaleType(ImageView.ScaleType.FIT_CENTER);image.setContentDescription("GIF attachment");add(holder,image);
            image.getLayoutParams().height=dp(180);image.setVisibility(View.GONE);
            if(pending)add(holder,label("GIF awaiting safety review. Only you can view it.",13,MUTED));
            play=button(CommunityGIFData.supportsNative(android.os.Build.VERSION.SDK_INT)?"Play GIF":"Open GIF in browser",()->{
                if(!current())return;
                if(!CommunityGIFData.supportsNative(android.os.Build.VERSION.SDK_INT)){site("/p/"+postId);return;}
                if(animation!=null||loading){release();return;}
                manual=true;start();
            },false);add(holder,play);
            add(holder,flatButton("Report GIF",MUTED,()->{if(current()){release();reportCommunityGIF(assetId,postId);}}));
            gifCells.add(this);add(box,holder);
            holder.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener(){
                public void onViewAttachedToWindow(View v){schedulePhotoScan();}
                public void onViewDetachedFromWindow(View v){release();gifCells.remove(CommunityGIFCell.this);}
            });
        }
        boolean current(){return !destroyed&&foreground&&root==screen&&client==api&&epoch==client.sessionVersion()&&member.equals(owner())&&viewer!=null&&Contract.normalAccess(viewer)&&holder.isAttachedToWindow()&&activeGallery==null;}
        boolean visible(){Rect rect=new Rect();return current()&&holder.getGlobalVisibleRect(rect)&&rect.width()>0&&rect.height()>0;}
        void release(){
            generation++;loading=false;manual=false;
            if(animation instanceof android.graphics.drawable.Animatable)((android.graphics.drawable.Animatable)animation).stop();
            animation=null;image.setImageDrawable(null);image.setVisibility(View.GONE);
            play.setText(CommunityGIFData.supportsNative(android.os.Build.VERSION.SDK_INT)?"Play GIF":"Open GIF in browser");
        }
        void start(){
            if(!CommunityGIFData.supportsNative(android.os.Build.VERSION.SDK_INT)||loading||animation!=null||!visible()||photoLoads>=2)return;
            if(!manual&&!CommunityGIFData.mayAutoplay(android.os.Build.VERSION.SDK_INT,pending,attempted,android.animation.ValueAnimator.areAnimatorsEnabled()))return;
            int active=0;for(CommunityGIFCell c:gifCells)if(c.loading||c.animation!=null)active++;
            if(active>=2){if(manual)status.setText("Pause another GIF before playing this one.");return;}
            attempted=true;loading=true;photoLoads++;int ticket=++generation;play.setText("Stop GIF");
            photoExecutor.execute(()->{
                Drawable decoded=null;try{decoded=CommunityGIF.decode(client.communityGIFBytes(assetId,postId,epoch));}catch(Exception ignored){}
                final Drawable result=decoded;
                runOnUiThread(()->{
                    photoLoads=Math.max(0,photoLoads-1);
                    if(ticket!=generation){schedulePhotoScan();return;}if(!visible()||(!manual&&!android.animation.ValueAnimator.areAnimatorsEnabled())){release();schedulePhotoScan();return;}
                    loading=false;if(result==null){play.setText("GIF unavailable · tap to retry");return;}
                    animation=result;image.setImageDrawable(animation);image.setVisibility(View.VISIBLE);
                    ((android.graphics.drawable.Animatable)animation).start();play.setText("Stop GIF");
                });
            });
        }
        void sync(){
            if(!visible()||(!manual&&!android.animation.ValueAnimator.areAnimatorsEnabled())){if(loading||animation!=null)release();return;}
            if(CommunityGIFData.mayAutoplay(android.os.Build.VERSION.SDK_INT,pending,attempted,android.animation.ValueAnimator.areAnimatorsEnabled()))start();
        }
    }
    private void releaseCommunityGIFs(){for(CommunityGIFCell c:new java.util.ArrayList<>(gifCells))c.release();}
    private void renderCommunityGIF(LinearLayout box,JSONObject post,boolean quoted){
        JSONObject gif=CommunityGIFPolicy.asset(post,viewer,quoted);
        if(gif==null)return;
        new CommunityGIFCell(box,gif.optString("id"),post.optString("id"),"pending".equals(gif.optString("status")));schedulePhotoScan();
    }
    private void choosePostPhotos(PhotoDraft draft){
        if(busy||!draft.current()||draft.video!=null||draft.gif!=null||draft.items.size()>=4)return;
        postPhotoPickerTarget=draft;
        try{postPhotoPicker.launch(new androidx.activity.result.PickVisualMediaRequest.Builder().setMediaType(ActivityResultContracts.PickVisualMedia.ImageOnly.INSTANCE).build());}
        catch(ActivityNotFoundException e){postPhotoPickerTarget=null;status.setText("Photo picker unavailable.");}
    }
    private boolean declaredGIF(Uri uri){
        if("image/gif".equalsIgnoreCase(getContentResolver().getType(uri)))return true;
        // Inspect only the selected local file's advertised name, never transmit it.
        try(android.database.Cursor cursor=getContentResolver().query(uri,new String[]{android.provider.OpenableColumns.DISPLAY_NAME},null,null,null)){
            return cursor!=null&&cursor.moveToFirst()&&!cursor.isNull(0)&&cursor.getString(0).toLowerCase(java.util.Locale.ROOT).endsWith(".gif");
        }catch(RuntimeException ignored){return false;}
    }
    private void onPostPhotosPicked(java.util.List<Uri> uris){
        PhotoDraft draft=postPhotoPickerTarget;postPhotoPickerTarget=null;
        if(draft==null||!draft.current()||busy||draft.video!=null||draft.gif!=null||uris==null||uris.isEmpty())return;
        if(uris.size()>4-draft.items.size()){status.setText("Choose up to "+(4-draft.items.size())+" more photos.");return;}
        java.util.HashSet<Uri> unique=new java.util.HashSet<>(uris);
        if(unique.size()!=uris.size()){status.setText("Choose different photos.");return;}
        for(Uri uri:uris)if(uri==null||!"content".equals(uri.getScheme())){status.setText("Choose photos using the device photo picker.");return;}
        java.util.ArrayList<PendingPhoto> selected=new java.util.ArrayList<>();final PendingGIF[] animation={null};final boolean hadPhotos=!draft.items.isEmpty();
        load(()->{
            try{
                for(Uri uri:uris)try(java.io.InputStream source=getContentResolver().openInputStream(uri)){
                    if(source==null)throw new java.io.IOException("Attachment unavailable.");
                    java.io.PushbackInputStream in=new java.io.PushbackInputStream(source,6);
                    byte[] header=CommunityGIF.peek(in);boolean isGIF=CommunityGIF.originalHeader(header);
                    if(isGIF||declaredGIF(uri)){
                        if(!isGIF)throw new GiverApi.Failure(400,"The picker returned a still image. Choose the original GIF on Giv’er in your browser.");
                        if(hadPhotos||uris.size()!=1)throw new GiverApi.Failure(400,"Choose one GIF with no other attachments.");
                        if(!CommunityGIFData.supportsNative(android.os.Build.VERSION.SDK_INT))throw new GiverApi.Failure(400,"Use Giv’er in your browser for animated GIFs on this Android version.");
                        animation[0]=new PendingGIF(CommunityGIF.readOriginal(in));continue;
                    }
                    byte[] bytes=PostPhoto.prepare(in);android.graphics.Bitmap thumb=PostPhoto.decode(bytes,240);
                    if(thumb==null)throw new java.io.IOException("Photo preview unavailable.");
                    selected.add(new PendingPhoto(bytes,thumb));
                }
            }catch(GiverApi.Failure e){throw e;}
             catch(java.io.IOException|RuntimeException e){throw new GiverApi.Failure(400,"Could not prepare the attachment. GIFs must be 4 MiB or smaller; photos under 24 MB.");}
            return new JSONObject();
        },ignored->{if(draft.current()){draft.items.addAll(selected);draft.gif=animation[0];draft.changed.run();draft.update();status.setText(draft.gif==null?"Photo previews ready. Full Send shares them.":"Confirm your GIF sharing rights before Full Send.");}});
    }

    private void choosePostVideo(PhotoDraft draft){
        if(busy||!draft.current()||draft.hasMedia())return;videoPickerTarget=draft;
        try{postVideoPicker.launch(new androidx.activity.result.PickVisualMediaRequest.Builder().setMediaType(ActivityResultContracts.PickVisualMedia.VideoOnly.INSTANCE).build());}
        catch(ActivityNotFoundException e){videoPickerTarget=null;status.setText("Video picker unavailable.");}
    }
    private void onPostVideoPicked(Uri uri){
        PhotoDraft draft=videoPickerTarget;videoPickerTarget=null;if(draft==null||!draft.current()||busy||draft.hasMedia()||uri==null)return;
        if(!"content".equals(uri.getScheme())){status.setText("Choose a video using the device picker.");return;}
        final PostVideo.Prepared[] selected={null};
        load(()->{try(java.io.InputStream input=getContentResolver().openInputStream(uri)){selected[0]=PostVideo.prepare(input);}
            catch(java.io.IOException|RuntimeException e){throw new GiverApi.Failure(400,"Choose a readable video up to 60 seconds, 20 MB and 1080p.");}return new JSONObject();
         },ignored->{if(draft.current()&&!draft.hasMedia()){draft.video=selected[0];draft.changed.run();draft.update();status.setText("Video preview ready. Full Send shares it.");}});
    }
    private String uploadDraftVideo(PostVideo.Prepared video,String draftOwner)throws Exception{
        if(video==null)return null;JSONObject member=api.me();
        if(!Contract.normalAccess(member)||!draftOwner.equals(member.optString("id")))throw new GiverApi.Failure(401,"Sign in again before sharing a video.");
        if(video.uploadedId==null)video.uploadedId=api.uploadPostVideo(video.bytes).getString("id");return video.uploadedId;
    }
    private java.util.List<String> uploadDraftPhotos(java.util.List<PendingPhoto> items,String expectedOwner)throws Exception{
        java.util.ArrayList<String> ids=new java.util.ArrayList<>();
        if(items.size()>4)throw new GiverApi.Failure(400,"Choose up to four photos.");
        if(!items.isEmpty()){JSONObject member=api.me();if(!Contract.normalAccess(member)||!expectedOwner.equals(member.optString("id")))throw new GiverApi.Failure(401,"Sign in again before sharing photos.");}
        for(PendingPhoto photo:items){
            if(photo.uploadedId==null)photo.uploadedId=api.uploadPostPhoto(photo.bytes).getString("id");
            ids.add(photo.uploadedId);
        }
        return ids;
    }
    private String uploadDraftGIF(PendingGIF gif,String draftOwner,GiverApi client,long epoch)throws Exception{
        if(gif==null)return null;if(client!=api||client.sessionVersion()!=epoch)throw new GiverApi.Failure(401,"Sign in again before sharing a GIF.");JSONObject member=client.me();
        if(client!=api||client.sessionVersion()!=epoch||!Contract.normalAccess(member)||!draftOwner.equals(member.optString("id")))throw new GiverApi.Failure(401,"Sign in again before sharing a GIF.");
        if(!gif.rights)throw new GiverApi.Failure(400,"Confirm that you have permission to share this GIF.");
        if(gif.uploadedId==null)gif.uploadedId=client.uploadPrivateGIF(gif.bytes,true,epoch).getString("id");
        return gif.uploadedId;
    }
    private boolean selectedPhotos(EditText draft){for(PhotoDraft p:photoDrafts)if(p.draft==draft&&p.hasMedia())return true;return false;}
    private void preservePhotosForScreen(String next){
        if(!preservingScreen||!routeKey.equals(next)){preservedPhotoDrafts.clear();return;}
        String member=owner();
        preservedPhotoDrafts.entrySet().removeIf(e->!member.equals(e.getValue().owner)||!next.equals(e.getValue().route));
        for(PhotoDraft draft:photoDrafts)if(draft.hasMedia()&&member.equals(draft.owner)&&draft.screen==root)
            preservedPhotoDrafts.put(draft.key,new PhotoDraftSnapshot(member,next,draft.draft.getText().toString(),draft.snapshot(),draft.video,draft.gif));
    }
    private void clearPhotoUi(){
        dismissGallery();
        photoHandler.removeCallbacks(photoScan);postPhotoPickerTarget=null;videoPickerTarget=null;
        for(PhotoCell c:new java.util.ArrayList<>(photoCells))c.release();photoCells.clear();
        releaseCommunityGIFs();gifCells.clear();
        for(PhotoDraft d:new java.util.ArrayList<>(photoDrafts))d.clear();photoDrafts.clear();
    }
    private void pausePhotoUi(){dismissGallery();photoHandler.removeCallbacks(photoScan);for(PhotoCell c:new java.util.ArrayList<>(photoCells))c.release();releaseCommunityGIFs();}
    private void schedulePhotoScan(){photoHandler.removeCallbacks(photoScan);if(!destroyed&&foreground&&pendingAnchor==null&&activeGallery==null)photoHandler.post(photoScan);}
    private void scanPhotos(){
        if(destroyed||!foreground||pendingAnchor!=null||activeGallery!=null)return;
        for(PhotoCell c:new java.util.ArrayList<>(photoCells)){
            if(!c.visible()){if(c.loaded||c.loading)c.release();}
            else c.load();
        }
        for(CommunityGIFCell c:new java.util.ArrayList<>(gifCells))c.sync();
    }
    private void renderPostPhotos(LinearLayout box,JSONObject data,boolean quoted){
        java.util.List<String> ids=PostPhotoReferences.ids(data,owner(),viewer==null?"":viewer.optString("handle"),quoted);
        String review=data.isNull("mediaReviewStatus")?"":data.optString("mediaReviewStatus");
        if("pending".equals(review))add(box,label(quoted?"Quoted attachment awaiting safety review.":"Attachment awaiting safety review.",13,MUTED));
        else if("rejected".equals(review))add(box,label(quoted?"Quoted attachment not approved for sharing.":"Attachment not approved for sharing.",13,MUTED));
        if(ids.isEmpty())return;
        int columns=ids.size()==1?1:2;
        for(int start=0;start<ids.size();start+=columns){
            LinearLayout row=horizontal();row.setGravity(Gravity.TOP);
            for(int i=start;i<Math.min(ids.size(),start+columns);i++){
                String desc=(quoted?"Quoted photo ":"Post photo ")+(i+1)+" of "+ids.size();
                PhotoCell cell=new PhotoCell(ids.get(i),desc,ids,i);
                LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(0,dp(columns==1?220:145),1);p.setMargins(dp(2),dp(2),dp(2),dp(2));row.addView(cell.view,p);
            }
            if(columns==2&&ids.size()-start==1)row.addView(new View(this),new LinearLayout.LayoutParams(0,dp(145),1));
            add(box,row);
        }
        schedulePhotoScan();
    }
    private final class EditProfileSession {
        final String ownerId, handle;
        final LinearLayout screen, photoHolder;
        final EditText name,bio,location;
        final Button savePhoto, discardPhoto, removePhoto;
        JSONObject current;
        byte[] pending;
        EditProfileSession(JSONObject member,LinearLayout holder,EditText name,EditText bio,EditText location,
                            Button savePhoto,Button discardPhoto,Button removePhoto){
            ownerId=member.optString("id");handle=member.optString("handle");current=member;screen=root;
            photoHolder=holder;this.name=name;this.bio=bio;this.location=location;
            this.savePhoto=savePhoto;this.discardPhoto=discardPhoto;this.removePhoto=removePhoto;
        }
    }
    interface InlinePlayer { View view(); void release(); }
    interface InlinePlayerFactory { InlinePlayer create(SocialVideo video,boolean automatic,Runnable failure); }
    private InlinePlayerFactory inlinePlayerFactory=(video,automatic,failure)->new ExternalVideoPlayer(this,video,automatic,failure);
    private final java.util.ArrayList<VideoCard> videoCards=new java.util.ArrayList<>();
    private final android.os.Handler videoHandler=new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable videoScan=this::scanVideoCards;
    private boolean foreground;
    private String videoPreferenceKey(String owner,boolean tikTok){return (tikTok?"tiktok-v1:":"v1:")+owner;}
    private boolean videoPreference(String owner,boolean tikTok){
        if(!Contract.validId(owner))return false;
        try{return getSharedPreferences("giver-external-video",MODE_PRIVATE).getBoolean(videoPreferenceKey(owner,tikTok),false);}catch(ClassCastException ignored){return false;}
    }
    private void videoPreference(String owner,boolean tikTok,boolean enabled){
        if(!Contract.validId(owner)||viewer==null||!owner.equals(viewer.optString("id")))return;
        getSharedPreferences("giver-external-video",MODE_PRIVATE).edit().putBoolean(videoPreferenceKey(owner,tikTok),enabled).apply();
        for(VideoCard card:new java.util.ArrayList<>(videoCards)){
            if(card.video.isTikTok()!=tikTok)continue;
            if(!enabled&&card.active&&card.automatic)card.stop(false);
            if(enabled)card.closed=false;
            card.update();
        }
        scheduleVideoScan();
    }
    private boolean videoOwner(String id){return !destroyed&&foreground&&viewer!=null&&Contract.validId(id)&&id.equals(viewer.optString("id"))&&Contract.normalAccess(viewer);}
    private void scheduleVideoScan(){schedulePhotoScan();recordCampfireVisible();
        videoHandler.removeCallbacks(videoScan);
        if(foreground&&!destroyed&&pendingAnchor==null&&!preservingScreen)videoHandler.post(videoScan);
    }
    private int activeVideos(){int count=0;for(VideoCard card:videoCards)if(card.active)count++;return count;}
    private void scanVideoCards(){
        if(!foreground||destroyed||pendingAnchor!=null||preservingScreen||activeGallery!=null)return;
        if(activeClip!=null){if(!activeClip.visible())closeNativeClip();else return;}
        for(VideoCard card:new java.util.ArrayList<>(videoCards)){
            if(card.active&&(!card.current()||!card.visible()))card.stop(false);
            else if(card.active&&card.automatic&&!videoPreference(card.owner,card.video.isTikTok()))card.stop(false);
        }
        for(VideoCard card:new java.util.ArrayList<>(videoCards)){
            if(activeVideos()>=2)break;
            if(!card.active&&!card.closed&&card.current()&&card.visible()&&videoPreference(card.owner,card.video.isTikTok()))card.start(true);
        }
    }
    private void clearVideoCards(){
        closeNativeClip();videoHandler.removeCallbacks(videoScan);
        for(VideoCard card:new java.util.ArrayList<>(videoCards))card.stop(false);
        videoCards.clear();
    }
    private void addVideoCard(LinearLayout parent,String body){
        if(viewer==null||!Contract.normalAccess(viewer)||!Contract.validId(viewer.optString("id")))return;
        SocialVideo video=SocialVideo.first(body);if(video==null||video.shortLink)return;
        VideoCard card=new VideoCard(parent,video,viewer.optString("id"));videoCards.add(card);card.holder.post(this::scheduleVideoScan);
    }
    private void setVideoEditing(LinearLayout parent,boolean editing){
        View repair=parent.findViewWithTag("hidden-link-repair");if(repair!=null)repair.setVisibility(editing?View.GONE:View.VISIBLE);
        for(VideoCard card:new java.util.ArrayList<>(videoCards))if(card.holder.getParent()==parent){
            if(editing)card.stop(false);
            card.holder.setVisibility(editing?View.GONE:View.VISIBLE);
            if(!editing)scheduleVideoScan();
        }
    }
    private void openExternalVideo(SocialVideo video){
        if(video.shortLink)return; // Only the author's compose converter may handle opaque links.
        // The canonical, tracking-free public link is the only URL handed off on a tap.
        try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(video.url)));}
        catch(ActivityNotFoundException e){status.setText("No browser or app can open this link.");}
    }
    private final class VideoCard {
        final SocialVideo video;
        final String owner;
        final LinearLayout screen,holder,playerBox;
        final TextView disclosure,progress;
        final Button loadButton,alwaysButton,closeButton,retryButton;
        InlinePlayer player;
        volatile int generation;
        boolean active,automatic,closed;
        String error="";
        VideoCard(LinearLayout parent,SocialVideo video,String owner){
            this.video=video;this.owner=owner;this.screen=root;
            holder=card(parent);holder.setTag("external-video-card");holder.setBackground(bordered(BG,12,LINE));
            holder.setContentDescription(video.provider+" shared content");
            TextView title=label(video.provider+" "+video.kind(),16,TEXT);title.setTypeface(null,Typeface.BOLD);
            add(holder,title);add(holder,flatButton("Open original ↗",ACCENT,()->{
                if(current())openExternalVideo(video);
            }));
            disclosure=label("Loading connects your device to "+video.provider+", which may receive your IP address, device and request details, and viewing activity under its own privacy policy. "+
                "Giv’er doesn’t send your account details.",13,MUTED);
            add(holder,disclosure);
            loadButton=button("Load "+video.provider+" "+video.kind(),()->start(false),true);
            add(holder,loadButton);
            alwaysButton=button(video.automaticLabel(),()->confirm(video.automaticLabel()+"?",
                (video.isTikTok()?"TikTok players load when visible but require a tap to play. TikTok":"Facebook and Instagram players load when visible; eligible Facebook videos may play automatically. Meta")+
                " may receive your IP address, device details and viewing activity under its privacy policy. You can switch this off in Privacy.",()->{
                    if(current())videoPreference(owner,video.isTikTok(),true);
                }),false);add(holder,alwaysButton);
            playerBox=column();add(holder,playerBox);
            progress=label("",13,MUTED);progress.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);add(holder,progress);
            retryButton=button("Retry player",()->{stop(false);start(false);},false);add(holder,retryButton);
            closeButton=button("Close player",()->stop(true),false);add(holder,closeButton);
            holder.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener(){
                @Override public void onViewAttachedToWindow(View view){scheduleVideoScan();}
                @Override public void onViewDetachedFromWindow(View view){stop(false);videoCards.remove(VideoCard.this);}
            });
            update();
        }
        boolean current(){return root==screen&&holder.isAttachedToWindow()&&holder.getVisibility()==View.VISIBLE&&videoOwner(owner);}
        boolean visible(){
            Rect bounds=new Rect();return current()&&holder.getHeight()>0&&holder.getGlobalVisibleRect(bounds)&&bounds.height()>=Math.max(dp(24),holder.getHeight()/10);
        }
        void update(){
            disclosure.setVisibility(active?View.GONE:View.VISIBLE);
            loadButton.setVisibility(active?View.GONE:View.VISIBLE);
            alwaysButton.setVisibility(active||videoPreference(owner,video.isTikTok())?View.GONE:View.VISIBLE);
            playerBox.setVisibility(active&&player!=null?View.VISIBLE:View.GONE);
            progress.setVisibility(active?View.VISIBLE:View.GONE);
            if(active)progress.setText(error.isEmpty()?
                "If this player is blank, private, restricted or unavailable, retry or open the original.":error);
            retryButton.setVisibility(active?View.VISIBLE:View.GONE);
            closeButton.setVisibility(active?View.VISIBLE:View.GONE);
        }
        void start(boolean auto){
            if(!current()||active||(auto&&(!videoPreference(owner,video.isTikTok())||!visible()||closed)))return;
            if(!auto){
                closeNativeClip();
                // A deliberate tap takes priority over automatic players and bounds WebView use.
                for(VideoCard other:new java.util.ArrayList<>(videoCards))if(other!=this&&other.active)other.stop(true);
            }else if(activeVideos()>=2)return;
            automatic=auto;active=true;closed=false;error="";int ticket=++generation;
            showPlayer(video,ticket);
        }
        void showPlayer(SocialVideo chosen,int ticket){
            if(!current()||!active||ticket!=generation)return;
            if(!visible()){stop(false);return;}
            try{
                player=inlinePlayerFactory.create(chosen,automatic,()->{
                    if(ticket==generation&&active){
                        releasePlayer();error="This player could not be loaded. Retry or open the original.";update();
                    }
                });
                // Keep the feed usable even if the cross-origin provider returns a blank page.
                int maxHeight=chosen.vertical?420:260;
                int boundedHeight=Math.min(maxHeight,Math.max(160,(int)(getResources().getDisplayMetrics().heightPixels/(2f*getResources().getDisplayMetrics().density))));
                playerBox.addView(player.view(),new LinearLayout.LayoutParams(-1,dp(boundedHeight)));
            }catch(RuntimeException unavailable){
                releasePlayer();error="This player could not be loaded. Retry or open the original.";
            }
            update();
        }
        void releasePlayer(){if(player!=null){InlinePlayer old=player;player=null;try{old.release();}catch(RuntimeException ignored){}}playerBox.removeAllViews();}
        void stop(boolean userClosed){
            generation++;active=false;automatic=false;closed=closed||userClosed;error="";
            releasePlayer();update();
        }
    }

    /** Existing hidden-link repair is separate from normal post editing and never exposes a raw token. */
    private final class RepairLinkCard {
        final String postId,owner;
        final LinearLayout holder,screen;
        final Runnable after;
        final TextView disclosure,address,review,notice;
        final Button check,confirm,cancel;
        GiverApi.RepairPreview preview;
        long expires;
        boolean working,confirming;
        String outcome="";
        RepairLinkCard(LinearLayout parent,String postId,String owner,Runnable after){
            this.postId=postId;this.owner=owner;this.after=after;screen=root;
            holder=card(parent);holder.setTag("hidden-link-repair");holder.setBackground(bordered(BG,10,LINE));
            add(holder,label("Repair hidden link",16,TEXT));
            disclosure=label("Only you can repair your hidden sharing link. If you choose to check it, Giv’er sends one shortened URL to its provider to verify a public address (not your Giv’er credentials or post text). The original creator or information inside the media may still be visible.",13,MUTED);add(holder,disclosure);
            check=button("Repair hidden link privately",()->request(false),false);add(holder,check);
            address=label("",14,TEXT);address.setTextIsSelectable(true);add(holder,address);
            review=label("Confirm to replace only this hidden link. Your post, original date, likes and replies stay intact.",13,MUTED);add(holder,review);
            confirm=button("Confirm link repair",()->request(true),true);add(holder,confirm);
            cancel=button("Cancel repair",()->{preview=null;expires=0;outcome="";update();},false);add(holder,cancel);
            notice=label("",13,MUTED);notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);add(holder,notice);
            holder.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener(){
                public void onViewAttachedToWindow(View v){}
                public void onViewDetachedFromWindow(View v){preview=null;expires=0;}
            });
            update();
        }
        boolean current(){
            return !destroyed&&root==screen&&holder.isAttachedToWindow()&&holder.isShown()&&viewer!=null&&
                owner.equals(viewer.optString("id"))&&Contract.normalAccess(viewer)&&
                (!viewer.has("visibility")||"public".equals(viewer.optString("visibility")));
        }
        void update(){
            boolean ready=preview!=null;
            disclosure.setVisibility(ready?View.GONE:View.VISIBLE);
            check.setVisibility(ready?View.GONE:View.VISIBLE);
            check.setEnabled(!working);check.setText(working?(confirming?"Repairing hidden link…":"Checking public link…"):"Repair hidden link privately");
            address.setVisibility(ready?View.VISIBLE:View.GONE);address.setText(ready?"Verified public address: "+preview.url:"");
            review.setVisibility(ready?View.VISIBLE:View.GONE);
            confirm.setVisibility(ready?View.VISIBLE:View.GONE);confirm.setEnabled(ready&&!working);
            cancel.setVisibility(ready?View.VISIBLE:View.GONE);cancel.setEnabled(!working);
            notice.setText(outcome);notice.setVisibility(outcome.isEmpty()?View.GONE:View.VISIBLE);
        }
        String failureMessage(int code,boolean saving){
            switch(code){
                case 404:return "This post is no longer available for repair.";
                case 409:return "This post changed or the repair expired. Review it and try again.";
                case 422:return ComposeShareLinks.FAILURE;
                case 429:return "Too many link conversions. Try again shortly.";
                default:return saving?"Could not confirm the repair. Refresh your post before trying again.":ComposeShareLinks.FAILURE;
            }
        }
        void request(boolean saving){
            if(busy||working||!current())return;
            if(saving&&(preview==null||android.os.SystemClock.elapsedRealtime()>=expires)){
                preview=null;expires=0;outcome=failureMessage(409,true);update();return;
            }
            final String ticket=saving?preview.ticket:null;
            // A confirmation consumes one ticket. Never retry automatically or accept arbitrary replacement text.
            preview=null;expires=0;working=true;confirming=saving;outcome="";busy=true;update();
            GiverApi client=api;status.setText(saving?"Repairing hidden link…":"Checking public link…");
            executor.execute(()->{
                JSONObject refreshed=null,saved=null;GiverApi.RepairPreview found=null;int errorCode=0;boolean signedOut=false;
                try{
                    refreshed=client.me();
                    if(owner.equals(refreshed.optString("id"))&&Contract.normalAccess(refreshed)){
                        if(saving)saved=client.confirmLinkRepair(postId,ticket);
                        else found=client.previewLinkRepair(postId,true);
                    }
                }catch(GiverApi.Failure failure){errorCode=failure.status;signedOut=errorCode==401;}
                catch(Exception ignored){errorCode=500;}
                final JSONObject member=refreshed,repaired=saved;final GiverApi.RepairPreview result=found;
                final int failure=errorCode;final boolean unauthorized=signedOut;
                runOnUiThread(()->{
                    if(destroyed)return;
                    busy=false;status.setText("");
                    if(client!=api||root!=screen||!holder.isAttachedToWindow())return;
                    if(unauthorized||(member!=null&&!owner.equals(member.optString("id")))){viewer=null;loginScreen();status.setText("Please sign in again.");return;}
                    if(member!=null){viewer=member;if(!Contract.normalAccess(member)){restrictedScreen();return;}}
                    working=false;confirming=false;
                    if(!current()){update();return;}
                    if(!saving&&result!=null){
                        preview=result;expires=android.os.SystemClock.elapsedRealtime()+120_000;
                        holder.postDelayed(()->{
                            if(preview==result&&android.os.SystemClock.elapsedRealtime()>=expires){preview=null;expires=0;outcome=failureMessage(409,false);update();}
                        },120_001);
                        update();return;
                    }
                    if(saving&&repaired!=null&&owner.equals(repaired.optJSONObject("author").optString("id"))){
                        update();refreshPreservingPostScroll(after);
                        Toast.makeText(MainActivity.this,"Hidden link repaired. Your original post is preserved.",Toast.LENGTH_LONG).show();return;
                    }
                    outcome=failureMessage(failure,saving);update();
                });
            });
        }
    }

    /** Draft-only consent UI shared by posts, replies, quotes and edits. No viewer-side short-link resolution. */
    private final class DraftLinkGuard {
        final EditText draft;
        final Button submit,convert;
        final TextView warning,disclosure,notice;
        final LinearLayout screen;
        final String owner;
        boolean converting,expired;
        String outcome="";
        DraftLinkGuard(LinearLayout parent,EditText draft,Button submit){
            this.draft=draft;this.submit=submit;this.screen=root;this.owner=viewer==null?"":viewer.optString("id");
            // Do not save copied private tokens as view state; request no personalized keyboard learning.
            draft.setSaveEnabled(false);
            draft.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
            draft.setImeOptions(draft.getImeOptions()|android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
            warning=label(ComposeShareLinks.WARNING,13,ACCENT);warning.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);add(parent,warning);
            disclosure=label(ComposeShareLinks.CONSENT,13,MUTED);add(parent,disclosure);
            convert=button("Convert link privately",this::convert,false);add(parent,convert);
            notice=label("",13,MUTED);notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);add(parent,notice);
            draft.addTextChangedListener(new android.text.TextWatcher(){
                public void beforeTextChanged(CharSequence value,int start,int count,int after){}
                public void onTextChanged(CharSequence value,int start,int before,int count){}
                public void afterTextChanged(android.text.Editable value){outcome="";update();}
            });
            update();
        }
        boolean current(){
            return !destroyed&&root==screen&&draft.isAttachedToWindow()&&viewer!=null&&Contract.normalAccess(viewer)&&owner.equals(viewer.optString("id"));
        }
        void expire(){expired=true;update();}
        void update(){
            String body=draft.getText().toString();boolean tooLong=body.length()>2000;
            ComposeShareLinks.Inspection links=tooLong?null:ComposeShareLinks.inspect(body);
            boolean blocked=tooLong||links.blocked;
            ComposeShareLinks.Candidate candidate=tooLong?null:links.candidate;
            warning.setText(tooLong?"Posts can be up to 2,000 characters.":ComposeShareLinks.WARNING);
            warning.setVisibility(blocked?View.VISIBLE:View.GONE);
            disclosure.setVisibility(candidate!=null&&!expired?View.VISIBLE:View.GONE);
            convert.setText(converting?"Checking public link…":candidate==null?"Convert link privately":"Convert "+candidate.video.provider+" link privately");
            convert.setVisibility(candidate!=null&&!expired?View.VISIBLE:View.GONE);
            convert.setEnabled(candidate!=null&&!converting&&!expired);
            submit.setEnabled(!blocked&&!converting&&!expired);
            if(draft.isEnabled()==(converting||expired))draft.setEnabled(!converting&&!expired);
            notice.setText(outcome);notice.setVisibility(outcome.isEmpty()?View.GONE:View.VISIBLE);
        }
        void convert(){
            if(busy||converting||expired||!current())return;
            final String snapshot=draft.getText().toString();
            if(snapshot.length()>2000)return;
            ComposeShareLinks.Inspection links=ComposeShareLinks.inspect(snapshot);
            final ComposeShareLinks.Candidate candidate=links.candidate;
            if(!links.blocked||candidate==null)return;
            // Only this explicit disclosure/button action sends the normalized short URL to Giv'er.
            // Never publish automatically, pass post contents or store these links anywhere.
            GiverApi client=api;busy=true;converting=true;outcome="";update();status.setText("Checking public link…");
            executor.execute(()->{
                JSONObject refreshed=null;String result=null;boolean signedOut=false;
                try{
                    refreshed=client.me();
                    if(owner.equals(refreshed.optString("id"))&&Contract.normalAccess(refreshed))
                        result=client.convertShare(candidate.video,true);
                }catch(GiverApi.Failure failure){signedOut=failure.status==401;}
                catch(Exception ignored){/* Never echo the submitted short URL or provider response. */}
                final JSONObject member=refreshed;final String converted=result;final boolean unauthorized=signedOut;
                runOnUiThread(()->{
                    if(destroyed)return;
                    busy=false;status.setText("");
                    if(client!=api||root!=screen||!draft.isAttachedToWindow())return;
                    if(unauthorized||(member!=null&&!owner.equals(member.optString("id")))){
                        viewer=null;loginScreen();status.setText("Please sign in again.");return;
                    }
                    if(member!=null){viewer=member;if(!Contract.normalAccess(member)){restrictedScreen();return;}}
                    if(!current())return;
                    converting=false;
                    if(expired){update();return;}
                    String replacement=snapshot.equals(draft.getText().toString())?candidate.converted(snapshot,converted):null;
                    if(replacement==null){
                        outcome=ComposeShareLinks.FAILURE;update();return;
                    }
                    // Update only the originating occurrence, preserving the rest of the unsent draft.
                    draft.setText(replacement);draft.setSelection(Math.min(replacement.length(),candidate.index+converted.length()));
                    outcome=ComposeShareLinks.READY;update();
                });
            });
        }
    }

    private interface Task { JSONObject run() throws Exception; }
    private interface Render { void show(JSONObject data); }

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);applyAppearance();api=apiFactory.apply(getApplicationContext());
        photoPicker=registerForActivityResult(new ActivityResultContracts.GetContent(),this::onProfilePhotoPicked);
        postPhotoPicker=registerForActivityResult(new ActivityResultContracts.PickMultipleVisualMedia(4),this::onPostPhotosPicked);
        postVideoPicker=registerForActivityResult(new ActivityResultContracts.PickVisualMedia(),this::onPostVideoPicked);
        getOnBackPressedDispatcher().addCallback(this,new OnBackPressedCallback(true){
            @Override public void handleOnBackPressed(){
                if(busy)return;
                if(homeComposerOpen&&homeSheet!=null){toggleHomeComposer(false);return;}
                if(viewer==null){ if(currentTitle.equals("Forgot password"))loginScreen();else finish();return; }
                if(currentTitle.equals("Delete account")){leaveAccountDeletion();return;}
                if(!Contract.normalAccess(viewer)){restrictedScreen();return;}
                if(currentTitle.equals("Edit Profile")&&profileEditor!=null){leaveEditor(profileEditor);return;}
                if(currentTitle.isEmpty())moveTaskToBack(true);
                else if(routeKey.startsWith("thread:"))returnFromThreadOrHome();
                else home();
            }
        });
        if(api.mayRestoreSession())restoreSessionScreen();else loginScreen();
    }
    @Override protected void onResume(){super.onResume();foreground=true;scheduleVideoScan();if(musicSession!=null)musicSession.startPresence();}
    @Override protected void onPause(){setLoginPasswordVisible(false);clearAccountDeletionFields();foreground=false;if(musicSession!=null)musicSession.suspend();closeNativeClip();pausePhotoUi();videoHandler.removeCallbacks(videoScan);for(VideoCard card:new java.util.ArrayList<>(videoCards))card.stop(false);super.onPause();}
    @Override protected void onDestroy() {
        stopSectionTimer();leaveMusicRoom();musicExecutor.shutdown();cancelAnchor();clearThreadReturn();clearVideoCards();clearPhotoUi();preservedPhotoDrafts.clear();homeDraft=null;campfireSeen.clear();campfireOrder.clear();destroyed=true;clipExecutor.shutdown();photoExecutor.shutdownNow();profileEditor=null;photoPickerTarget=null; executor.shutdownNow(); avatarExecutor.shutdownNow(); super.onDestroy();
    }
    private int dp(float n) { return Math.round(n*getResources().getDisplayMetrics().density); }
    private LinearLayout column() { LinearLayout l=new LinearLayout(this); l.setOrientation(LinearLayout.VERTICAL); return l; }
    private GradientDrawable bg(int color,int radius){ GradientDrawable d=new GradientDrawable(); d.setColor(color);d.setCornerRadius(dp(radius));return d; }
    private TextView label(String text,int size,int color) {
        TextView v=new TextView(this);v.setText(text);v.setTextSize(size);v.setTextColor(color);v.setPadding(0,dp(3),0,dp(3));return v;
    }
    private TextView heading(String text) { TextView t=label(text,22,TEXT); t.setTypeface(null,Typeface.BOLD);return t; }
    private GradientDrawable bordered(int color,int radius,int stroke){GradientDrawable d=bg(color,radius);d.setStroke(dp(1),stroke);return d;}
    private Drawable touch(int color,int radius,int stroke){return new RippleDrawable(ColorStateList.valueOf(0x22ffffff),stroke==0?bg(color,radius):bordered(color,radius,stroke),bg(Color.WHITE,radius));}
    private void divider(LinearLayout container){View v=new View(this);v.setBackgroundColor(LINE);container.addView(v,new LinearLayout.LayoutParams(-1,dp(1)));}
    private void add(LinearLayout l, View v) { l.addView(v,new LinearLayout.LayoutParams(-1,-2)); }
    private void space(LinearLayout l,int height){View v=new View(this);l.addView(v,new LinearLayout.LayoutParams(1,dp(height)));}
    private Button button(String title,Runnable click,boolean emphasized) {
        Button b=new Button(this);b.setText(title);b.setAllCaps(false);b.setTextSize(14);b.setMinHeight(dp(48));b.setMinimumHeight(dp(48));
        b.setMinWidth(0);b.setMinimumWidth(0);b.setElevation(0);b.setStateListAnimator(null);
        b.setTypeface(null,Typeface.BOLD);b.setTextColor(emphasized?Color.WHITE:TEXT);b.setBackgroundTintList(null);
        b.setBackground(touch(emphasized?RED:BG,24,emphasized?0:LINE));b.setPadding(dp(14),dp(9),dp(14),dp(9));
        b.setOnClickListener(v->{if(!busy)click.run();});return b;
    }
    private LinearLayout row(LinearLayout container) {
        HorizontalScrollView h=new HorizontalScrollView(this);h.setHorizontalScrollBarEnabled(false);
        LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.HORIZONTAL);l.setGravity(Gravity.CENTER_VERTICAL);
        h.addView(l,new HorizontalScrollView.LayoutParams(-2,-2));add(container,h);return l;
    }
    private void action(LinearLayout l,String text,Runnable f) {
        Button b=button(text,f,false);LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-2,-2);p.setMarginEnd(dp(4));l.addView(b,p);
    }
    private Button flatButton(String title,int color,Runnable click){
        Button b=button(title,click,false);b.setTypeface(null,Typeface.NORMAL);b.setTextColor(color);
        b.setBackground(touch(Color.TRANSPARENT,12,0));b.setPadding(dp(4),dp(4),dp(4),dp(4));return b;
    }
    private LinearLayout horizontal(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.HORIZONTAL);l.setGravity(Gravity.CENTER_VERTICAL);return l;}
    private void compact(LinearLayout row,String title,int color,Runnable click){
        Button b=flatButton(title,color,click);b.setTextSize(13);b.setGravity(Gravity.CENTER);
        row.addView(b,new LinearLayout.LayoutParams(0,-2,1));
    }
    private void pill(LinearLayout row,String title,boolean selected,Runnable click){
        Button b=button(title,click,selected);b.setSelected(selected);LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-2,-2);p.setMarginEnd(dp(8));row.addView(b,p);
    }
    private Drawable navigationIcon(String name,int color){
        Drawable icon=new Drawable(){
            final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override public void draw(Canvas canvas){
                Rect b=getBounds();canvas.save();canvas.translate(b.left,b.top);canvas.scale(b.width()/24f,b.height()/24f);
                paint.setColor(color);paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(1.9f);paint.setStrokeCap(Paint.Cap.ROUND);paint.setStrokeJoin(Paint.Join.ROUND);
                Path p=new Path();
                switch(name){
                    case "Show password": case "Hide password":
                        p.moveTo(2,12);p.quadTo(7,5,12,5);p.quadTo(17,5,22,12);p.quadTo(17,19,12,19);p.quadTo(7,19,2,12);p.close();canvas.drawPath(p,paint);canvas.drawCircle(12,12,3,paint);if(name.equals("Hide password"))canvas.drawLine(3,3,21,21,paint);break;
                    case "Home":p.moveTo(3,11);p.lineTo(12,3);p.lineTo(21,11);p.moveTo(6,9);p.lineTo(6,21);p.lineTo(10,21);p.lineTo(10,15);p.lineTo(14,15);p.lineTo(14,21);p.lineTo(18,21);p.lineTo(18,9);canvas.drawPath(p,paint);break;
                    case "Search":canvas.drawCircle(10,10,6.5f,paint);canvas.drawLine(15,15,21,21,paint);break;
                    case "Alerts":p.moveTo(5,17);p.lineTo(7,14);p.lineTo(7,9);p.cubicTo(7,2,17,2,17,9);p.lineTo(17,14);p.lineTo(19,17);p.close();canvas.drawPath(p,paint);canvas.drawArc(new RectF(9,17,15,22),0,180,false,paint);break;
                    case "Messages":canvas.drawRoundRect(new RectF(3,5,21,19),3,3,paint);p.moveTo(4,7);p.lineTo(12,13);p.lineTo(20,7);canvas.drawPath(p,paint);break;
                    case "Trending":p.moveTo(3,19);p.lineTo(9,12);p.lineTo(14,15);p.lineTo(21,5);p.moveTo(15,5);p.lineTo(21,5);p.lineTo(21,11);canvas.drawPath(p,paint);break;
                    case "Saved":p.moveTo(7,3);p.lineTo(17,3);p.lineTo(17,21);p.lineTo(12,17);p.lineTo(7,21);p.close();canvas.drawPath(p,paint);break;
                    default:p.moveTo(12,3);p.lineTo(20,6);p.lineTo(19,14);p.quadTo(17,19,12,21);p.quadTo(7,19,5,14);p.lineTo(4,6);p.close();canvas.drawPath(p,paint);break;
                }
                canvas.restore();
            }
            @Override public void setAlpha(int a){paint.setAlpha(a);}
            @Override public void setColorFilter(ColorFilter f){paint.setColorFilter(f);}
            @Override public int getOpacity(){return PixelFormat.TRANSLUCENT;}
        };
        icon.setBounds(0,0,dp(22),dp(22));return icon;
    }
    private void navigationItem(LinearLayout nav,String name,boolean selected,Runnable click){
        int color=selected?ACCENT:MUTED;Button b=flatButton(name,color,click);b.setTypeface(null,selected?Typeface.BOLD:Typeface.NORMAL);b.setTextSize(11);
        b.setSelected(selected);b.setGravity(Gravity.CENTER);b.setSingleLine(false);b.setMaxLines(2);
        b.setCompoundDrawables(null,navigationIcon(name,color),null,null);b.setCompoundDrawablePadding(dp(3));
        b.setPadding(dp(1),dp(6),dp(1),dp(4));nav.addView(b,new LinearLayout.LayoutParams(0,-2,1));
    }
    private EditText field(String hint,int lines,boolean password){
        EditText e=new EditText(this);e.setHint(hint);e.setTextColor(TEXT);e.setHintTextColor(MUTED);e.setTextSize(16);
        e.setInputType(InputType.TYPE_CLASS_TEXT | (password?InputType.TYPE_TEXT_VARIATION_PASSWORD:lines>1?InputType.TYPE_TEXT_FLAG_MULTI_LINE|InputType.TYPE_TEXT_FLAG_CAP_SENTENCES:0));
        e.setMinLines(lines);e.setMaxLines(lines>1?8:1);e.setSaveEnabled(false);
        e.setBackgroundTintList(null);e.setBackground(bordered(BG,12,LINE));e.setPadding(dp(12),dp(12),dp(12),dp(12));
        if(lines>1)e.setGravity(Gravity.TOP|Gravity.START);
        if(password) e.setAutofillHints(View.AUTOFILL_HINT_PASSWORD);
        return e;
    }
    private void screen(String title,boolean nav,boolean secure){screen(title,nav,secure,"screen:"+title);}
    private void screen(String title,boolean nav,boolean secure,String key) {
        saveHomeDraft();homeViewport=null;homeFeed=null;homeRows.clear();homeSheet=null;homeOverlay=null;homeScrim=null;homeEditor=null;alertButton=null;
        if(!key.startsWith("home:"))homeComposerOpen=false;
        setLoginPasswordVisible(false);if(loginPasswordField!=null)loginPasswordField.setText("");loginPasswordField=null;loginPasswordEye=null;
        clearAccountDeletionFields();accountDeletionPassword=null;accountDeletionConfirmation=null;
        if(!openingPostThread&&!(preservingScreen&&routeKey.startsWith("thread:")&&key.startsWith("thread:")))clearThreadReturn();
        stopSectionTimer();leaveMusicRoom();preservePhotosForScreen(key);clearPhotoUi();jukeboxFields=null;jukeboxOwner=null;cabinDraft=null;cabinDraftOwner=null;if(!preservingScreen)cancelAnchor();postMarkers.clear();routeKey=key;
        clearVideoCards();profileEditor=null;photoPickerTarget=null;currentTitle=title;avatarExecutor.getQueue().clear();
        if(secure)getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        root=column();root.setBackgroundColor(BG);root.setFocusableInTouchMode(true);root.setFocusable(true);
        root.setOnApplyWindowInsetsListener((view,insets)->{
            if(android.os.Build.VERSION.SDK_INT>=30){
                android.graphics.Insets bars=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                android.graphics.Insets ime=insets.getInsets(WindowInsets.Type.ime());
                view.setPadding(bars.left,bars.top,bars.right,Math.max(bars.bottom,ime.bottom));
            }else view.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets;
        });
        LinearLayout header=column();header.setPadding(dp(12),dp(2),dp(12),dp(2));header.setBackgroundColor(CARD);
        LinearLayout titleRow=horizontal();
        if(nav){
            ImageView logo=new ImageView(this);logo.setImageResource(R.drawable.giver_icon);logo.setScaleType(ImageView.ScaleType.CENTER_INSIDE);logo.setContentDescription("Giv’er");
            titleRow.addView(logo,new LinearLayout.LayoutParams(dp(38),dp(48)));
            TextView brand=heading("Giv’er");brand.setTypeface(null,Typeface.BOLD);titleRow.addView(brand,new LinearLayout.LayoutParams(0,-2,1));
            alertButton=flatButton("Alerts",MUTED,this::alerts);alertButton.setCompoundDrawables(navigationIcon("Alerts",MUTED),null,null,null);titleRow.addView(alertButton,new LinearLayout.LayoutParams(-2,-2));
            String initials=viewer==null?"?":viewer.optString("displayName","?");if(initials.isEmpty())initials="?";
            FrameLayout avatar=new FrameLayout(this);avatar.setBackground(bordered(BG,24,LINE));avatar.setClipToOutline(true);avatar.setContentDescription("Account menu");avatar.setClickable(true);avatar.setFocusable(true);avatar.setOnClickListener(v->{if(!busy)accountMenu();});
            TextView initial=label(initials.substring(0,initials.offsetByCodePoints(0,1)).toUpperCase(java.util.Locale.ROOT),18,TEXT);initial.setGravity(Gravity.CENTER);initial.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);avatar.addView(initial,new FrameLayout.LayoutParams(-1,-1));
            titleRow.addView(avatar,new LinearLayout.LayoutParams(dp(48),dp(48)));if(viewer!=null)loadPortrait(avatar,viewer,viewer.optString("handle"));
        }else titleRow.addView(heading(title.isEmpty()?"Home":title),new LinearLayout.LayoutParams(0,-2,1));
        add(header,titleRow);
        status=label("",13,MUTED);status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);status.setVisibility(View.GONE);
        status.addTextChangedListener(new android.text.TextWatcher(){
            public void beforeTextChanged(CharSequence text,int start,int count,int after){}
            public void onTextChanged(CharSequence text,int start,int before,int count){status.setVisibility(text.length()==0?View.GONE:View.VISIBLE);}
            public void afterTextChanged(android.text.Editable e){}
        });add(header,status);add(root,header);divider(root);
        scroll=new ScrollView(this);scroll.setFillViewport(true);scroll.setVerticalScrollBarEnabled(false);
        scroll.setOnScrollChangeListener((view,x,y,oldX,oldY)->scheduleVideoScan());
        scroll.setOnTouchListener((view,event)->{
            if(event.getActionMasked()==android.view.MotionEvent.ACTION_DOWN&&pendingAnchor!=null&&pendingAnchorRoot==root){cancelAnchor();scheduleVideoScan();}
            return false;
        });
        scroll.addOnLayoutChangeListener((view,l,t,r,b,ol,ot,or,ob)->scheduleVideoScan());
        content=column();content.setPadding(dp(10),dp(4),dp(10),dp(12));scroll.addView(content,new ScrollView.LayoutParams(-1,-2));
        if(nav&&!title.isEmpty())add(content,heading(title));
        if(key.startsWith("home:")){
            homeViewport=new FrameLayout(this);homeViewport.addView(scroll,new FrameLayout.LayoutParams(-1,-1));root.addView(homeViewport,new LinearLayout.LayoutParams(-1,0,1));
            LinearLayout composeRow=horizontal();composeRow.setGravity(Gravity.END);composeRow.setPadding(dp(8),0,dp(8),0);
            Button plus=button("+",()->toggleHomeComposer(!homeComposerOpen),true);plus.setContentDescription("New post");plus.setTextSize(24);composeRow.addView(plus,new LinearLayout.LayoutParams(dp(52),dp(48)));add(root,composeRow);
        }else root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        if(nav){
            divider(root);LinearLayout bottom=horizontal();bottom.setBackgroundColor(CARD);
            navigationItem(bottom,"Home",title.isEmpty(),this::returnFromThreadOrHome);navigationItem(bottom,"Search",title.equals("Search")||title.equals("Trending in Canada"),this::searchScreen);
            navigationItem(bottom,"Messages",title.equals("Messages")||title.startsWith("Conversation •"),this::messages);
            navigationItem(bottom,"Trending",title.equals("Trending News"),()->{newsRegion="canada";news();});navigationItem(bottom,"Saved",title.equals("Saved"),this::saved);add(root,bottom);
        }
        setContentView(root);root.requestApplyInsets();root.requestFocus();
    }
    private void load(Task work,Render render) {load(work,render,false);}
    private void load(Task work,Render render,boolean quiet) {
        if(busy||destroyed)return;
        busy=true;if(!quiet)status.setText("Loading…");
        executor.execute(()->{
            try {
                JSONObject result=work.run();
                runOnUiThread(()->{if(destroyed)return;busy=false;status.setText("");render.show(result);});
            }catch(Exception e){
                runOnUiThread(()->{
                    if(destroyed)return;busy=false;
                    if(pendingAnchor!=null){cancelAnchor();scheduleVideoScan();}
                    if(e instanceof GiverApi.Failure && ((GiverApi.Failure)e).status==401 && viewer!=null){
                        viewer=null;loginScreen();status.setText("Please sign in again.");return;
                    }
                    if(e instanceof GiverApi.Failure && ((GiverApi.Failure)e).status==403 && viewer!=null){
                        // Recheck current account state without ever weakening the server gate.
                        status.setText(e.getMessage());return;
                    }
                    status.setText(e instanceof GiverApi.Failure?e.getMessage():"Could not connect to Giv’er. Try again.");
                });
            }
        });
    }
    private void authenticated(Task work,Render render) {
        load(()->{JSONObject member=api.me();if(!Contract.normalAccess(member))return GiverApi.json("restricted",member);
            return GiverApi.json("viewer",member,"result",work.run());},envelope->{
            JSONObject restricted=envelope.optJSONObject("restricted");
            if(restricted!=null){viewer=restricted;restrictedScreen();return;}
            viewer=envelope.optJSONObject("viewer");JSONObject result=envelope.optJSONObject("result");if(result!=null)render.show(result);restoreAfterRender();refreshAlertBadge();
        });
    }
    private void refreshAlertBadge(){
        final Button badge=alertButton;final LinearLayout expected=root;final String member=owner();
        if(badge==null||!Contract.validId(member))return;
        executor.execute(()->{try{int n=Math.max(0,api.get("/api/notifications?unread=1&followers=1&radar=1&moderation=1").optInt("unread"));
            runOnUiThread(()->{if(!destroyed&&root==expected&&badge==alertButton&&member.equals(owner())){badge.setText(n==0?"Alerts":"Alerts "+(n>99?"99+":n));badge.setContentDescription(n==0?"Alerts":"Alerts, "+n+" unread");}});
        }catch(Exception ignored){}});
    }
    private void reactPreserving(String id,String action,String reaction,Runnable after){
        final ScrollAnchor initial=capturePostScroll();final ScrollView source=scroll;final LinearLayout expected=root;
        final long initiatingTouchEpoch=touchEpoch;
        if(routeKey.startsWith("home:")&&homeFeed!=null){
            final LinearLayout feed=homeFeed;final String member=owner(),route=routeKey,requestTab=tab;final boolean requestCanada=canada;
            final Object priorMember=jsonTree(viewer);
            load(()->{
                JSONObject current=api.me();
                if(!Contract.normalAccess(current)||!member.equals(current.optString("id")))return GiverApi.json("member",current,"changed",true);
                api.react(id,action,reaction);
                try{
                    JSONObject fresh=api.me();
                    if(!Contract.normalAccess(fresh)||!member.equals(fresh.optString("id")))return GiverApi.json("member",fresh,"changed",true);
                    return GiverApi.json("member",fresh,"feed",api.feed("campfire".equals(requestTab)?"latest":requestTab,requestCanada));
                }catch(GiverApi.Failure failure){
                    if(failure.status==401||failure.status==403)throw failure;
                    throw new GiverApi.Failure(503,"Action saved, but the feed could not refresh. Refresh before trying again.");
                }catch(Exception failure){throw new GiverApi.Failure(503,"Action saved, but the feed could not refresh. Refresh before trying again.");}
            },result->{
                if(root!=expected||scroll!=source||homeFeed!=feed||!route.equals(routeKey))return;
                JSONObject fresh=result.optJSONObject("member");
                if(fresh==null){viewer=null;loginScreen();return;}if(!Contract.normalAccess(fresh)){viewer=fresh;restrictedScreen();return;}
                viewer=fresh;
                if(result.optBoolean("changed")||!member.equals(owner())){homeDraft=null;home();return;}
                JSONObject freshFeed=result.optJSONObject("feed");if(freshFeed==null)return;
                ScrollAnchor chosen=touchEpoch==initiatingTouchEpoch?initial:capturePostScroll();
                reconcileHomePosts(freshFeed.optJSONArray("posts"),chosen,java.util.Objects.equals(priorMember,jsonTree(fresh)));
                refreshAlertBadge();
            },true);
            return;
        }
        mutate(()->api.react(id,action,reaction),()->{
            if(root!=expected||scroll!=source)return;
            refreshPreservingPostScroll(touchEpoch==initiatingTouchEpoch?initial:capturePostScroll(),after);
        });
    }
    /** Compare complete fresh guarded JSON except the narrow action row projection.
     * Unknown fields, content, membership and media changes intentionally force a fresh row render. */
    private static Object jsonTree(Object value){
        if(value==null||value==JSONObject.NULL)return null;
        if(value instanceof JSONObject){JSONObject source=(JSONObject)value;java.util.Map<String,Object> out=new java.util.LinkedHashMap<>();java.util.Iterator<String> keys=source.keys();while(keys.hasNext()){String k=keys.next();out.put(k,jsonTree(source.opt(k)));}return out;}
        if(value instanceof JSONArray){JSONArray source=(JSONArray)value;java.util.List<Object> out=new java.util.ArrayList<>();for(int i=0;i<source.length();i++)out.add(jsonTree(source.opt(i)));return out;}
        return value;
    }
    @SuppressWarnings("unchecked") private static java.util.Map<String,Object> postTree(JSONObject p){return (java.util.Map<String,Object>)jsonTree(p);}
    private boolean reconcileActionsOnly(JSONArray rows,boolean sameMember){
        if(!sameMember||rows==null)return false;
        java.util.ArrayList<JSONObject> fresh=new java.util.ArrayList<>();
        for(int i=0;i<rows.length();i++){JSONObject p=rows.optJSONObject(i);if(Contract.visiblePost(p))fresh.add(p);}
        if(fresh.size()!=homeRows.size())return false;
        java.util.HashSet<String> ids=new java.util.HashSet<>();
        for(int i=0;i<fresh.size();i++){JSONObject p=fresh.get(i);HomePostRow old=homeRows.get(i);
            if(!old.view.isAttachedToWindow()||!ids.add(p.optString("id"))||!HomeParity.samePostContent(postTree(old.post),postTree(p)))return false;
        }
        for(int i=0;i<fresh.size();i++){HomePostRow row=homeRows.get(i);JSONObject p=fresh.get(i);if(!java.util.Objects.equals(postTree(row.post),postTree(p)))row.update(p);}
        return true;
    }
    /** Existing Home stays mounted during fetch and draw. If the fresh server response changes
     * only engagement counters/state, update the actual four controls and leave media/views intact. */
    private void reconcileHomePosts(JSONArray rows,ScrollAnchor anchor,boolean sameMember){
        final LinearLayout feed=homeFeed;if(feed==null)return;
        cancelAnchor();pendingAnchor=anchor;pendingAnchorRoot=root;preservingScreen=true;
        try{
            stableCampfire=true;
            JSONArray fresh="campfire".equals(tab)?campfire(rows):rows;
            if(!reconcileActionsOnly(fresh,sameMember)){
                preservePhotosForScreen(routeKey);preservedPhotoDrafts.remove("root:"+routeKey);
                dismissGallery();photoHandler.removeCallbacks(photoScan);
                for(PhotoCell cell:new java.util.ArrayList<>(photoCells))cell.release();photoCells.clear();
                releaseCommunityGIFs();gifCells.clear();
                clearVideoCards();postMarkers.clear();homeRows.clear();feed.removeAllViews();
                renderPosts(feed,fresh,this::home);
            }
        }finally{preservingScreen=false;}
        if(anchorScope(anchor))restoreAfterRender();else{cancelAnchor();scheduleVideoScan();}
    }
    private void refreshHomePosts(ScrollAnchor before){
        final LinearLayout expected=root,feed=homeFeed;final String member=owner(),route=routeKey;
        final String requestTab=tab;final boolean requestCanada=canada;final long epoch=touchEpoch;final Object priorMember=jsonTree(viewer);
        authenticated(()->api.feed("campfire".equals(requestTab)?"latest":requestTab,requestCanada),r->{
            if(root!=expected||homeFeed!=feed||!route.equals(routeKey))return;
            if(!member.equals(owner())){homeDraft=null;home();return;}
            reconcileHomePosts(r.optJSONArray("posts"),epoch==touchEpoch?before:capturePostScroll(),java.util.Objects.equals(priorMember,jsonTree(viewer)));
        });
    }
    private void mutate(Task work,Runnable success) { authenticated(work,ignored->success.run()); }
    private void site(String path){
        if(!path.startsWith("/")||path.startsWith("//"))return;
        try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(GiverApi.ORIGIN+path)));}
        catch(ActivityNotFoundException e){status.setText("Open joingiver.ca in your browser.");}
    }
    private void setLoginPasswordVisible(boolean visible){
        if(loginPasswordField==null||loginPasswordEye==null)return;
        EditText field=loginPasswordField;
        boolean alreadyVisible=field.getTransformationMethod()==null;
        if(alreadyVisible!=visible){
            int start=field.getSelectionStart(),end=field.getSelectionEnd();
            field.setTransformationMethod(visible?null:android.text.method.PasswordTransformationMethod.getInstance());
            // Keep the same EditText, password input type, autofill hint and cursor/selection.
            if(start>=0&&end>=0)field.setSelection(Math.min(start,field.length()),Math.min(end,field.length()));
        }
        String action=visible?"Hide password":"Show password";
        loginPasswordEye.setContentDescription(action);loginPasswordEye.setImageDrawable(navigationIcon(action,TEXT));
    }
    private void restoreSessionScreen(){
        viewer=null;screen("Restoring session",false,true);
        add(content,label("Checking your saved sign-in with Giv’er. Your password is never stored by the app.",16,MUTED));
        add(content,button("Retry",this::restoreSessionScreen,false));
        add(content,button("Sign in instead",()->load(()->{api.clear();return new JSONObject();},r->loginScreen()),false));
        load(()->{
            try{return GiverApi.json("member",api.me());}
            catch(GiverApi.Failure failure){if(failure.status==401)return GiverApi.json("expired",true);throw failure;}
        },result->{
            JSONObject restored=result.optJSONObject("member");
            if(restored==null){loginScreen();status.setText("Your session expired. Please sign in again.");return;}
            viewer=restored;if(Contract.normalAccess(restored))home();else restrictedScreen();
        });
    }
    private void loginScreen(){
        screen("🇨🇦 Giv’er",false,true);add(content,label("Canada’s social network",16,MUTED));space(content,16);
        EditText login=field("Handle or email",1,false);login.setAutofillHints(View.AUTOFILL_HINT_USERNAME);
        EditText password=field("Password",1,true);add(content,login);
        LinearLayout passwordRow=horizontal();
        passwordRow.addView(password,new LinearLayout.LayoutParams(0,-2,1));
        ImageButton eye=new ImageButton(this);eye.setBackground(touch(BG,12,LINE));eye.setScaleType(ImageView.ScaleType.CENTER_INSIDE);eye.setPadding(dp(12),dp(12),dp(12),dp(12));eye.setMinimumWidth(dp(48));eye.setMinimumHeight(dp(48));eye.setFocusable(true);eye.setSaveEnabled(false);eye.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        LinearLayout.LayoutParams eyeParams=new LinearLayout.LayoutParams(dp(48),dp(48));eyeParams.setMarginStart(dp(6));passwordRow.addView(eye,eyeParams);
        loginPasswordField=password;loginPasswordEye=eye;setLoginPasswordVisible(false);
        eye.setOnClickListener(v->{if(!busy)setLoginPasswordVisible(password.getTransformationMethod()!=null);});
        add(content,passwordRow);space(content,10);
        add(content,button("Sign in",()->{
            setLoginPasswordVisible(false);
            String entered=login.getText().toString(),secret=password.getText().toString();
            if(entered.trim().isEmpty()||secret.isEmpty()){status.setText("Enter your handle or email and password.");return;}
            password.setText("");
            load(()->api.login(entered,secret),member->{viewer=member;if(Contract.normalAccess(member))home();else restrictedScreen();});
        },true));
        add(content,button("Create account on website",()->site("/"),false));
        add(content,button("Forgot password",this::forgot,false));
        add(content,button("Privacy and support",()->site("/support"),false));
        add(content,label("Use your existing Giv’er account. Your expiring sign-in is kept encrypted when secure device storage is available; your password is not saved by the app.",13,MUTED));
    }
    private void forgot(){
        screen("Forgot password",false,true);EditText email=field("Email address",1,false);email.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);add(content,email);
        add(content,button("Send reset link",()->{
            String value=email.getText().toString().trim();
            if(value.isEmpty()){status.setText("Enter your email.");return;}
            load(()->api.request("POST","/api/auth/forgot",GiverApi.json("email",value),false),r->status.setText(r.optString("message","If eligible, check your email for a recovery link.")));
        },true));add(content,button("Back to sign in",this::loginScreen,false));
    }
    private void restrictedScreen(){
        screen("Account eligibility",false,true);
        String access=viewer.optJSONObject("agePolicy")==null?"unknown":viewer.optJSONObject("agePolicy").optString("access");
        add(content,label("Giv’er access is restricted. Follow the account eligibility instructions on the website or contact support.",16,TEXT));
        if(access.equals("declare")){
            add(content,button("I am 18 or older",()->confirm("Confirm age","Confirm only if you are at least 18.",()->{
                load(()->{api.write("/api/age/declaration",GiverApi.json("eligibility","adult"));return api.me();},m->{viewer=m;if(Contract.normalAccess(m))home();else restrictedScreen();});
            }),true));
            add(content,button("I am under 18",()->confirm("Confirm age","This account will not have access to the adult service.",()->load(()->{api.write("/api/age/declaration",GiverApi.json("eligibility","ineligible"));return api.me();},m->{viewer=m;restrictedScreen();})),false));
        }
        add(content,button("Support",()->site("/support"),false));add(content,button("Delete account",this::deleteAccount,false));add(content,button("Sign out",this::logout,false));
    }
    private void home(){
        stableCampfire=preservingScreen&&routeKey.equals("home:"+tab+":"+canada);screen("",true,false,"home:"+tab+":"+canada); refresh=this::home;
        LinearLayout filters=horizontal();add(content,filters);feedTab(filters,"Latest","latest");feedTab(filters,"Following","following");feedTab(filters,"Campfire","campfire");
        LinearLayout region=row(content);regionChip(region,"Anywhere",!canada,()->{canada=false;home();});regionChip(region,"🇨🇦 Canada only",canada,()->{canada=true;home();});
        pill(region,"Cabins",false,this::cabins);pill(region,"Trending News",false,()->{newsRegion="canada";news();});pill(region,"Jukebox",false,this::jukebox);
        LinearLayout feed=column();homeFeed=feed;add(content,feed);attachHomeComposer();
        authenticated(()->api.feed("campfire".equals(tab)?"latest":tab,canada),r->renderPosts(feed,"campfire".equals(tab)?campfire(r.optJSONArray("posts")):r.optJSONArray("posts"),this::home));
    }
    private LinearLayout card(LinearLayout parent){LinearLayout box=column();box.setPadding(dp(12),dp(12),dp(12),dp(12));box.setBackground(bg(CARD,12));
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.setMargins(0,dp(6),0,dp(6));parent.addView(box,p);return box;}
    private EditText composer(LinearLayout parent,String hint,String reply,String quote,Runnable after){
        return composer(parent,hint,reply,quote,null,after);
    }
    private EditText composer(LinearLayout parent,String hint,String reply,String quote,String cabinId,Runnable after){
        LinearLayout box=card(parent);EditText draft=field(hint,3,false);add(box,draft);space(box,8);
        LinearLayout composeActions=horizontal();composeActions.setGravity(Gravity.END|Gravity.CENTER_VERTICAL);
        final String[] warningBody={null};
        TextView piiWarning=label("",14,ACCENT);piiWarning.setVisibility(View.GONE);add(box,piiWarning);
        CheckBox pii=new CheckBox(this);pii.setText("I confirm publishing this exact draft containing possible personal information");pii.setTextColor(TEXT);pii.setVisibility(View.GONE);add(box,pii);
        final LinearLayout draftRoot=root;final String draftOwner=owner();
        PhotoDraft photos=new PhotoDraft(box,draft,reply!=null?"reply:"+reply:quote!=null?"quote:"+quote:"root:"+routeKey,()->{warningBody[0]=null;pii.setChecked(false);pii.setVisibility(View.GONE);piiWarning.setVisibility(View.GONE);});
        draft.addTextChangedListener(new android.text.TextWatcher(){
            public void beforeTextChanged(CharSequence s,int start,int count,int after){}
            public void onTextChanged(CharSequence s,int start,int before,int count){warningBody[0]=null;pii.setChecked(false);pii.setVisibility(View.GONE);piiWarning.setVisibility(View.GONE);}
            public void afterTextChanged(android.text.Editable e){}
        });
        Button publish=button("Full Send",()->{
            String body=draft.getText().toString().trim();
            if(body.isEmpty()&&!photos.hasMedia()){status.setText("Write something or choose a photo or video first.");return;}
            if(body.length()>2000){status.setText("Posts can be up to 2,000 characters.");return;}
            ComposeShareLinks.Inspection safe=ComposeShareLinks.inspect(body);
            if(safe.blocked){status.setText(ComposeShareLinks.WARNING);return;}
            boolean confirmed=pii.isChecked()&&safe.text.equals(warningBody[0]);
            if(warningBody[0]!=null&&!confirmed){status.setText("Review the personal information warning before sending.");return;}
            java.util.ArrayList<PendingPhoto> selected=photos.snapshot();PostVideo.Prepared clip=photos.video;PendingGIF gif=photos.gif;
            if(gif!=null&&(!gif.rights||clip!=null||!selected.isEmpty())){status.setText("Choose one GIF with no other attachments and confirm your sharing rights.");return;}
            boolean hasAttachment=!selected.isEmpty()||clip!=null||gif!=null;
            if(hasAttachment)draft.setEnabled(false);
            mutate(()->{
                try{
                    java.util.List<String> ids=uploadDraftPhotos(selected,draftOwner);String videoId=uploadDraftVideo(clip,draftOwner),gifId=uploadDraftGIF(gif,draftOwner,photos.draftClient,photos.draftEpoch);
                    if(gif!=null&&(photos.draftClient!=api||photos.draftClient.sessionVersion()!=photos.draftEpoch))throw new GiverApi.Failure(401,"Sign in again before sharing a GIF.");
                    return cabinId==null?api.publish(safe.text,reply,quote,confirmed,ids,videoId,gifId):api.publishCabin(cabinId,safe.text,confirmed,ids,videoId,gifId);
                }
                catch(GiverApi.Failure failure){
                    if(hasAttachment)runOnUiThread(()->{if(photos.current())draft.setEnabled(true);});
                    if(!failure.piiFlags.isEmpty())runOnUiThread(()->{
                        if(root!=draftRoot||!draftOwner.equals(owner())||!draft.isAttachedToWindow()||
                            !draft.getText().toString().trim().equals(body))return;
                        warningBody[0]=safe.text;pii.setChecked(false);piiWarning.setText(piiMessage(failure));piiWarning.setVisibility(View.VISIBLE);pii.setVisibility(View.VISIBLE);
                    });
                    throw failure;
                }catch(Exception failure){
                    if(hasAttachment){
                        runOnUiThread(()->{if(photos.current())draft.setEnabled(true);});
                        throw new GiverApi.Failure(500,"Could not confirm media sharing. Check your feed before retrying.");
                    }
                    throw failure;
                }
            },()->{photos.clear();draft.setEnabled(true);draft.setText("");if(reply!=null||quote!=null)refreshPreservingPostScroll(after);else after.run();});
        },true);
        new DraftLinkGuard(box,draft,publish);
        composeActions.addView(publish,new LinearLayout.LayoutParams(-2,-2));add(box,composeActions);return draft;
    }
    private static String piiMessage(GiverApi.Failure failure){
        java.util.ArrayList<String> parts=new java.util.ArrayList<>();
        for(String flag:failure.piiFlags)parts.add("phone".equals(flag)?"possible phone number":"sin".equals(flag)?"possible SIN-like number":"possible street address");
        return "This draft may include personal information ("+String.join(", ",parts)+"). Publishing it can put someone at risk. Edit the draft or explicitly confirm before sending.";
    }
    private static final String[] REACTION_VALUES={"like","love","laugh","wow","sad","cheer","angry","skull"};
    private static final String[] REACTION_NAMES={"Like","Love","Laugh","Wow","Sad","Cheer","Angry","Skull"};
    private static final String[] REACTION_EMOJI={"👍","❤️","😂","😮","😢","🙌","😡","💀"};
    private static int reactionIndex(String value){for(int i=0;i<REACTION_VALUES.length;i++)if(REACTION_VALUES[i].equals(value))return i;return -1;}
    private void chooseReaction(JSONObject post,Runnable after){
        String id=post.optString("id");if(!Contract.validId(id))return;
        int selected=reactionIndex(post.optString("reaction"));
        JSONObject counts=post.optJSONObject("reactionCounts");String[] options=new String[REACTION_VALUES.length];
        for(int i=0;i<options.length;i++){
            String count=counts==null?"":" · "+Math.max(0,counts.optInt(REACTION_VALUES[i]));
            options[i]=REACTION_EMOJI[i]+" "+REACTION_NAMES[i]+count+(selected==i?" (selected)":"");
        }
        final LinearLayout expected=root;final String member=owner();
        dialog().setTitle("Choose a reaction").setItems(options,(dialog,which)->{
            if(busy||root!=expected||!member.equals(owner()))return;
            reactPreserving(id,"reaction",selected==which?null:REACTION_VALUES[which],after);
        }).setNegativeButton("Cancel",null).show();
    }
    private void renderPosts(LinearLayout parent,JSONArray posts,Runnable after){
        if(posts==null||posts.length()==0){add(parent,label("No posts here yet.",16,MUTED));return;}
        for(int i=0;i<posts.length();i++){JSONObject p=posts.optJSONObject(i);if(Contract.visiblePost(p))post(parent,p,after);}
    }
    private final class HomePostRow {
        final LinearLayout view;final JSONObject post;final Button react,boost,reply,save;
        final Runnable after;final String id;
        HomePostRow(LinearLayout box,JSONObject p,Runnable after){
            this.view=box;this.post=p;this.after=after;id=p.optString("id");
            LinearLayout actions=horizontal();
            react=flatButton("",MUTED,()->reactPreserving(id,"reaction",post.isNull("reaction")?"like":null,after));
            react.setOnLongClickListener(v->{if(!busy)chooseReaction(post,after);return true;});
            boost=flatButton("",MUTED,()->reactPreserving(id,"boost",null,after));
            reply=flatButton("",MUTED,()->inlineComposer(box,"Write a reply",id,null,after));
            save=flatButton("",MUTED,()->reactPreserving(id,"bookmark",null,after));
            for(Button control:new Button[]{react,boost,reply,save}){control.setTextSize(13);control.setGravity(Gravity.CENTER);actions.addView(control,new LinearLayout.LayoutParams(0,-2,1));}
            add(box,actions);bind();
        }
        void update(JSONObject fresh){
            // Only the exact mutable interaction fields may be copied after complete equality
            // of all other post content. Existing callbacks (including overflow picker) see fresh values.
            for(String k:HomeParity.ACTION_FIELDS){
                if(!fresh.has(k)){post.remove(k);continue;}
                try{post.put(k,fresh.get(k));}catch(org.json.JSONException invalid){throw new IllegalStateException(invalid);}
            }bind();
        }
        void bind(){
            int reaction=reactionIndex(post.optString("reaction"));boolean selected=!post.isNull("reaction");int total=Math.max(0,post.optInt("likeCount"));
            JSONObject counts=post.optJSONObject("reactionCounts");
            if(!post.has("likeCount")&&counts!=null){long sum=0;java.util.Iterator<String> keys=counts.keys();while(keys.hasNext())sum+=Math.max(0,counts.optInt(keys.next()));total=(int)Math.min(sum,Integer.MAX_VALUE);}
            String name=reaction>=0?REACTION_NAMES[reaction]:selected?"Other reaction":"Like";
            react.setText((reaction>=0?REACTION_EMOJI[reaction]:selected?"•":"👍")+" "+total);react.setTextColor(selected?ACCENT:MUTED);
            react.setContentDescription(name+", "+total+" total reactions"+(selected?", selected":"")+". Tap to "+(selected?"remove":"like")+", touch and hold to choose a reaction.");
            boolean boosted=post.optBoolean("boosted"),bookmarked=post.optBoolean("bookmarked");
            boost.setText(boosted?"↻ Undo":"↻ Repost");boost.setTextColor(boosted?ACCENT:MUTED);reply.setText("Reply "+post.optInt("replyCount"));
            save.setText(bookmarked?"Saved":"Save");save.setTextColor(bookmarked?ACCENT:MUTED);
        }
    }
    private void post(LinearLayout parent,JSONObject p,Runnable after){
        JSONObject author=p.optJSONObject("author");String id=p.optString("id"), handle=author.optString("handle");
        LinearLayout box=card(parent);box.setPadding(dp(10),dp(7),dp(10),dp(7));((LinearLayout.LayoutParams)box.getLayoutParams()).setMargins(0,dp(3),0,dp(3));markPost(id,box);
        LinearLayout header=horizontal();header.setGravity(Gravity.TOP);
        String name=Contract.validHandle(handle)?author.optString("displayName","A member"):"A member";
        TextView avatar=label(name.isEmpty()?"?":name.substring(0,name.offsetByCodePoints(0,1)).toUpperCase(java.util.Locale.ROOT),20,Color.WHITE);
        avatar.setGravity(Gravity.CENTER);avatar.setTypeface(null,Typeface.BOLD);avatar.setBackground(bg(0xff394653,28));
        FrameLayout portrait=new FrameLayout(this);portrait.setBackground(bg(0xff394653,28));portrait.setClipToOutline(true);portrait.addView(avatar,new FrameLayout.LayoutParams(-1,-1));
        LinearLayout.LayoutParams avatarParams=new LinearLayout.LayoutParams(dp(44),dp(44));avatarParams.setMarginEnd(dp(10));header.addView(portrait,avatarParams);
        loadPortrait(portrait,author,handle);
        LinearLayout identity=column();header.addView(identity,new LinearLayout.LayoutParams(0,-2,1));
        LinearLayout nameRow=horizontal();TextView display=label(name,17,TEXT);display.setTypeface(null,Typeface.BOLD);display.setMaxLines(2);display.setEllipsize(TextUtils.TruncateAt.END);
        nameRow.addView(display,new LinearLayout.LayoutParams(-2,-2));if(author.optBoolean("founderBadge")){
            // Reserve badge width without stretching the name to the right edge.
            ((LinearLayout.LayoutParams)display.getLayoutParams()).width=0;
            ((LinearLayout.LayoutParams)display.getLayoutParams()).weight=1;
            TextView badge=label("1st 100",12,GOLD_INK);badge.setTypeface(null,Typeface.BOLD);badge.setGravity(Gravity.CENTER);badge.setPadding(dp(7),dp(3),dp(7),dp(3));badge.setBackground(bg(GOLD,12));
            LinearLayout.LayoutParams badgeParams=new LinearLayout.LayoutParams(-2,-2);badgeParams.setMarginStart(dp(4));nameRow.addView(badge,badgeParams);
        }else{((LinearLayout.LayoutParams)display.getLayoutParams()).width=-1;}
        add(identity,nameRow);String province=author.isNull("province")?"":author.optString("province","");
        TextView username=label(Contract.validHandle(handle)?"@"+handle+(province.isEmpty()?"":" · "+province):"",13,MUTED);
        username.setSingleLine(true);username.setEllipsize(TextUtils.TruncateAt.END);add(identity,username);
        if(Contract.validHandle(handle)){View.OnClickListener openProfile=v->{if(!busy)profile(handle,null);};identity.setOnClickListener(openProfile);portrait.setOnClickListener(openProfile);identity.setContentDescription("View profile of "+name+" @"+handle);portrait.setContentDescription("View profile of "+name);}
        LinearLayout extra=column();extra.setVisibility(View.GONE);Button more=flatButton("⋯",MUTED,()->extra.setVisibility(extra.getVisibility()==View.VISIBLE?View.GONE:View.VISIBLE));more.setContentDescription("More post actions");more.setMinimumWidth(dp(48));
        header.addView(more,new LinearLayout.LayoutParams(dp(48),-2));add(box,header);space(box,2);
        String posted="";
        try{long created=java.time.Instant.parse(p.optString("createdAt")).toEpochMilli();posted=HomeParity.timestamp(created,System.currentTimeMillis());}catch(Exception ignored){}
        if(!p.isNull("editedAt"))posted+=(posted.isEmpty()?"":" · ")+"Edited";
        if(!posted.isEmpty()){TextView time=label(posted,13,MUTED);
            try{long created=java.time.Instant.parse(p.optString("createdAt")).toEpochMilli();time.setContentDescription(android.text.format.DateUtils.getRelativeTimeSpanString(created,System.currentTimeMillis(),android.text.format.DateUtils.MINUTE_IN_MILLIS)+(p.isNull("editedAt")?"":" · Edited"));}catch(Exception ignored){}
            add(box,time);
        }
        String protectedBody=ComposeShareLinks.inspect(p.optString("body")).text;
        TextView body=label(protectedBody,17,TEXT);body.setLineSpacing(dp(2),1.04f);body.setTextIsSelectable(true);add(box,body);
        if(HomeParity.plainBody(protectedBody)&&!protectedBody.contains(ComposeShareLinks.PLACEHOLDER)){
            final LinearLayout owning=root;
            android.view.GestureDetector tap=new android.view.GestureDetector(this,new android.view.GestureDetector.SimpleOnGestureListener(){
                @Override public boolean onDown(MotionEvent event){return true;}
                @Override public boolean onSingleTapConfirmed(MotionEvent event){
                    if(root==owning&&!busy&&body.isAttachedToWindow()&&body.getSelectionStart()==body.getSelectionEnd())openPostThread(id);
                    return true;
                }
            });
            // Let the TextView and parent keep ordinary double-tap/long-press selection and swipe.
            body.setOnTouchListener((v,event)->{tap.onTouchEvent(event);return false;});
        }
        if(!routeKey.equals("jukebox"))addVideoCard(box,protectedBody);
        String postCabin=p.optString("cabinId"),postCabinName=p.optString("cabinName");
        if(DiscoveryLinks.cabinId(postCabin)&&!postCabinName.isEmpty()&&!"null".equals(postCabinName)&&!routeKey.equals("cabin:"+postCabin))
            add(box,flatButton("🛖 "+postCabinName,MUTED,()->cabin(postCabin)));
        boolean ownPost=viewer!=null&&Contract.validId(viewer.optString("id"))&&viewer.optString("id").equals(author.optString("id"));
        if(ownPost&&protectedBody.contains(ComposeShareLinks.PLACEHOLDER)&&
            (!viewer.has("visibility")||"public".equals(viewer.optString("visibility"))))
            new RepairLinkCard(box,id,viewer.optString("id"),after);
        renderPostPhotos(box,p,false);renderNativeClip(box,p,false);renderCommunityGIF(box,p,false);
        if(!p.isNull("giphyId"))add(box,label("Attachment playback is not yet supported in this Android beta.",13,MUTED));
        JSONObject q=p.optJSONObject("quote");
        if(q!=null){LinearLayout quoted=card(box);quoted.setBackground(bordered(BG,10,LINE));if(Contract.visibleQuote(q)){
            add(quoted,label("Quoted post • "+q.optString("authorName"),14,MUTED));add(quoted,label(ComposeShareLinks.inspect(q.optString("body")).text,15,TEXT));renderPostPhotos(quoted,q,true);renderNativeClip(quoted,q,true);renderCommunityGIF(quoted,q,true);
            if(!q.isNull("editedAt"))add(quoted,label("Edited",13,MUTED));
            LinearLayout quoteActions=horizontal();quoteActions.setGravity(Gravity.END);quoteActions.addView(flatButton("Open original",MUTED,()->openPostThread(q.optString("id"))),new LinearLayout.LayoutParams(-2,-2));add(quoted,quoteActions);
        }else add(quoted,label("Original post unavailable.",14,MUTED));}
        JSONObject note=p.optJSONObject("contextNote");if(note!=null)add(box,label("Context note: "+ComposeShareLinks.inspect(note.optString("body")).text,14,MUTED));
        space(box,4);
        HomePostRow postRow=new HomePostRow(box,p,after);
        if(parent==homeFeed)homeRows.add(postRow);
        add(extra,flatButton("Open",MUTED,()->{extra.setVisibility(View.GONE);openPostThread(id);}));
        add(extra,flatButton("Quote",MUTED,()->{extra.setVisibility(View.GONE);inlineComposer(box,"Quote post",null,id,after);}));
        add(extra,flatButton("Reactions ▾",MUTED,()->{extra.setVisibility(View.GONE);chooseReaction(p,after);}));
        add(extra,flatButton("Copy Link",MUTED,()->{extra.setVisibility(View.GONE);if(Contract.validId(id)){android.content.ClipboardManager clipboard=(android.content.ClipboardManager)getSystemService(CLIPBOARD_SERVICE);clipboard.setPrimaryClip(android.content.ClipData.newPlainText("Giv’er post",GiverApi.ORIGIN+"/p/"+id));status.setText("Post link copied.");}}));
        add(extra,flatButton("Context Note",MUTED,()->{extra.setVisibility(View.GONE);if(Contract.validId(id))site("/p/"+id);}));

        long remaining=Contract.editRemaining(p,viewer);
        if(remaining>0){
            Button edit=flatButton("Edit post",ACCENT,()->{extra.setVisibility(View.GONE);inlineEdit(box,p,after);});edit.setTextSize(13);
            add(extra,edit);
            edit.postDelayed(()->edit.setVisibility(View.GONE),remaining);
        }
        if(viewer!=null && author.optString("id").equals(viewer.optString("id")))add(extra,flatButton("Delete",ACCENT,()->confirm("Delete post?","This removes the post from Giv’er.",()->mutate(()->{api.deletePost(id);return new JSONObject();},()->refreshPreservingPostScroll(after)))));
        else add(extra,flatButton("Report",MUTED,()->report("post",id)));
        if(Contract.validHandle(handle) && viewer!=null && !handle.equals(viewer.optString("handle")))add(extra,flatButton("Block",MUTED,()->confirm("Block @"+handle+"?","This will restrict interactions with this account.",()->mutate(()->{api.relate(handle,"block");return new JSONObject();},()->refreshPreservingPostScroll(this::home)))));add(box,extra);
    }
    private void loadPortrait(FrameLayout target,JSONObject author,String handle){
        String avatarId=author.optString("avatarId","");if(!Contract.validHandle(handle)||!Contract.validId(avatarId)||viewer==null)return;
        LinearLayout owningScreen=root;GiverApi owningApi=api;String viewerId=viewer.optString("id");
        avatarExecutor.execute(()->{
            try{
                byte[] bytes=owningApi.avatar(handle,avatarId);if(bytes==null||bytes.length==0)return;
                android.graphics.BitmapFactory.Options bounds=new android.graphics.BitmapFactory.Options();bounds.inJustDecodeBounds=true;
                android.graphics.BitmapFactory.decodeByteArray(bytes,0,bytes.length,bounds);
                if(bounds.outWidth<=0||bounds.outHeight<=0||bounds.outWidth>4096||bounds.outHeight>4096)return;
                android.graphics.BitmapFactory.Options options=new android.graphics.BitmapFactory.Options();
                options.inSampleSize=1;while(Math.max(bounds.outWidth,bounds.outHeight)/options.inSampleSize>192)options.inSampleSize*=2;
                android.graphics.Bitmap image=android.graphics.BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);if(image==null)return;
                runOnUiThread(()->{
                    if(destroyed||api!=owningApi||root!=owningScreen||viewer==null||!viewerId.equals(viewer.optString("id"))||!Contract.normalAccess(viewer)||!target.isAttachedToWindow()){image.recycle();return;}
                    ImageView photo=new ImageView(this);photo.setScaleType(ImageView.ScaleType.CENTER_CROP);photo.setImageBitmap(image);
                    photo.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);target.addView(photo,new FrameLayout.LayoutParams(-1,-1));
                });
            }catch(Exception ignored){/* Keep initials if the server rejects or cannot supply the image. */}
        });
    }
    private void inlineEdit(LinearLayout card,JSONObject post,Runnable after){
        final String tag="inline-post-edit";
        View open=card.findViewWithTag(tag);if(open!=null){card.removeView(open);setVideoEditing(card,false);return;}
        final long remaining=Contract.editRemaining(post,viewer);
        if(remaining<=0){status.setText("The five-minute editing window has closed.");return;}
        setVideoEditing(card,true);LinearLayout form=column();form.setTag(tag);add(card,form);
        EditText draft=field("Edit post text",3,false);
        draft.setText(post.optString("body"));add(form,draft);
        add(form,label("Attachments stay the same.",13,MUTED));
        CheckBox pii=new CheckBox(this);pii.setText("Confirm publishing text that may contain personal information");
        pii.setTextColor(TEXT);pii.setVisibility(View.GONE);add(form,pii);
        draft.addTextChangedListener(new android.text.TextWatcher(){
            public void beforeTextChanged(CharSequence s,int start,int count,int after){}
            public void onTextChanged(CharSequence s,int start,int before,int count){pii.setChecked(false);pii.setVisibility(View.GONE);}
            public void afterTextChanged(android.text.Editable s){}
        });
        Button save=button("Save changes",()->{
            if(Contract.editRemaining(post,viewer)<=0){status.setText("The five-minute editing window has closed.");return;}
            String text=draft.getText().toString().trim();
            if(text.length()>2000){status.setText("Posts can be up to 2,000 characters.");return;}
            ComposeShareLinks.Inspection safe=ComposeShareLinks.inspect(text);
            if(safe.blocked){status.setText(ComposeShareLinks.WARNING);return;}
            boolean confirm=pii.isChecked();
            mutate(()->{
                try{return api.editPost(post.optString("id"),safe.text,post.isNull("editedAt")?null:post.optString("editedAt"),confirm);}
                catch(GiverApi.Failure failure){
                    if(failure.getMessage().contains("Confirm before publishing"))runOnUiThread(()->pii.setVisibility(View.VISIBLE));
                    throw failure;
                }
            },()->refreshPreservingPostScroll(after));
        },true);DraftLinkGuard links=new DraftLinkGuard(form,draft,save);add(form,save);
        add(form,button("Cancel edit",()->{card.removeView(form);setVideoEditing(card,false);},false));
        form.postDelayed(()->{links.expire();add(form,label("The five-minute editing window has closed.",13,MUTED));},remaining);
        draft.requestFocus();
    }
    private void inlineComposer(LinearLayout card,String hint,String reply,String quote,Runnable after){
        final String tag="inline-compose";View existing=card.findViewWithTag(tag);if(existing!=null){card.removeView(existing);return;}
        LinearLayout wrap=column();wrap.setTag(tag);add(card,wrap);composer(wrap,hint,reply,quote,after);
    }
    private void thread(String id){
        if(!Contract.validId(id))return;screen("Conversation",true,false,"thread:"+id);refresh=()->thread(id);
        authenticated(()->api.thread(id),r->{JSONObject parent=r.optJSONObject("parent");if(Contract.visiblePost(parent))post(content,parent,refresh);
            JSONObject p=r.optJSONObject("post");if(!Contract.visiblePost(p)){add(content,label("Post unavailable.",16,MUTED));return;}post(content,p,refresh);
            add(content,heading("Replies"));renderPosts(content,r.optJSONArray("replies"),refresh);});
    }

    private String owner(){return viewer==null?"":viewer.optString("id");}
    private void openDiscoveryLink(String url){
        // Links are independently allowlisted in the caller, and this action runs only from a button.
        try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE));}
        catch(ActivityNotFoundException e){status.setText("No browser is available to open this link.");}
    }
    private void cabins(){
        screen("Cabins",true,false,"cabins");refresh=this::cabins;
        add(content,button("The Jukebox",this::jukebox,false));
        add(content,label("Find your people. Join the Cabins that interest you and visit their dedicated feeds. Membership is private.",15,MUTED));
        authenticated(api::cabins,r->{
            JSONArray list=r.optJSONArray("cabins");if(list==null){add(content,label("Cabins are temporarily unavailable.",15,MUTED));return;}
            int count=0;
            for(boolean joined:new boolean[]{true,false}){
                boolean header=false;
                for(int i=0;i<list.length();i++){
                    JSONObject c=list.optJSONObject(i);
                    if(c==null||!DiscoveryLinks.cabinId(c.optString("id"))||!(c.opt("joined") instanceof Boolean)||c.optBoolean("joined")!=joined)continue;
                    String id=c.optString("id"),name=c.optString("name"),icon=c.optString("icon");
                    if(name.isEmpty())continue;
                    if(!header){add(content,heading(joined?"Your Cabins":"Explore Cabins"));header=true;}
                    count++;LinearLayout box=card(content);add(box,button(icon+" "+name,()->cabin(id),false));
                    add(box,label(c.optString("description"),14,MUTED));add(box,label(joined?"Joined":"Explore",13,MUTED));
                }
            }
            if(count==0)add(content,label("No Cabins are available.",15,MUTED));
        });
    }
    private void cabin(String id){
        if(!DiscoveryLinks.cabinId(id))return;
        String priorDraft=("cabin:"+id).equals(routeKey)&&cabinDraft!=null&&owner().equals(cabinDraftOwner)?cabinDraft.getText().toString():"";
        screen("Cabin",true,false,"cabin:"+id);refresh=()->cabin(id);
        add(content,button("← Cabins",this::cabins,false));
        authenticated(()->api.cabin(id),r->{
            JSONObject c=r.optJSONObject("cabin");
            if(c==null||!id.equals(c.optString("id"))||!(c.opt("joined") instanceof Boolean)){add(content,label("Cabin unavailable.",15,MUTED));return;}
            boolean joined=c.optBoolean("joined");add(content,heading(c.optString("icon")+" "+c.optString("name")));
            add(content,label(c.optString("description"),16,TEXT));
            add(content,label("Cabin posts stay out of Home and trending topics. They follow your Giv’er privacy settings. Membership is private; the Charter and reporting rules apply.",13,MUTED));
            if("music".equals(id))add(content,button("The Jukebox",this::jukebox,false));
            LinearLayout actions=row(content);
            action(actions,joined?"Leave Cabin":"Join Cabin",()->{
                Runnable change=()->mutate(()->api.membership(id,!joined),()->{if(cabinDraft!=null)cabinDraft.setText("");cabin(id);});
                if(joined&&cabinDraft!=null&&(cabinDraft.length()>0||selectedPhotos(cabinDraft)))confirm("Leave Cabin?","Leave this Cabin and discard your unsent draft?",change);
                else change.run();
            });
            action(actions,"Refresh",()->refreshPreservingPostScroll(()->cabin(id)));
            if(joined){
                cabinDraft=composer(content,"Start a conversation",null,null,id,()->cabin(id));cabinDraftOwner=owner();
                if(!priorDraft.isEmpty())cabinDraft.setText(priorDraft);
            }else add(content,label("Join to start a post in this Cabin. You can browse before joining.",15,MUTED));
            JSONArray posts=r.optJSONArray("posts");int count=0;
            if(posts!=null)for(int i=0;i<posts.length();i++){
                JSONObject p=posts.optJSONObject(i);
                if(Contract.visiblePost(p)&&id.equals(p.optString("cabinId"))){post(content,p,()->cabin(id));count++;}
            }
            if(count==0)add(content,label("This Cabin is quiet. Start a conversation!",15,MUTED));
        });
    }
    private static String dateTime(String raw){
        try{return java.time.format.DateTimeFormatter.ofLocalizedDateTime(java.time.format.FormatStyle.MEDIUM).withLocale(java.util.Locale.getDefault())
            .withZone(java.time.ZoneId.systemDefault()).format(java.time.Instant.parse(raw));}
        catch(Exception ignored){return "";}
    }
    private void news(){
        final String region=newsRegion;screen("Trending News",true,false,"news:"+region);refresh=this::news;
        LinearLayout filters=horizontal();add(content,filters);compact(filters,"🇨🇦 Canada","canada".equals(region)?ACCENT:MUTED,()->{newsRegion="canada";news();});
        compact(filters,"🌎 World","world".equals(region)?ACCENT:MUTED,()->{newsRegion="world";news();});compact(filters,"Refresh",MUTED,this::news);
        add(content,label("Recent stories from selected "+("canada".equals(region)?"Canadian":"international")+" news outlets. Newest coverage first, with similar headlines grouped. This is a snapshot of coverage, not a fact check or a global popularity ranking.",14,MUTED));
        add(content,label("Powered by FreeNewsApi.io. Open the original publisher for the full story. Some outlets may require a subscription.",13,MUTED));
        scheduleSectionRefresh(5*60_000L,this::news);
        authenticated(()->api.news(region),r->{
            String checked=dateTime(r.optString("updatedAt"));if(!checked.isEmpty())add(content,label("Last checked: "+checked+(r.optBoolean("stale")?" · Showing the last available update.":""),13,MUTED));
            if(r.optBoolean("unavailable")){add(content,label("News is temporarily unavailable. Please check back.",15,MUTED));return;}
            JSONArray stories=r.optJSONArray("stories");int count=0;
            if(stories!=null)for(int i=0;i<stories.length();i++){
                JSONObject story=stories.optJSONObject(i);if(story==null)continue;
                JSONArray articles=story.optJSONArray("articles");if(articles==null)continue;
                LinearLayout group=null;
                for(int j=0;j<articles.length();j++){
                    JSONObject article=articles.optJSONObject(j);if(article==null)continue;
                    String link=DiscoveryLinks.news(article.optString("url"),region),title=article.optString("title"),source=article.optString("source"),published=dateTime(article.optString("publishedAt"));
                    if(link==null||title.isEmpty()||source.isEmpty()||published.isEmpty())continue;
                    if(group==null){group=card(content);add(group,label(story.optInt("outletCount")>1?"Similar coverage from "+story.optInt("outletCount")+" outlets":"Recent coverage",13,MUTED));}
                    add(group,button(title,()->openDiscoveryLink(link),false));add(group,label(source+" · Published "+published,13,MUTED));count++;
                }
            }
            if(count==0)add(content,label("No recent matching stories are available.",15,MUTED));
        });
    }
    private static java.time.Instant instant(String raw){try{return java.time.Instant.parse(raw);}catch(Exception ignored){return null;}}
    private boolean trackVisible(JSONObject t){
        if(t==null||!Contract.visiblePost(t.optJSONObject("post")))return false;
        JSONObject p=t.optJSONObject("post");
        return "music".equals(p.optString("cabinId"))&&DiscoveryLinks.canonicalMusic(t.optString("link"),t.optString("provider"))!=null&&
            instant(t.optString("startsAt"))!=null&&instant(t.optString("endsAt"))!=null&&instant(t.optString("endsAt")).isAfter(instant(t.optString("startsAt")));
    }

    interface ApplePlayerFactory { InlinePlayer create(String url,Runnable failure); }
    private ApplePlayerFactory applePlayerFactory=(url,failure)->new AppleMusicPlayer(this,url,failure);
    private final ExecutorService musicExecutor=Executors.newSingleThreadExecutor();
    private final android.os.Handler musicHandler=new android.os.Handler(android.os.Looper.getMainLooper());
    private MusicSession musicSession;
    private final class MusicSession {
        final LinearLayout screen,queue,discussion,pinned,frameArea;final String owner,tabId;final GiverApi client;
        final TextView presence,titleLabel;final Runnable tick=this::heartbeat;
        String trackId,trackLink,trackTitle;InlinePlayer player;boolean sessionVisible,closed,checkPending;long sequence;int generation,previousScroll;
        MusicSession(){
            screen=root;owner=owner();client=api;tabId=java.util.UUID.randomUUID().toString();
            presence=label("Room activity unavailable.",13,MUTED);add(content,presence);discussion=column();add(content,discussion);queue=column();add(content,queue);
            pinned=column();pinned.setBackgroundColor(CARD);pinned.setPadding(dp(12),dp(4),dp(12),dp(4));
            LinearLayout bar=horizontal();titleLabel=label("",15,TEXT);titleLabel.setMaxLines(1);titleLabel.setEllipsize(TextUtils.TruncateAt.END);
            bar.addView(titleLabel,new LinearLayout.LayoutParams(0,-2,1));bar.addView(flatButton("Retry",ACCENT,this::retryPlayer));
            bar.addView(flatButton("Open ↗",ACCENT,()->{String url=trackLink;if(url!=null){closePlayer(false);openDiscoveryLink(url);}}));
            bar.addView(flatButton("Close",ACCENT,()->closePlayer(true)));add(pinned,bar);
            frameArea=column();add(pinned,frameArea);pinned.setVisibility(View.GONE);
            screen.addView(pinned,screen.indexOfChild(scroll),new LinearLayout.LayoutParams(-1,-2));
            screen.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)->{if(player!=null&&!fits())closeSmall();});
            scroll.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)->{if(player!=null&&!fits())closeSmall();});
        }
        boolean current(){return !closed&&!destroyed&&musicSession==this&&root==screen&&"jukebox".equals(routeKey)&&client==api&&viewer!=null&&Contract.normalAccess(viewer)&&owner.equals(owner());}
        boolean visible(){return current()&&foreground&&screen.isAttachedToWindow()&&screen.isShown();}
        boolean fits(){return visible()&&screen.getWidth()>=dp(245)&&scroll!=null&&scroll.getHeight()>=dp(120)&&frameArea.getHeight()>=dp(100);}
        void startPresence(){if(!visible()||sessionVisible)return;sessionVisible=true;heartbeat();}
        void sendPresence(String action){
            long seq=++sequence;
            musicExecutor.execute(()->{try{JSONObject member=client.me();if(!Contract.normalAccess(member)||!owner.equals(member.optString("id")))return;int n=client.jukeboxPresence(tabId,seq,action);if("heartbeat".equals(action))runOnUiThread(()->{if(visible()&&sessionVisible&&seq==sequence)presence.setText(n+" active in the Jukebox (approximate)");});}
                catch(Exception e){if("heartbeat".equals(action))runOnUiThread(()->{if(current()&&seq==sequence)presence.setText("Room activity unavailable.");});}});
        }
        void heartbeat(){musicHandler.removeCallbacks(tick);if(!visible()||!sessionVisible)return;sendPresence("heartbeat");verifySelectedTrack();musicHandler.postDelayed(tick,30_000L);}
        void suspend(){musicHandler.removeCallbacks(tick);if(sessionVisible){sessionVisible=false;sendPresence("leave");}closePlayer(false);}
        void dispose(){suspend();closed=true;generation++;trackId=null;trackLink=null;discussion.removeAllViews();}
        void closeSmall(){closePlayer(false);status.setText("The screen is too small to keep the player visible. Close the keyboard or rotate, then load it again.");}
        void releasePlayer(){if(player!=null){try{player.release();}catch(RuntimeException ignored){}player=null;}frameArea.removeAllViews();}
        void closePlayer(boolean restore){boolean was=pinned.getVisibility()==View.VISIBLE;generation++;releasePlayer();pinned.setVisibility(View.GONE);
            if(restore&&was&&scroll!=null&&root==screen)scroll.post(()->{if(current())scroll.scrollTo(0,previousScroll);});}
        boolean validPost(JSONObject p,String id){return Contract.visiblePost(p)&&id.equals(p.optString("id"))&&p.isNull("replyToId")&&"music".equals(p.optString("cabinId"));}
        boolean includesTrack(JSONObject data,String id,String expectedLink){JSONArray tracks=data.optJSONArray("tracks");if(tracks==null)return false;
            for(int i=0;i<tracks.length();i++){JSONObject t=tracks.optJSONObject(i);if(trackVisible(t)&&validPost(t.optJSONObject("post"),id)&&expectedLink.equals(t.optString("link")))return true;}return false;}
        void unavailable(){closePlayer(false);if(trackId!=null)preservedPhotoDrafts.remove("reply:"+trackId);trackId=null;trackLink=null;trackTitle=null;discussion.removeAllViews();status.setText("This track discussion is no longer available.");}
        void select(JSONObject t,boolean load){
            if(!visible()||busy||!trackVisible(t))return;JSONObject p=t.optJSONObject("post");String id=p.optString("id"),link=t.optString("link");
            if(!validPost(p,id)||load&&AppleMusicLink.frame(link)==null)return;
            if(!id.equals(trackId)){closePlayer(false);discussion.removeAllViews();trackId=id;trackLink=link;trackTitle=ComposeShareLinks.inspect(t.optString("title")).text;}
            if(load){if(screen.getWidth()<dp(245)||scroll.getHeight()<dp(330)){closeSmall();return;}previousScroll=scroll.getScrollY();}
            refreshDiscussion(load);
        }
        void retryPlayer(){if(!visible()||pinned.getVisibility()!=View.VISIBLE||trackId==null||AppleMusicLink.frame(trackLink)==null)return;releasePlayer();refreshDiscussion(true);}
        void showPlayer(){
            if(!visible()||trackId==null||AppleMusicLink.frame(trackLink)==null){closePlayer(false);return;}
            if(screen.getWidth()<dp(245)){closeSmall();return;}
            closeNativeClip();for(VideoCard card:new java.util.ArrayList<>(videoCards))card.stop(false);
            releasePlayer();pinned.setVisibility(View.VISIBLE);titleLabel.setText("Apple Music · "+trackTitle);int ticket=++generation;
            try{
                player=applePlayerFactory.create(trackLink,()->{if(current()&&ticket==generation){releasePlayer();add(frameArea,label("Apple’s player could not load. Use Open Apple Music instead.",14,MUTED));}});
                frameArea.addView(player.view(),new LinearLayout.LayoutParams(-1,dp(160)));
                screen.postDelayed(()->{if(current()&&player!=null&&!fits())closeSmall();},400L);
            }catch(RuntimeException e){releasePlayer();add(frameArea,label("Apple’s player could not load. Use Open Apple Music instead.",14,MUTED));}
        }
        void verifySelectedTrack(){
            if(!visible()||trackId==null||checkPending)return;String id=trackId,link=trackLink;int ticket=generation;checkPending=true;
            musicExecutor.execute(()->{boolean valid=false;java.util.HashSet<String> authorized=new java.util.HashSet<>();
                try{JSONObject member=client.me();if(Contract.normalAccess(member)&&owner.equals(member.optString("id"))&&includesTrack(client.jukebox(),id,link)){
                    JSONObject thread=client.thread(id);valid=validPost(thread.optJSONObject("post"),id);authorized.add(id);JSONArray replies=thread.optJSONArray("replies");
                    if(replies!=null)for(int i=0;i<replies.length();i++){JSONObject reply=replies.optJSONObject(i);if(Contract.visiblePost(reply)&&id.equals(reply.optString("replyToId"))&&"music".equals(reply.optString("cabinId")))authorized.add(reply.optString("id"));}
                }}catch(Exception ignored){}
                boolean ok=valid;runOnUiThread(()->{checkPending=false;if(!current()||ticket!=generation||!id.equals(trackId))return;if(!ok){unavailable();return;}
                    for(int i=discussion.getChildCount()-1;i>=0;i--){View child=discussion.getChildAt(i);Object tag=child.getTag();if(tag instanceof String&&((String)tag).startsWith("post:")&&!authorized.contains(((String)tag).substring(5)))discussion.removeViewAt(i);}
                });});
        }
        void refreshDiscussion(boolean load){
            if(!visible()||busy||trackId==null)return;String id=trackId,link=trackLink;int ticket=generation;
            authenticated(()->{try{JSONObject thread=api.thread(id);return GiverApi.json("thread",thread,"stillListed",includesTrack(api.jukebox(),id,link));}catch(Exception denied){return GiverApi.json("stillListed",false);}},r->{
                if(!current()||ticket!=generation||!id.equals(trackId))return;
                JSONObject data=r.optJSONObject("thread"),p=data==null?null:data.optJSONObject("post");
                if(!r.optBoolean("stillListed")||!validPost(p,id)){unavailable();return;}
                for(PhotoDraft d:new java.util.ArrayList<>(photoDrafts))if(d.current()&&d.key.equals("reply:"+id)&&(d.draft.length()>0||d.hasMedia()))
                    preservedPhotoDrafts.put(d.key,new PhotoDraftSnapshot(owner,routeKey,d.draft.getText().toString(),d.snapshot(),d.video,d.gif));
                discussion.removeAllViews();add(discussion,heading("Discuss this song"));add(discussion,label(trackTitle+" · Replies stay with this track in the Music Cabin.",13,MUTED));
                post(discussion,p,()->refreshDiscussion(false));composer(discussion,"Reply about this song",id,null,()->refreshDiscussion(false));
                add(discussion,heading("Replies"));JSONArray replies=data.optJSONArray("replies");int count=0;
                if(replies!=null)for(int i=0;i<replies.length();i++){JSONObject reply=replies.optJSONObject(i);if(Contract.visiblePost(reply)&&id.equals(reply.optString("replyToId"))&&"music".equals(reply.optString("cabinId"))){post(discussion,reply,()->refreshDiscussion(false));count++;}}
                if(count==0)add(discussion,label("No replies yet. Start the conversation.",14,MUTED));
                if(load&&visible()){showPlayer();scroll.post(()->{if(current())scroll.scrollTo(0,0);});}
            });
        }
    }
    private void leaveMusicRoom(){if(musicSession!=null){musicSession.dispose();musicSession=null;}}
    private void jukeboxTrack(JSONObject t){
        JSONObject p=t.optJSONObject("post");String provider=t.optString("provider");
        DiscoveryLinks.Music music=DiscoveryLinks.canonicalMusic(t.optString("link"),provider);if(music==null)return;
        LinearLayout box=card(musicSession.queue);add(box,heading(ComposeShareLinks.inspect(t.optString("title")).text));
        add(box,label(ComposeShareLinks.inspect(t.optString("artist")).text+" · Added by @"+p.optJSONObject("author").optString("handle")+" · "+dateTime(t.optString("startsAt")),14,MUTED));
        add(box,button("Listen on "+provider+" ↗",()->openDiscoveryLink(music.url),true));
        if(AppleMusicLink.frame(music.url)!=null&&"Apple Music".equals(provider)){add(box,label("Load Apple’s official player only if you choose. Apple may receive your IP, device details, selected track and playback activity. Giv’er sends no account credentials. Previews and full tracks depend on Apple access.",13,MUTED));add(box,button("Load Apple Music player",()->{if(musicSession!=null)musicSession.select(t,true);},false));}
        add(box,button("Discuss song here",()->{if(musicSession!=null)musicSession.select(t,false);},false));post(box,p,this::jukebox);
    }
    private void jukebox(){
        String[] draft={"","","",""};
        if("jukebox".equals(routeKey)&&jukeboxFields!=null&&owner().equals(jukeboxOwner))for(int i=0;i<4;i++)draft[i]=jukeboxFields[i].getText().toString();
        if(musicSession==null||!musicSession.current()){screen("The Jukebox",true,false,"jukebox");musicSession=new MusicSession();}
        MusicSession room=musicSession;refresh=this::jukebox;
        if(!room.current())return;
        authenticated(api::jukebox,r->{
            if(!room.current())return;LinearLayout queue=room.queue;queue.removeAllViews();
            add(queue,button("Music Cabin",()->cabin("music"),false));
            add(queue,label("Share a song, discover an artist, take turns and talk music. Each link is featured for five minutes. Choose an individual Apple Music player or open songs on their own music service. Nothing plays automatically or in sync; Giv’er doesn’t stream or store audio.",16,TEXT));
            add(queue,label("One pending turn per member · No consecutive turns · 3 hour song cooldown",13,MUTED));
            if(room.trackId!=null&&!room.includesTrack(r,room.trackId,room.trackLink))room.unavailable();
            JSONObject c=r.optJSONObject("cabin");java.time.Instant now=instant(r.optString("serverTime"));
            if(c==null||!"music".equals(c.optString("id"))||!(c.opt("joined") instanceof Boolean)||now==null){room.suspend();add(queue,label("The Jukebox is temporarily unavailable.",15,MUTED));return;}
            room.startPresence();scheduleSectionRefresh(30_000L,this::jukebox);
            JSONArray tracks=r.optJSONArray("tracks");java.util.ArrayList<JSONObject> future=new java.util.ArrayList<>(),past=new java.util.ArrayList<>();
            JSONObject current=null;
            if(tracks!=null)for(int i=0;i<tracks.length();i++){
                JSONObject t=tracks.optJSONObject(i);if(!trackVisible(t))continue;
                java.time.Instant start=instant(t.optString("startsAt")),end=instant(t.optString("endsAt"));
                if(!end.isAfter(now))past.add(t);else if(!start.isAfter(now)&&current==null)current=t;else if(start.isAfter(now))future.add(t);
            }
            future.sort((a,b)->instant(a.optString("startsAt")).compareTo(instant(b.optString("startsAt"))));
            add(queue,heading("Featured now"));if(current==null)add(queue,label("The Jukebox is quiet right now.",15,MUTED));else jukeboxTrack(current);
            add(queue,heading("Up next"));if(future.isEmpty())add(queue,label("No songs waiting.",15,MUTED));else for(JSONObject t:future)jukeboxTrack(t);
            if(c.optBoolean("joined")){
                LinearLayout form=card(queue);add(form,heading("Add a song"));
                String[] names={"Song title","Artist or band","Official music link","Why this song?"};int[] lengths={100,100,500,500};
                EditText[] fields=new EditText[4];
                for(int i=0;i<4;i++){fields[i]=field(names[i],i==3?3:1,false);fields[i].setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(lengths[i])});fields[i].setText(draft[i]);add(form,fields[i]);space(form,4);}
                jukeboxFields=fields;jukeboxOwner=owner();
                add(form,label("YouTube, Spotify, SoundCloud, Bandcamp or Apple Music track links only. Use an authorized artist or label upload.",13,MUTED));
                add(form,button("Add to queue",()->{
                    String title=fields[0].getText().toString(),artist=fields[1].getText().toString(),link=fields[2].getText().toString(),comment=fields[3].getText().toString();
                    if(title.trim().isEmpty()||artist.trim().isEmpty()||DiscoveryLinks.music(link)==null){status.setText("Enter a song, artist and a supported HTTPS track link.");return;}
                    for(String part:new String[]{title,artist,link,comment})if(ComposeShareLinks.inspect(part).blocked){status.setText(ComposeShareLinks.WARNING);return;}
                    mutate(()->api.queueSong(title,artist,link,comment),()->{for(EditText f:fields)f.setText("");jukebox();});
                },true));
            }else add(queue,button("Join Music Cabin to add a song",()->mutate(()->api.membership("music",true),this::jukebox),true));
            add(queue,heading("Recently featured"));if(past.isEmpty())add(queue,label("No recently featured songs.",15,MUTED));else for(JSONObject t:past)jukeboxTrack(t);
            add(queue,button("Refresh Jukebox",()->refreshPreservingPostScroll(this::jukebox),false));
        });
    }
    private void saved(){screen("Saved",true,false,"saved");refresh=this::saved;authenticated(()->api.get("/api/bookmarks"),r->renderPosts(content,r.optJSONArray("posts"),this::saved));}
    private void profile(String handle,JSONObject expected){
        if(!Contract.validHandle(handle))return;screen("Profile",true,false,"profile:"+handle);refresh=()->profile(handle,expected);
        authenticated(()->api.profile(handle),r->{JSONObject p=r.optJSONObject("profile");
            if(p==null||!Contract.validId(p.optString("id"))||!handle.equals(p.optString("handle"))||p.optBoolean("blocked")||(expected!=null&&!Contract.openedActorMatches(p,expected))){add(content,label("This profile is unavailable.",16,MUTED));return;}
            boolean own=viewer!=null&&Contract.validId(viewer.optString("id"))&&viewer.optString("id").equals(p.optString("id"))&&
                handle.equals(viewer.optString("handle"))&&handle.equals(p.optString("handle"));
            LinearLayout identity=horizontal();
            if(p.optBoolean("canView",false)){
                FrameLayout portrait=profilePortrait(p,76);LinearLayout.LayoutParams dimensions=new LinearLayout.LayoutParams(dp(76),dp(76));dimensions.setMarginEnd(dp(12));
                identity.addView(portrait,dimensions);loadPortrait(portrait,p,handle);
            }
            LinearLayout details=column();add(details,heading(p.optString("displayName")));
            add(details,label("@"+p.optString("handle")+(p.optBoolean("founderBadge")?" • 🥇 1st 100":""),15,MUTED));
            identity.addView(details,new LinearLayout.LayoutParams(0,-2,1));add(content,identity);
            if(own&&p.optBoolean("canView",false))add(content,button("Edit Profile",()->editProfile(handle),true));
            if(p.optBoolean("canView",false)){
                add(content,label(profileText(p,"bio"),16,TEXT));if(!profileText(p,"province").isEmpty())add(content,label(profileText(p,"province"),14,MUTED));LinearLayout lists=row(content);
                if(p.opt("following") instanceof Number&&p.opt("followers") instanceof Number){
                    action(lists,"Crew "+p.optInt("following"),()->followList(handle,"following",1));action(lists,"Crowd "+p.optInt("followers"),()->followList(handle,"followers",1));
                }else add(content,label("Crew and Crowd lists are hidden.",13,MUTED));
                if(!own)action(lists,"Message",()->conversation(handle));
            } else add(content,label("This account is private.",16,MUTED));
            if(!own){LinearLayout buttons=row(content);
                String follow=p.optString("followStatus");
                action(buttons,"accepted".equals(follow)?"Following":"pending".equals(follow)?"Requested":"Follow",()->mutate(()->{api.relate(handle,("accepted".equals(follow)||"pending".equals(follow))?"unfollow":"follow");return new JSONObject();},refresh));
                if("accepted".equals(follow)&&p.optBoolean("canView",false)&&!p.optBoolean("muted")&&!p.optBoolean("blocked")&&p.has("radar")&&!p.isNull("radar")){
                    boolean enabled=p.optBoolean("radar");
                    android.widget.Button radarButton=button(enabled?"◎ On my radar":"◎ Radar",()->mutate(()->{api.relate(handle,enabled?"radar-off":"radar-on");return new JSONObject();},refresh),enabled);
                    radarButton.setContentDescription(enabled?"Turn off new post alerts":"Turn on new post alerts");add(content,radarButton);
                }
                if(p.opt("muted") instanceof Boolean){boolean muted=p.optBoolean("muted");action(buttons,muted?"Unmute":"Mute",()->mutate(()->{api.relate(handle,muted?"unmute":"mute");return new JSONObject();},refresh));}
                action(buttons,"Report",()->report("profile",handle));
                action(buttons,"Hard block",()->confirm("Block @"+handle+"?","Restrict interactions with this account.",()->mutate(()->{api.relate(handle,"block");return new JSONObject();},this::home)));
            }
            if(p.optBoolean("canView",false)){
                JSONArray posts=r.optJSONArray("posts");
                if(posts==null||posts.length()==0)add(content,label("No posts here yet.",16,MUTED));
                else for(int i=0;i<posts.length();i++){
                    JSONObject item=posts.optJSONObject(i);if(!Contract.visiblePost(item))continue;
                    String id=item.optString("id");JSONObject author=item.optJSONObject("author");
                    boolean pinned=id.equals(p.optString("pinnedPostId"))&&Contract.validId(id);
                    if(pinned)add(content,label("📌 Pinned post",14,MUTED));
                    if(own&&p.optBoolean("pinning")&&Contract.validId(id)&&author!=null&&viewer.optString("id").equals(author.optString("id"))&&item.isNull("replyToId")){
                        add(content,button(pinned?"Unpin from profile":"Pin to profile",
                            ()->mutate(()->api.request(pinned?"DELETE":"POST","/api/posts/"+id+"/pin",new JSONObject(),true),()->refreshPreservingPostScroll(refresh)),false));
                    }
                    post(content,item,refresh);
                }
            }
        });
    }
    private static String profileText(JSONObject data,String key){return data.isNull(key)?"":data.optString(key,"");}
    private FrameLayout profilePortrait(JSONObject member,int size){
        FrameLayout portrait=new FrameLayout(this);portrait.setBackground(bg(0xff394653,size/2));portrait.setClipToOutline(true);
        String name=profileText(member,"displayName");
        TextView initials=label(name.isEmpty()?"?":name.substring(0,name.offsetByCodePoints(0,1)).toUpperCase(java.util.Locale.ROOT),size/2,Color.WHITE);
        initials.setGravity(Gravity.CENTER);initials.setTypeface(null,Typeface.BOLD);portrait.addView(initials,new FrameLayout.LayoutParams(-1,-1));return portrait;
    }
    private boolean activeEditor(EditProfileSession edit){
        return edit!=null&&profileEditor==edit&&root==edit.screen&&viewer!=null&&edit.ownerId.equals(viewer.optString("id"))&&
            edit.handle.equals(viewer.optString("handle"))&&Contract.normalAccess(viewer)&&!destroyed;
    }
    private void editProfile(String handle){
        if(viewer==null||!Contract.normalAccess(viewer)||!handle.equals(viewer.optString("handle")))return;
        String ownerId=viewer.optString("id");screen("Edit Profile",false,true);
        authenticated(()->api.get("/api/me"),response->{
            JSONObject member=response.optJSONObject("user");
            if(member==null||!ownerId.equals(member.optString("id"))||!handle.equals(member.optString("handle"))){
                status.setText("Your profile could not be opened.");return;
            }
            LinearLayout photos=card(content);
            add(photos,heading("Profile picture"));LinearLayout holder=column();holder.setGravity(Gravity.CENTER_HORIZONTAL);add(photos,holder);
            add(photos,label("Your photo is selected on this phone. Location data and other image metadata are removed before upload.",13,MUTED));
            add(photos,button("Choose photo",()->chooseProfilePhoto(profileEditor),false));
            Button savePhoto=button("Save photo",()->saveProfilePhoto(profileEditor),true);
            Button discardPhoto=button("Discard selected photo",()->{
                if(activeEditor(profileEditor)){profileEditor.pending=null;renderEditorPortrait(profileEditor);status.setText("");}
            },false);
            Button removePhoto=button("Remove photo",()->{
                EditProfileSession edit=profileEditor;if(activeEditor(edit))confirm("Remove profile photo?","Your existing profile photo will be removed.",()->removeProfilePhoto(edit));
            },false);
            add(photos,savePhoto);add(photos,discardPhoto);add(photos,removePhoto);
            LinearLayout details=card(content);add(details,heading("Profile details"));
            EditText name=field("Display name",1,false),bio=field("Bio",3,false),location=field("Location (optional)",1,false);
            name.setText(profileText(member,"displayName"));bio.setText(profileText(member,"bio"));location.setText(profileText(member,"province"));
            add(details,label("Display name",14,TEXT));add(details,name);space(details,6);
            add(details,label("Bio • up to 160 characters",14,TEXT));add(details,bio);space(details,6);
            add(details,label("Location (optional)",14,TEXT));add(details,location);
            add(details,label("Shared on your profile. Enter a city, region or country if you want; no GPS is used.",13,MUTED));
            EditProfileSession edit=new EditProfileSession(member,holder,name,bio,location,savePhoto,discardPhoto,removePhoto);
            profileEditor=edit;renderEditorPortrait(edit);
            add(content,button("Save changes",()->saveProfileDetails(edit),true));
            add(content,button("Back to profile",()->leaveEditor(edit),false));
        });
    }
    private void renderEditorPortrait(EditProfileSession edit){
        if(!activeEditor(edit))return;
        edit.photoHolder.removeAllViews();
        FrameLayout portrait=profilePortrait(edit.current,96);edit.photoHolder.addView(portrait,new LinearLayout.LayoutParams(dp(96),dp(96)));
        if(edit.pending!=null){
            android.graphics.BitmapFactory.Options options=new android.graphics.BitmapFactory.Options();options.inSampleSize=2;
            android.graphics.Bitmap preview=android.graphics.BitmapFactory.decodeByteArray(edit.pending,0,edit.pending.length,options);
            if(preview!=null){
                ImageView image=new ImageView(this);image.setImageBitmap(preview);image.setScaleType(ImageView.ScaleType.CENTER_CROP);
                image.setContentDescription("Selected profile photo preview");portrait.addView(image,new FrameLayout.LayoutParams(-1,-1));
            }
        }else loadPortrait(portrait,edit.current,edit.handle);
        edit.savePhoto.setEnabled(edit.pending!=null);
        edit.savePhoto.setVisibility(edit.pending==null?View.GONE:View.VISIBLE);
        edit.discardPhoto.setVisibility(edit.pending==null?View.GONE:View.VISIBLE);
        edit.removePhoto.setVisibility(edit.pending==null&&Contract.validId(edit.current.optString("avatarId"))?View.VISIBLE:View.GONE);
    }
    private void chooseProfilePhoto(EditProfileSession edit){
        if(!activeEditor(edit))return;photoPickerTarget=edit;
        try{photoPicker.launch("image/*");}
        catch(ActivityNotFoundException e){photoPickerTarget=null;status.setText("No photo picker is available on this device.");}
    }
    // Called only for the current owner editor; the picker grants access to one selected image.
    private void onProfilePhotoPicked(Uri uri){
        EditProfileSession edit=photoPickerTarget;photoPickerTarget=null;
        if(uri==null||!activeEditor(edit)||busy)return;
        if(!"content".equals(uri.getScheme())){status.setText("Choose a photo using your device’s photo picker.");return;}
        byte[][] prepared={null};
        load(()->{
            try(java.io.InputStream in=getContentResolver().openInputStream(uri)){prepared[0]=AvatarPhoto.prepare(in);}
            catch(java.io.IOException|RuntimeException e){throw new GiverApi.Failure(400,"Could not prepare this photo. Choose a readable image smaller than 24 MB.");}
            return new JSONObject();
        },ignored->{if(activeEditor(edit)){edit.pending=prepared[0];renderEditorPortrait(edit);status.setText("Photo preview ready. Tap Save photo.");}});
    }
    private void saveProfilePhoto(EditProfileSession edit){
        if(!activeEditor(edit)||edit.pending==null)return;
        byte[] selected=edit.pending;
        authenticated(()->{
            try{return api.uploadAvatar(selected);}
            catch(GiverApi.Failure e){throw e;}
            catch(java.io.IOException e){throw new GiverApi.Failure(500,"Could not confirm the photo save. Check your profile before retrying.");}
        },result->{
            if(!activeEditor(edit))return;
            try{edit.current.put("avatarId",result.getString("avatarId"));}catch(JSONException e){status.setText("Photo saved. Open your profile to refresh it.");}
            edit.pending=null;renderEditorPortrait(edit);
            status.setText("pending".equals(result.optString("reviewStatus"))?"Photo saved and awaiting safety review.":"Profile picture saved.");
        });
    }
    private void removeProfilePhoto(EditProfileSession edit){
        if(!activeEditor(edit))return;
        authenticated(()->api.removeAvatar(),result->{
            if(!activeEditor(edit))return;
            try{edit.current.put("avatarId",JSONObject.NULL);}catch(JSONException ignored){}
            edit.pending=null;renderEditorPortrait(edit);status.setText("Profile picture removed.");
        });
    }
    private void saveProfileDetails(EditProfileSession edit){
        if(!activeEditor(edit))return;
        if(edit.pending!=null){status.setText("Save or discard the selected photo first.");return;}
        String name=edit.name.getText().toString(),bio=edit.bio.getText().toString(),location=edit.location.getText().toString().trim();
        mutate(()->api.updateProfile(name,bio,location),()->profile(edit.handle,null));
    }
    private void leaveEditor(EditProfileSession edit){
        if(!activeEditor(edit))return;
        if(edit.pending!=null||!profileText(edit.current,"displayName").equals(edit.name.getText().toString())||
            !profileText(edit.current,"bio").equals(edit.bio.getText().toString())||
            !profileText(edit.current,"province").equals(edit.location.getText().toString())){
            confirm("Discard unsaved changes?","Any photo already saved will stay on your profile.",()->profile(edit.handle,null));return;
        }
        profile(edit.handle,null);
    }
    private void followList(String handle,String direction,int page){
        screen(direction.equals("followers")?"Crowd":"Crew",true,false);
        authenticated(()->api.get("/api/users/"+Contract.handle(handle)+"/"+direction+"?page="+page),r->{people(content,r.optJSONArray("members"));if(r.optBoolean("hasNext"))add(content,button("Next page",()->followList(handle,direction,page+1),false));});
    }
    private void people(LinearLayout parent,JSONArray list){
        if(list==null)return;for(int i=0;i<list.length();i++){JSONObject person=list.optJSONObject(i);if(person==null)continue;
            String h=person.optString("handle");if(Contract.validHandle(h))add(parent,button(person.optString("displayName")+" @"+h,()->profile(h,null),false));}
    }
    private void searchScreen(){
        screen("Search",true,false,"search");add(content,flatButton("Trending topics",MUTED,this::trending));EditText input=field("Search people and posts",1,false);add(content,input);LinearLayout results=column();
        add(content,button("Search",()->{String q=input.getText().toString().trim();if(q.isEmpty())return;
            cancelAnchor();routeKey="search:"+q;scroll.scrollTo(0,0);loadSearchResults(results,q);
        },true));add(content,results);
    }
    private void loadSearchResults(LinearLayout results,String query){
        authenticated(()->api.get("/api/search?q="+GiverApi.query(query)),r->{
            results.removeAllViews();people(results,r.optJSONArray("people"));
            renderPosts(results,r.optJSONArray("posts"),()->loadSearchResults(results,query));
        });
    }
    private void trending(){screen("Trending in Canada",true,false);authenticated(()->api.get("/api/discovery"),r->{
        JSONArray tags=r.optJSONArray("tags");if(tags!=null)for(int i=0;i<tags.length();i++){JSONObject t=tags.optJSONObject(i);if(t==null)continue;String tag=t.optString("tag");
            add(content,button("#"+tag,()->topic(tag),false));}
        add(content,heading("Suggested accounts"));people(content,r.optJSONArray("people"));});
    }
    private void topic(String tag){
        screen("#"+tag,true,false,"topic:"+tag);
        authenticated(()->api.get("/api/discovery?topic="+GiverApi.query(tag)),x->renderPosts(content,x.optJSONArray("posts"),()->topic(tag)));
    }
    private void alerts(){
        screen("Notifications",true,false);authenticated(()->api.get("/api/notifications?followers=1&radar=1&moderation=1"),r->{
            JSONArray items=r.optJSONArray("items");if(items==null||items.length()==0){add(content,label("No notifications yet.",16,MUTED));return;}
            for(int i=0;i<items.length();i++){
                JSONObject n=items.optJSONObject(i);if(n==null||!AlertReceiptPolicy.canOpen(n,viewer))continue;LinearLayout box=card(content);JSONObject actor=AlertReceiptPolicy.systemAlert(n)?null:Contract.alertActor(n);
                boolean unread=Boolean.TRUE.equals(n.opt("unread"));String kind=n.optString("kind");
                String moderationAction=AlertReceiptPolicy.moderationAction(n),moderationPath=AlertReceiptPolicy.moderationPath(n);
                String action=moderationAction!=null?moderationAction:kind.equals("radar")?"posted · On my radar":kind.equals("follower")?"followed you":kind.equals("reply")?"replied to your post":kind.equals("mention")?"mentioned you":kind.equals("boost")?"boosted your post":"reacted to your post";
                if(kind.equals("reaction")){int index=reactionIndex(n.optString("reaction"));if(index>=6)action+=" "+REACTION_EMOJI[index];}
                LinearLayout item=horizontal();item.setGravity(Gravity.TOP);String name=moderationAction!=null?"Giv’er":actor==null?"A member":actor.optString("displayName","A member"),handle=actor==null?"":actor.optString("handle");
                FrameLayout portrait=new FrameLayout(this);portrait.setBackground(bg(0xff394653,28));portrait.setClipToOutline(true);
                TextView initials=label(name.isEmpty()?"?":name.substring(0,name.offsetByCodePoints(0,1)).toUpperCase(java.util.Locale.ROOT),19,Color.WHITE);initials.setGravity(Gravity.CENTER);initials.setTypeface(null,Typeface.BOLD);
                portrait.addView(initials,new FrameLayout.LayoutParams(-1,-1));
                LinearLayout.LayoutParams portraitParams=new LinearLayout.LayoutParams(dp(44),dp(44));portraitParams.setMarginEnd(dp(10));item.addView(portrait,portraitParams);
                LinearLayout textColumn=column();item.addView(textColumn,new LinearLayout.LayoutParams(0,-2,1));
                TextView display=label(name,16,TEXT);display.setTypeface(null,Typeface.BOLD);display.setMaxLines(2);display.setEllipsize(TextUtils.TruncateAt.END);add(textColumn,display);
                if(actor!=null&&moderationAction==null){
                    TextView handleText=label("@"+handle,13,MUTED);handleText.setSingleLine(true);handleText.setEllipsize(TextUtils.TruncateAt.END);add(textColumn,handleText);
                    View.OnClickListener go=v->openAlert(n,()->profile(handle,actor));textColumn.setOnClickListener(go);portrait.setOnClickListener(go);textColumn.setContentDescription("View profile of "+name+" @"+handle);
                    loadPortrait(portrait,actor,handle);
                }
                add(textColumn,label((unread?"● ":"")+action,15,unread?TEXT:MUTED));
                if(moderationAction==null&&actor!=null&&actor.has("followStatus")&&viewer!=null&&!actor.optString("id").equals(viewer.optString("id"))){
                    String follow=actor.optString("followStatus","");
                    if("accepted".equals(follow)||"pending".equals(follow)){TextView state=label("accepted".equals(follow)?"Following":"Requested",13,MUTED);state.setPadding(dp(6),dp(10),0,0);item.addView(state,new LinearLayout.LayoutParams(-2,-2));}
                    else if(actor.isNull("followStatus")){
                        String id=actor.optString("id");Button followButton=button("Follow",()->mutate(()->api.write("/api/users/"+Contract.handle(handle)+"/relate",GiverApi.json("action","follow","notificationActorId",id)),this::alerts),false);
                        followButton.setContentDescription("Follow @"+handle);followButton.setTextSize(13);item.addView(followButton,new LinearLayout.LayoutParams(-2,-2));
                    }
                }add(box,item);
                if(moderationPath!=null){LinearLayout actions=horizontal();actions.setGravity(Gravity.END);actions.addView(flatButton(kind.equals("approval")?"View approval":"Open review",MUTED,()->openAlert(n,()->{site(moderationPath);alerts();})),new LinearLayout.LayoutParams(-2,-2));add(box,actions);}
                String postId=n.optString("postId");if(moderationAction==null&&!kind.equals("follower")&&Contract.validId(postId)){LinearLayout actions=horizontal();actions.setGravity(Gravity.END);actions.addView(flatButton("Open post",MUTED,()->openAlert(n,()->thread(postId))),new LinearLayout.LayoutParams(-2,-2));add(box,actions);}
                if(unread){View line=new View(this);line.setBackgroundColor(RED);box.addView(line,new LinearLayout.LayoutParams(-1,dp(2)));}
            }
            String through=r.optString("through");if(!through.isEmpty())add(content,button("Mark notifications read",()->mutate(()->api.write("/api/notifications?followers=1&radar=1&moderation=1",GiverApi.json("through",through)),this::alerts),false));
        });
    }
    private void openAlert(JSONObject item,Runnable destination) {
        if(busy||destroyed||!AlertReceiptPolicy.canOpen(item,viewer))return;
        final GiverApi client=api;final long epoch=client.sessionVersion();final String member=owner();
        final LinearLayout expected=root;
        load(()->client.openAlertReceipt(item,member,epoch),result->{
            if(destroyed||root!=expected||client!=api||epoch!=client.sessionVersion()||!member.equals(owner()))return;
            JSONObject fresh=result.optJSONObject("viewer");
            if(fresh!=null&&member.equals(fresh.optString("id"))){
                viewer=fresh;
                if(!Contract.normalAccess(viewer)){restrictedScreen();return;}
            }
            if(result.optBoolean("allowed",false)&&fresh!=null&&AlertReceiptPolicy.canOpen(item,fresh)){destination.run();refreshAlertBadge();}
            else status.setText("This notification is no longer available.");
        });
    }
    private void messages(){
        screen("Messages",true,true);EditText target=field("@handle",1,false);add(content,target);
        add(content,button("Open conversation",()->{String h=target.getText().toString().trim().toLowerCase(java.util.Locale.ROOT);if(h.startsWith("@"))h=h.substring(1);if(Contract.validHandle(h))conversation(h);else status.setText("Enter a valid handle.");},true));
        authenticated(()->api.get("/api/messages"),r->{JSONArray a=r.optJSONArray("conversations");if(a!=null)for(int i=0;i<a.length();i++){JSONObject m=a.optJSONObject(i);if(m==null)continue;String h=m.optString("handle");if(Contract.validHandle(h))add(content,button(m.optString("displayName")+" @"+h,()->conversation(h),false));}});
    }
    private void conversation(String handle){
        if(!Contract.validHandle(handle))return;screen("Conversation • @"+handle,true,true);refresh=()->conversation(handle);
        authenticated(()->api.get("/api/messages/"+handle),r->{JSONArray a=r.optJSONArray("messages");if(a!=null)for(int i=0;i<a.length();i++){
            JSONObject m=a.optJSONObject(i);if(m==null)continue;LinearLayout box=card(content);boolean outgoing=m.optBoolean("outgoing");add(box,label(outgoing?"You":"@"+handle,13,MUTED));
            add(box,label(m.optString("body"),16,TEXT));if(!outgoing&&Contract.validId(m.optString("id")))add(box,button("Report message",()->report("message",m.optString("id")),false));
        }
        if(r.optBoolean("canSend",false)){EditText draft=field("Write a message",3,false);add(content,draft);
            add(content,button("Send",()->{String msg=draft.getText().toString().trim();if(!msg.isEmpty())mutate(()->api.write("/api/messages/"+handle,GiverApi.json("body",msg)),refresh);},true));}
        else add(content,label("Messaging is unavailable for this account.",14,MUTED));});
    }
    private void reportCommunityGIF(String assetId,String postId){
        final String member=owner();final GiverApi client=api;final long epoch=client.sessionVersion();
        String[] values={"child_safety","doxxing","harassment","threats","hate","sexual_content","nonconsensual_intimate_imagery","graphic_violence","impersonation","spam"};
        String[] titles={"Child Safety / Sexual Exploitation","Doxxing","Harassment","Threats","Hate speech","Explicit sexual content","Nonconsensual intimate imagery","Graphic violence","Impersonation","Spam / bots"};
        dialog().setTitle("Report GIF").setItems(titles,(d,i)->{
            AlertDialog.Builder confirmation=dialog().setTitle(titles[i]);
            if(i==0)confirmation.setMessage("Report the existing GIF only. Do not quote, download, attach, save or forward suspected abusive material. If a child is in immediate danger, contact emergency services.");
            confirmation.setNegativeButton("Cancel",null).setPositiveButton("Submit report",(x,w)->mutate(()->{JSONObject fresh=client.me();if(client!=api||client.sessionVersion()!=epoch||!member.equals(fresh.optString("id"))||!Contract.normalAccess(fresh))throw new GiverApi.Failure(403,"Sign in again before reporting this GIF.");client.reportCommunityGIF(assetId,postId,values[i]);return new JSONObject();},()->status.setText("GIF reported."))).show();
        }).setNegativeButton("Cancel",null).show();
    }
    private void report(String target,String id){
        String[] titles={"Doxxing","Harassment","Threats","Hate speech","Impersonation","Spam / bots","Explicit sexual content","Nonconsensual intimate imagery","Graphic violence"};
        String[] values={"doxxing","harassment","threats","hate","impersonation","spam","sexual_content","nonconsensual_intimate_imagery","graphic_violence"};
        dialog().setTitle("Report").setItems(titles,(dialog,which)->{
            EditText details=field("Optional details for moderators",3,false);
            dialog().setTitle(titles[which]).setView(details).setNegativeButton("Cancel",null)
                .setPositiveButton("Submit report",(d,w)->mutate(()->{api.report(target,id,values[which],details.getText().toString());return new JSONObject();},()->status.setText("Report submitted."))).show();
        }).setNegativeButton("Cancel",null).show();
    }
    private void privacy(){
        screen("Privacy and Safety",true,false);if(viewer==null)return;String handle=viewer.optString("handle");
        add(content,button("My profile",()->profile(handle,null),false));
        LinearLayout settings=column();add(content,settings);
        add(content,button("Follow requests",this::followRequests,false));
        add(content,button("Muted keywords",this::mutedKeywords,false));
        add(content,heading("External videos"));
        String owner=viewer.optString("id");
        CheckBox videos=new CheckBox(this);videos.setText("Always show Facebook and Instagram videos");videos.setTextColor(TEXT);
        videos.setChecked(videoPreference(owner,false));add(content,videos);
        add(content,label("Off by default. Players load when visible and eligible Facebook videos may autoplay. Meta may receive your IP address, device and request details, and viewing activity under its own privacy policy.",13,MUTED));
        videos.setOnCheckedChangeListener((button,enabled)->videoPreference(owner,false,enabled));
        CheckBox tikTok=new CheckBox(this);tikTok.setText("Always show TikTok videos");tikTok.setTextColor(TEXT);
        tikTok.setChecked(videoPreference(owner,true));add(content,tikTok);
        add(content,label("Off by default. TikTok players load when visible but require a tap to play. TikTok may receive your IP address, device and request details, and viewing activity under its own privacy policy. The preferences are separate and apply only to this account on this device.",13,MUTED));
        tikTok.setOnCheckedChangeListener((button,enabled)->videoPreference(owner,true,enabled));
        add(content,button("External video privacy details",()->site("/charter"),false));
        add(content,button("Account privacy settings (website)",()->site("/settings"),false));
        add(content,button("Safety reports",()->{screen("My reports",true,false);authenticated(()->api.get("/api/reports"),r->{JSONArray a=r.optJSONArray("reports");if(a!=null)for(int i=0;i<a.length();i++){JSONObject x=a.optJSONObject(i);if(x!=null)add(content,label(x.optString("category")+" • "+x.optString("status"),16,TEXT));}});},false));
        add(content,button("Giv’er support",()->site("/support"),false));
        add(content,button("Sign out",this::logout,false));add(content,button("Delete account",this::deleteAccount,false));
        authenticated(()->new JSONObject(),ignored->renderPrivacySettings(settings));
    }
    private static String privacyChoice(JSONObject u,String key){return u==null?"":u.optString(key,"");}
    private String[] privacyRadio(LinearLayout parent,String headingText,String prefix,String selected,String[][] options){
        add(parent,heading(headingText));RadioGroup group=new RadioGroup(this);group.setOrientation(RadioGroup.VERTICAL);
        String[] choice={selected};
        for(String[] option:options){
            RadioButton b=new RadioButton(this);b.setId(View.generateViewId());b.setText(prefix+": "+option[1]);b.setTextColor(TEXT);b.setTag(option[0]);
            group.addView(b,new RadioGroup.LayoutParams(-1,-2));if(option[0].equals(selected))group.check(b.getId());
        }
        group.setOnCheckedChangeListener((g,id)->{View b=g.findViewById(id);if(b!=null&&b.getTag() instanceof String)choice[0]=(String)b.getTag();});
        add(parent,group);return choice;
    }
    private void renderPrivacySettings(LinearLayout panel){
        JSONObject u=viewer;if(u==null)return;
        String visibility=privacyChoice(u,"visibility"),mention=privacyChoice(u,"mentionPolicy"),reply=privacyChoice(u,"replyPolicy"),dm=privacyChoice(u,"dmPolicy");
        if(!("public".equals(visibility)||"approved".equals(visibility))||!GiverApi.policy(mention)||!GiverApi.policy(reply)||!GiverApi.dmPolicy(dm)||
            !(u.opt("hideFollowLists") instanceof Boolean)||!(u.opt("searchIndexable") instanceof Boolean)){
            add(panel,label("Account privacy settings are unavailable. Refresh or use the website to manage them.",14,MUTED));
            add(panel,button("Refresh privacy settings",this::privacy,false));return;
        }
        final String member=owner();final LinearLayout expected=root;
        String[] visible=privacyRadio(panel,"Account visibility","Visibility",visibility,new String[][]{{"public","Public"},{"approved","Approved followers only"}});
        CheckBox hide=new CheckBox(this);hide.setText("Hide your Crew and Crowd lists");hide.setTextColor(TEXT);hide.setChecked(u.optBoolean("hideFollowLists"));add(panel,hide);
        CheckBox search=new CheckBox(this);search.setText("Opt out of public search indexing");search.setTextColor(TEXT);search.setChecked(!u.optBoolean("searchIndexable"));add(panel,search);
        add(panel,label("Public search indexing is an account preference; other people may already have shared or indexed public content.",13,MUTED));
        String[][] policy={{"everyone","Everyone"},{"following","People I follow"},{"mentioned","Mentioned only"}};
        String[] mentions=privacyRadio(panel,"Who can mention you","Mentions",mention,policy);
        String[] replies=privacyRadio(panel,"Default reply control","Replies",reply,policy);
        String[] messages=privacyRadio(panel,"Who can send you direct messages","Messages",dm,new String[][]{{"everyone","Everyone"},{"following","People I follow"},{"off","Off"}});
        add(panel,button("Save privacy settings",()->{
            if(root!=expected||!member.equals(owner()))return;
            String v=visible[0],m=mentions[0],r=replies[0],d=messages[0];
            boolean h=hide.isChecked(),s=!search.isChecked();
            mutate(()->api.updatePrivacy(v,h,s,m,r,d),this::privacy);
        },true));space(panel,8);divider(panel);
    }
    private void followRequests(){
        screen("Follow requests",true,true,"follow-requests");refresh=this::followRequests;
        add(content,button("← Privacy",this::privacy,false));
        add(content,label("Only approve people you want to allow to follow your account.",15,MUTED));
        add(content,button("Refresh requests",this::followRequests,false));
        authenticated(api::followRequests,r->{
            JSONArray list=r.optJSONArray("requests");int count=0;
            if(list!=null)for(int i=0;i<list.length();i++){
                JSONObject p=list.optJSONObject(i);if(p==null||!Contract.validHandle(p.optString("handle"))||p.optString("handle").equals(viewer.optString("handle")))continue;
                String handle=p.optString("handle");count++;LinearLayout box=card(content);
                add(box,label(p.optString("displayName","Member")+" @"+handle,16,TEXT));
                LinearLayout actions=row(box);
                action(actions,"Approve @"+handle,()->mutate(()->api.decideFollowRequest(handle,true),this::followRequests));
                action(actions,"Deny @"+handle,()->mutate(()->api.decideFollowRequest(handle,false),this::followRequests));
            }
            if(count==0)add(content,label("No pending follow requests.",15,MUTED));
        });
    }
    private void mutedKeywords(){
        screen("Muted keywords",true,true,"muted-keywords");refresh=this::mutedKeywords;
        add(content,button("← Privacy",this::privacy,false));
        add(content,label("Mute words or phrases to hide matching content from your feeds. Up to 50 phrases; private to your account.",15,MUTED));
        EditText phrase=field("Word or phrase",1,false);phrase.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(40)});add(content,phrase);
        add(content,button("Mute phrase",()->{
            String value=phrase.getText().toString().trim();if(value.length()<2){status.setText("Enter a word or phrase to mute.");return;}
            mutate(()->api.muteKeyword(value),this::mutedKeywords);
        },true));
        add(content,button("Refresh phrases",this::mutedKeywords,false));
        authenticated(api::keywords,r->{
            JSONArray list=r.optJSONArray("keywords");int count=0;
            if(list!=null)for(int i=0;i<list.length();i++){
                JSONObject p=list.optJSONObject(i);if(p==null||!Contract.validId(p.optString("id"))||p.optString("phrase").isEmpty())continue;
                String id=p.optString("id"),value=p.optString("phrase");count++;LinearLayout box=card(content);
                add(box,label(value,16,TEXT));add(box,button("Remove "+value,()->mutate(()->api.unmuteKeyword(id),this::mutedKeywords),false));
            }
            if(count==0)add(content,label("No muted phrases.",15,MUTED));
        });
    }
    private void logout(){load(()->{
        boolean revoked=true;try{api.logout();}catch(GiverApi.Failure failure){revoked=failure.status==401;}catch(Exception ignored){revoked=false;}
        return GiverApi.json("revoked",revoked);
    },r->{viewer=null;loginScreen();if(!r.optBoolean("revoked"))status.setText("Signed out on this device. Server revocation could not be confirmed; use Sessions on another signed-in device.");});}
    private void clearAccountDeletionFields(){
        if(accountDeletionPassword!=null)accountDeletionPassword.setText("");
        if(accountDeletionConfirmation!=null)accountDeletionConfirmation.setChecked(false);
    }
    private void leaveAccountDeletion(){
        clearAccountDeletionFields();if(viewer==null)loginScreen();else if(Contract.normalAccess(viewer))privacy();else restrictedScreen();
    }
    private void deleteAccount(){
        if(viewer==null||busy)return;String owner=viewer.optString("id");
        // Separate secure screen: no automatic submit, no saved/recreated password.
        screen("Delete account",false,true);
        add(content,label("Permanently delete your account? This removes your account, posts, messages and sessions. Other members’ reports and protected backups may remain under the privacy policy. You cannot undo this.",16,TEXT));
        EditText typed=field("Current account password",1,true);typed.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(128)});add(content,typed);accountDeletionPassword=typed;
        CheckBox confirmed=new CheckBox(this);confirmed.setText("I understand this permanently deletes my account.");confirmed.setTextColor(TEXT);confirmed.setSaveEnabled(false);add(content,confirmed);accountDeletionConfirmation=confirmed;
        Button submit=button("Permanently delete my account",()->{
            if(viewer==null||!owner.equals(viewer.optString("id"))||typed.length()==0||!confirmed.isChecked())return;
            final String password=typed.getText().toString();clearAccountDeletionFields();
            load(()->{api.deleteAccount(owner,password,true);return new JSONObject();},r->{getSharedPreferences("giver-external-video",MODE_PRIVATE).edit().remove(videoPreferenceKey(owner,false)).remove(videoPreferenceKey(owner,true)).apply();viewer=null;loginScreen();status.setText("Account deleted.");});
        },true);submit.setEnabled(false);add(content,submit);
        Runnable update=()->submit.setEnabled(typed.length()>0&&confirmed.isChecked());
        typed.addTextChangedListener(new android.text.TextWatcher(){
            public void beforeTextChanged(CharSequence text,int start,int count,int after){}
            public void onTextChanged(CharSequence text,int start,int before,int count){update.run();}
            public void afterTextChanged(android.text.Editable e){}
        });confirmed.setOnCheckedChangeListener((v,checked)->update.run());
        add(content,button("Cancel",this::leaveAccountDeletion,false));
        add(content,button("Forgot password",()->site("/reset-password"),false));
        add(content,button("Account deletion support",()->site("/support"),false));
    }
    private void confirm(String title,String msg,Runnable action){
        dialog().setTitle(title).setMessage(msg).setNegativeButton("Cancel",null).setPositiveButton("Confirm",(d,w)->{if(!busy)action.run();}).show();
    }
}
