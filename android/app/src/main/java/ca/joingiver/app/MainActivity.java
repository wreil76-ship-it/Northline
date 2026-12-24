package ca.joingiver.app;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.ActivityNotFoundException;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.*;
import org.json.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends ComponentActivity {
    private static final int BG=0xff11151c, CARD=0xff181f29, TEXT=0xfff3f5f8, MUTED=0xffaab6c4, RED=0xffff6674;
    private final ExecutorService executor=Executors.newSingleThreadExecutor();
    private GiverApi api=new GiverApi();
    private JSONObject viewer;
    private LinearLayout root, content;
    private TextView status;
    private ScrollView scroll;
    private boolean busy, destroyed, canada;
    private String tab="latest", currentTitle="";
    private Runnable refresh=()->{};
    private interface Task { JSONObject run() throws Exception; }
    private interface Render { void show(JSONObject data); }

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        getOnBackPressedDispatcher().addCallback(this,new OnBackPressedCallback(true){
            @Override public void handleOnBackPressed(){
                if(busy)return;
                if(viewer==null){ if(currentTitle.equals("Forgot password"))loginScreen();else finish();return; }
                if(!Contract.normalAccess(viewer)){restrictedScreen();return;}
                if(currentTitle.isEmpty())moveTaskToBack(true);else home();
            }
        });
        loginScreen();
    }
    @Override protected void onDestroy() {
        destroyed=true; executor.shutdownNow(); super.onDestroy();
    }
    private int dp(float n) { return Math.round(n*getResources().getDisplayMetrics().density); }
    private LinearLayout column() { LinearLayout l=new LinearLayout(this); l.setOrientation(LinearLayout.VERTICAL); return l; }
    private GradientDrawable bg(int color,int radius){ GradientDrawable d=new GradientDrawable(); d.setColor(color);d.setCornerRadius(dp(radius));return d; }
    private TextView label(String text,int size,int color) {
        TextView v=new TextView(this);v.setText(text);v.setTextSize(size);v.setTextColor(color);v.setPadding(0,dp(3),0,dp(3));return v;
    }
    private TextView heading(String text) { TextView t=label(text,20,TEXT); t.setTypeface(null,Typeface.BOLD);return t; }
    private void add(LinearLayout l, View v) { l.addView(v,new LinearLayout.LayoutParams(-1,-2)); }
    private void space(LinearLayout l,int height){View v=new View(this);l.addView(v,new LinearLayout.LayoutParams(1,dp(height)));}
    private Button button(String title,Runnable click,boolean emphasized) {
        Button b=new Button(this);b.setText(title);b.setAllCaps(false);b.setTextSize(14);b.setMinHeight(dp(48));b.setMinimumHeight(dp(48));
        b.setTextColor(emphasized?BG:TEXT);b.setBackgroundTintList(android.content.res.ColorStateList.valueOf(emphasized?RED:0xff303a48));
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
    private EditText field(String hint,int lines,boolean password){
        EditText e=new EditText(this);e.setHint(hint);e.setTextColor(TEXT);e.setHintTextColor(MUTED);e.setTextSize(16);
        e.setInputType(InputType.TYPE_CLASS_TEXT | (password?InputType.TYPE_TEXT_VARIATION_PASSWORD:lines>1?InputType.TYPE_TEXT_FLAG_MULTI_LINE|InputType.TYPE_TEXT_FLAG_CAP_SENTENCES:0));
        e.setMinLines(lines);e.setMaxLines(lines>1?8:1);e.setSaveEnabled(false);
        if(password) e.setAutofillHints(View.AUTOFILL_HINT_PASSWORD);
        return e;
    }
    private void screen(String title,boolean nav,boolean secure) {
        currentTitle=title;
        if(secure)getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        root=column();root.setBackgroundColor(BG);
        root.setOnApplyWindowInsetsListener((view,insets)->{
            if(android.os.Build.VERSION.SDK_INT>=30){
                android.graphics.Insets bars=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                android.graphics.Insets ime=insets.getInsets(WindowInsets.Type.ime());
                view.setPadding(bars.left,bars.top,bars.right,Math.max(bars.bottom,ime.bottom));
            }else view.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets;
        });
        LinearLayout header=column();header.setPadding(dp(16),dp(6),dp(16),dp(6));
        if(!title.isEmpty())add(header,heading(title));
        status=label("",13,MUTED);status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);add(header,status);add(root,header);
        scroll=new ScrollView(this);scroll.setFillViewport(true);scroll.setVerticalScrollBarEnabled(false);
        content=column();content.setPadding(dp(16),0,dp(16),dp(12));scroll.addView(content,new ScrollView.LayoutParams(-1,-2));
        root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
        if(nav){
            LinearLayout bottom=row(root);
            action(bottom,"Home",this::home);action(bottom,"Search",this::searchScreen);
            action(bottom,"Alerts",this::alerts);action(bottom,"Messages",this::messages);
            action(bottom,"Saved",this::saved);action(bottom,"Privacy",this::privacy);
        }
        setContentView(root);root.requestApplyInsets();
    }
    private void load(Task work,Render render) {
        if(busy||destroyed)return;
        busy=true; status.setText("Loading…");
        executor.execute(()->{
            try {
                JSONObject result=work.run();
                runOnUiThread(()->{if(destroyed)return;busy=false;status.setText("");render.show(result);});
            }catch(Exception e){
                runOnUiThread(()->{
                    if(destroyed)return;busy=false;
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
            viewer=envelope.optJSONObject("viewer");JSONObject result=envelope.optJSONObject("result");if(result!=null)render.show(result);
        });
    }
    private void mutate(Task work,Runnable success) { authenticated(work,ignored->success.run()); }
    private void site(String path){
        if(!path.startsWith("/")||path.startsWith("//"))return;
        try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(GiverApi.ORIGIN+path)));}
        catch(ActivityNotFoundException e){status.setText("Open joingiver.ca in your browser.");}
    }
    private void loginScreen(){
        screen("🇨🇦 Giv’er",false,true);add(content,label("Canada’s social network",16,MUTED));space(content,16);
        EditText login=field("Handle or email",1,false);login.setAutofillHints(View.AUTOFILL_HINT_USERNAME);
        EditText password=field("Password",1,true);add(content,login);add(content,password);space(content,10);
        add(content,button("Sign in",()->{
            String entered=login.getText().toString(),secret=password.getText().toString();
            if(entered.trim().isEmpty()||secret.isEmpty()){status.setText("Enter your handle or email and password.");return;}
            password.setText("");
            load(()->api.login(entered,secret),member->{viewer=member;if(Contract.normalAccess(member))home();else restrictedScreen();});
        },true));
        add(content,button("Create account on website",()->site("/"),false));
        add(content,button("Forgot password",this::forgot,false));
        add(content,button("Privacy and support",()->site("/support"),false));
        add(content,label("Use your existing Giv’er account. This early build stores the session only in memory.",13,MUTED));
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
        screen("",true,false); refresh=this::home;
        LinearLayout filters=row(content);action(filters,tab.equals("latest")?"Latest ✓":"Latest",()->{tab="latest";home();});
        action(filters,tab.equals("following")?"Following ✓":"Following",()->{tab="following";home();});
        action(filters,canada?"Canada only ✓":"Canada only",()->{canada=!canada;home();});action(filters,"Trending",this::trending);
        action(filters,"Refresh",this::home);space(content,8);
        composer(content,"What’s the word, eh?",null,null,this::home);
        LinearLayout feed=column();add(content,feed);
        authenticated(()->api.feed(tab,canada),r->renderPosts(feed,r.optJSONArray("posts"),this::home));
    }
    private LinearLayout card(LinearLayout parent){LinearLayout box=column();box.setPadding(dp(12),dp(12),dp(12),dp(12));box.setBackground(bg(CARD,12));
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-1,-2);p.setMargins(0,dp(6),0,dp(6));parent.addView(box,p);return box;}
    private void composer(LinearLayout parent,String hint,String reply,String quote,Runnable after){
        LinearLayout box=card(parent);EditText draft=field(hint,3,false);add(box,draft);
        add(box,button("Full Send",()->{
            String body=draft.getText().toString().trim();
            if(body.isEmpty()){status.setText("Write something first.");return;}
            mutate(()->api.publish(body,reply,quote),()->{draft.setText("");after.run();});
        },true));
    }
    private void renderPosts(LinearLayout parent,JSONArray posts,Runnable after){
        if(posts==null||posts.length()==0){add(parent,label("No posts here yet.",16,MUTED));return;}
        for(int i=0;i<posts.length();i++){JSONObject p=posts.optJSONObject(i);if(Contract.visiblePost(p))post(parent,p,after);}
    }
    private void post(LinearLayout parent,JSONObject p,Runnable after){
        JSONObject author=p.optJSONObject("author");String id=p.optString("id"), handle=author.optString("handle");
        LinearLayout box=card(parent);String badge=author.optBoolean("founderBadge")?"  🥇 1st 100":"";
        if(Contract.validHandle(handle))add(box,button(author.optString("displayName")+" @"+handle+badge,()->profile(handle,null),false));
        else add(box,label("A member",15,MUTED));
        if(!p.isNull("editedAt"))add(box,label("Edited",13,MUTED));
        TextView body=label(p.optString("body"),17,TEXT);body.setTextIsSelectable(true);add(box,body);
        if(!p.isNull("mediaId")||!p.isNull("giphyId")) { String review=p.optString("mediaReviewStatus","approved"); if(review.equals("approved")||review.equals("null")) add(box,label("Attachment playback is not yet supported in this Android beta.",13,MUTED)); else add(box,label("Attachment unavailable or awaiting safety review.",13,MUTED)); }
        JSONObject q=p.optJSONObject("quote");
        if(q!=null){LinearLayout quoted=card(box);if(Contract.visibleQuote(q)){
            add(quoted,label("Quoted post • "+q.optString("authorName"),14,MUTED));add(quoted,label(q.optString("body"),15,TEXT));
            if(!q.isNull("editedAt"))add(quoted,label("Edited",13,MUTED));
            add(quoted,button("Open original",()->thread(q.optString("id")),false));
        }else add(quoted,label("Original post unavailable.",14,MUTED));}
        JSONObject note=p.optJSONObject("contextNote");if(note!=null)add(box,label("Context note: "+note.optString("body"),14,MUTED));
        LinearLayout actions=row(box);
        action(actions,(p.isNull("reaction")?"👍":"Reacted")+" "+p.optInt("likeCount"),()->mutate(()->api.react(id,"reaction",p.isNull("reaction")?"like":null),after));
        action(actions,"Reply "+p.optInt("replyCount"),()->inlineComposer(box,"Write a reply",id,null,after));
        action(actions,"Quote",()->inlineComposer(box,"Quote post",null,id,after));
        action(actions,"Open",()->thread(id));
        LinearLayout extra=row(box);action(extra,p.optBoolean("boosted")?"Undo boost":"Boost",()->mutate(()->api.react(id,"boost",null),after));
        action(extra,p.optBoolean("bookmarked")?"Remove saved":"Save",()->mutate(()->api.react(id,"bookmark",null),after));
        long remaining=Contract.editRemaining(p,viewer);
        if(remaining>0){
            Button edit=button("Edit post",()->inlineEdit(box,p,after),false);
            extra.addView(edit,new LinearLayout.LayoutParams(-2,-2));
            edit.postDelayed(()->edit.setVisibility(View.GONE),remaining);
        }
        if(viewer!=null && author.optString("id").equals(viewer.optString("id")))action(extra,"Delete",()->confirm("Delete post?","This removes the post from Giv’er.",()->mutate(()->{api.deletePost(id);return new JSONObject();},after)));
        else action(extra,"Report",()->report("post",id));
        if(Contract.validHandle(handle) && viewer!=null && !handle.equals(viewer.optString("handle")))action(extra,"Block",()->confirm("Block @"+handle+"?","This will restrict interactions with this account.",()->mutate(()->{api.relate(handle,"block");return new JSONObject();},this::home)));
    }
    private void inlineEdit(LinearLayout card,JSONObject post,Runnable after){
        final String tag="inline-post-edit";
        View open=card.findViewWithTag(tag);if(open!=null){card.removeView(open);return;}
        final long remaining=Contract.editRemaining(post,viewer);
        if(remaining<=0){status.setText("The five-minute editing window has closed.");return;}
        LinearLayout form=column();form.setTag(tag);add(card,form);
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
            boolean confirm=pii.isChecked();
            mutate(()->{
                try{return api.editPost(post.optString("id"),text,post.isNull("editedAt")?null:post.optString("editedAt"),confirm);}
                catch(GiverApi.Failure failure){
                    if(failure.getMessage().contains("Confirm before publishing"))runOnUiThread(()->pii.setVisibility(View.VISIBLE));
                    throw failure;
                }
            },after);
        },true);add(form,save);
        add(form,button("Cancel edit",()->card.removeView(form),false));
        form.postDelayed(()->{save.setEnabled(false);draft.setEnabled(false);add(form,label("The five-minute editing window has closed.",13,MUTED));},remaining);
        draft.requestFocus();
    }
    private void inlineComposer(LinearLayout card,String hint,String reply,String quote,Runnable after){
        final String tag="inline-compose";View existing=card.findViewWithTag(tag);if(existing!=null){card.removeView(existing);return;}
        LinearLayout wrap=column();wrap.setTag(tag);add(card,wrap);composer(wrap,hint,reply,quote,after);
    }
    private void thread(String id){
        if(!Contract.validId(id))return;screen("Conversation",true,false);refresh=()->thread(id);
        authenticated(()->api.thread(id),r->{JSONObject parent=r.optJSONObject("parent");if(Contract.visiblePost(parent))post(content,parent,refresh);
            JSONObject p=r.optJSONObject("post");if(!Contract.visiblePost(p)){add(content,label("Post unavailable.",16,MUTED));return;}post(content,p,refresh);
            add(content,heading("Replies"));renderPosts(content,r.optJSONArray("replies"),refresh);});
    }
    private void saved(){screen("Saved",true,false);refresh=this::saved;authenticated(()->api.get("/api/bookmarks"),r->renderPosts(content,r.optJSONArray("posts"),this::saved));}
    private void profile(String handle,JSONObject expected){
        if(!Contract.validHandle(handle))return;screen("Profile",true,false);refresh=()->profile(handle,expected);
        authenticated(()->api.profile(handle),r->{JSONObject p=r.optJSONObject("profile");
            if(p==null||(expected!=null&&!Contract.openedActorMatches(p,expected))){add(content,label("This profile is unavailable.",16,MUTED));return;}
            add(content,heading(p.optString("displayName")));add(content,label("@"+p.optString("handle")+(p.optBoolean("founderBadge")?" • 🥇 1st 100":""),15,MUTED));
            boolean own=viewer!=null&&handle.equals(viewer.optString("handle"));
            if(p.optBoolean("canView",false)){
                add(content,label(p.optString("bio"),16,TEXT));LinearLayout lists=row(content);
                action(lists,"Crew "+p.optInt("following"),()->followList(handle,"following",1));action(lists,"Crowd "+p.optInt("followers"),()->followList(handle,"followers",1));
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
                action(buttons,"Report",()->report("profile",handle));
                action(buttons,"Block",()->confirm("Block @"+handle+"?","Restrict interactions with this account.",()->mutate(()->{api.relate(handle,"block");return new JSONObject();},this::home)));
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
                            ()->mutate(()->api.request(pinned?"DELETE":"POST","/api/posts/"+id+"/pin",new JSONObject(),true),refresh),false));
                    }
                    post(content,item,refresh);
                }
            }
        });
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
        screen("Search",true,false);EditText input=field("Search people and posts",1,false);add(content,input);LinearLayout results=column();
        add(content,button("Search",()->{String q=input.getText().toString().trim();if(q.isEmpty())return;
            authenticated(()->api.get("/api/search?q="+GiverApi.query(q)),r->{results.removeAllViews();people(results,r.optJSONArray("people"));renderPosts(results,r.optJSONArray("posts"),this::searchScreen);});},true));add(content,results);
    }
    private void trending(){screen("Trending in Canada",true,false);authenticated(()->api.get("/api/discovery"),r->{
        JSONArray tags=r.optJSONArray("tags");if(tags!=null)for(int i=0;i<tags.length();i++){JSONObject t=tags.optJSONObject(i);if(t==null)continue;String tag=t.optString("tag");
            add(content,button("#"+tag,()->{screen("#"+tag,true,false);authenticated(()->api.get("/api/discovery?topic="+GiverApi.query(tag)),x->renderPosts(content,x.optJSONArray("posts"),this::trending));},false));}
        add(content,heading("Suggested accounts"));people(content,r.optJSONArray("people"));});
    }
    private void alerts(){
        screen("Notifications",true,false);authenticated(()->api.get("/api/notifications?followers=1&radar=1"),r->{
            JSONArray items=r.optJSONArray("items");if(items==null||items.length()==0){add(content,label("No notifications yet.",16,MUTED));return;}
            for(int i=0;i<items.length();i++){JSONObject n=items.optJSONObject(i);if(n==null)continue;LinearLayout box=card(content);JSONObject actor=Contract.alertActor(n);
                if(actor!=null)add(box,button(actor.optString("displayName")+" @"+actor.optString("handle")+" • View profile",()->profile(actor.optString("handle"),actor),false));
                else add(box,label("A member",16,MUTED));
                if(actor!=null&&actor.has("followStatus")&&viewer!=null&&!actor.optString("id").equals(viewer.optString("id"))){
                    String follow=actor.optString("followStatus","");
                    if("accepted".equals(follow)||"pending".equals(follow))add(box,label("accepted".equals(follow)?"Following":"Requested",14,MUTED));
                    else if(actor.isNull("followStatus")){
                        String handle=actor.optString("handle"),id=actor.optString("id");
                        add(box,button("Follow @"+handle,()->mutate(()->api.write("/api/users/"+Contract.handle(handle)+"/relate",GiverApi.json("action","follow","notificationActorId",id)),this::alerts),false));
                    }
                }
                String kind=n.optString("kind");String action=kind.equals("radar")?"posted · On my radar":kind.equals("follower")?"followed you":kind.equals("reply")?"replied to your post":kind.equals("mention")?"mentioned you":kind.equals("boost")?"boosted your post":"reacted to your post";
                add(box,label((n.optBoolean("unread")?"● ":"")+action,16,TEXT));String post=n.optString("postId");if(!kind.equals("follower")&&Contract.validId(post))add(box,button("Open post",()->thread(post),false));
            }
            String through=r.optString("through");if(!through.isEmpty())add(content,button("Mark notifications read",()->mutate(()->api.write("/api/notifications?followers=1&radar=1",GiverApi.json("through",through)),this::alerts),false));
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
    private void report(String target,String id){
        String[] titles={"Doxxing","Harassment","Threats","Hate speech","Impersonation","Spam / bots","Explicit sexual content","Nonconsensual intimate imagery","Graphic violence"};
        String[] values={"doxxing","harassment","threats","hate","impersonation","spam","sexual_content","nonconsensual_intimate_imagery","graphic_violence"};
        new AlertDialog.Builder(this).setTitle("Report").setItems(titles,(dialog,which)->{
            EditText details=field("Optional details for moderators",3,false);
            new AlertDialog.Builder(this).setTitle(titles[which]).setView(details).setNegativeButton("Cancel",null)
                .setPositiveButton("Submit report",(d,w)->mutate(()->{api.report(target,id,values[which],details.getText().toString());return new JSONObject();},()->status.setText("Report submitted."))).show();
        }).setNegativeButton("Cancel",null).show();
    }
    private void privacy(){
        screen("Privacy and Safety",true,false);if(viewer==null)return;String handle=viewer.optString("handle");
        add(content,button("My profile",()->profile(handle,null),false));
        add(content,heading("Who can message me"));
        for(String[] pair:new String[][]{{"Everyone","everyone"},{"People I follow","following"},{"No one","off"}})
            add(content,button(pair[0]+(pair[1].equals(viewer.optString("dmPolicy"))?" ✓":""),()->mutate(()->api.request("PATCH","/api/me",GiverApi.json("dmPolicy",pair[1]),true),this::privacy),false));
        add(content,button("Account privacy settings (website)",()->site("/"),false));
        add(content,button("Safety reports",()->{screen("My reports",true,false);authenticated(()->api.get("/api/reports"),r->{JSONArray a=r.optJSONArray("reports");if(a!=null)for(int i=0;i<a.length();i++){JSONObject x=a.optJSONObject(i);if(x!=null)add(content,label(x.optString("category")+" • "+x.optString("status"),16,TEXT));}});},false));
        add(content,button("Giv’er support",()->site("/support"),false));
        add(content,button("Sign out",this::logout,false));add(content,button("Delete account",this::deleteAccount,false));
    }
    private void logout(){load(()->{api.logout();return new JSONObject();},r->{viewer=null;loginScreen();});}
    private void deleteAccount(){
        if(viewer==null)return;String handle=viewer.optString("handle");EditText typed=field("Type "+handle+" to confirm",1,false);
        new AlertDialog.Builder(this).setTitle("Permanently delete your account?")
            .setMessage("This removes your account and posts. Moderation evidence and protected backups may remain under the privacy policy.")
            .setView(typed).setNegativeButton("Cancel",null).setPositiveButton("Delete account",(d,w)->{
                if(!handle.equals(typed.getText().toString())){status.setText("Handle did not match.");return;}
                load(()->{api.deleteAccount(handle);return new JSONObject();},r->{viewer=null;loginScreen();status.setText("Account deleted.");});
            }).show();
    }
    private void confirm(String title,String msg,Runnable action){
        new AlertDialog.Builder(this).setTitle(title).setMessage(msg).setNegativeButton("Cancel",null).setPositiveButton("Confirm",(d,w)->{if(!busy)action.run();}).show();
    }
}
