package ca.joingiver.app;

import android.content.Context;
import android.graphics.Color;
import android.net.Uri;
import android.webkit.*;
import android.view.View;
import android.view.ViewGroup;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.util.Locale;

/** Only constructed after explicit consent; the authenticated GiverApi never shares this cookie jar. */
final class ExternalVideoPlayer implements MainActivity.InlinePlayer {
    private final WebView view;
    private boolean released;
    ExternalVideoPlayer(Context context,SocialVideo video,boolean automatic,Runnable failure){
        if(video.shortLink||video.frame.isEmpty())throw new IllegalArgumentException("Unresolved video");
        boolean autoplay=automatic&&"Facebook".equals(video.provider)&&!video.post;
        final String frame=video.frame(autoplay);
        view=new WebView(context);
        view.setBackgroundColor(Color.rgb(16,20,27));
        view.setContentDescription(video.provider+" embedded content");
        view.setVerticalScrollBarEnabled(false);
        view.setHorizontalScrollBarEnabled(false);
        WebSettings settings=view.getSettings();
        settings.setJavaScriptEnabled(true); // The official provider iframe runs its own scripts.
        settings.setDomStorageEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMediaPlaybackRequiresUserGesture(!autoplay);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setGeolocationEnabled(false);
        settings.setSafeBrowsingEnabled(true);
        CookieManager cookies=CookieManager.getInstance();
        cookies.setAcceptCookie(false);
        cookies.setAcceptThirdPartyCookies(view,false);
        // Do not allow persistent service workers to continue browsing after a player closes.
        ServiceWorkerController workers=ServiceWorkerController.getInstance();
        workers.getServiceWorkerWebSettings().setAllowFileAccess(false);
        workers.getServiceWorkerWebSettings().setAllowContentAccess(false);
        workers.getServiceWorkerWebSettings().setBlockNetworkLoads(true);
        view.setDownloadListener((u,userAgent,contentDisposition,mime,contentLength)->{});
        view.setWebChromeClient(new WebChromeClient(){
            @Override public void onPermissionRequest(PermissionRequest request){request.deny();}
            @Override public void onGeolocationPermissionsShowPrompt(String origin,GeolocationPermissions.Callback callback){callback.invoke(origin,false,false);}
            @Override public boolean onShowFileChooser(WebView web,ValueCallback<Uri[]> callback,FileChooserParams params){callback.onReceiveValue(null);return true;}
        });
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView web,WebResourceRequest request){
                // Never navigate the main frame or hand provider links to other apps implicitly.
                return request.isForMainFrame()||!allowedFrameNavigation(request.getUrl().toString(),video);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView web,String url){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView web,WebResourceRequest request){
                String url=request.getUrl().toString();
                if(request.isForMainFrame()&&("about:blank".equals(url)||url.startsWith("data:text/html")))return null;
                return !request.isForMainFrame()&&allowedResource(url,video.provider)?null:blocked();
            }
            @Override public void onReceivedError(WebView web,WebResourceRequest request,WebResourceError error){
                if(request.isForMainFrame()||frame.equals(request.getUrl().toString()))web.post(()->{if(!released)failure.run();});
            }
            @Override public void onReceivedHttpError(WebView web,WebResourceRequest request,WebResourceResponse response){
                if(request.isForMainFrame()||frame.equals(request.getUrl().toString()))web.post(()->{if(!released)failure.run();});
            }
            @Override public boolean onRenderProcessGone(WebView web,RenderProcessGoneDetail detail){
                if(!released)failure.run();
                return true;
            }
        });
        // A local wrapper applies the same iframe sandbox and no-referrer policy as the website;
        // no native JavaScript bridge, credentials, Giv'er origin, or user content enters this HTML.
        view.loadDataWithBaseURL(null,html(video,autoplay),"text/html","UTF-8",null);
    }
    private static WebResourceResponse blocked(){return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));}
    private static boolean domain(String host,String base){return host.equals(base)||host.endsWith("."+base);}
    static boolean allowedResource(String raw,String provider){
        try{
            URI uri=URI.create(raw);String host=uri.getHost();
            if(host==null||!"https".equalsIgnoreCase(uri.getScheme())||uri.getRawUserInfo()!=null||uri.getPort()!=-1)return false;
            host=host.toLowerCase(Locale.ROOT);
            if("Facebook".equals(provider))return domain(host,"facebook.com")||domain(host,"fbcdn.net");
            if("Instagram".equals(provider))return domain(host,"instagram.com")||domain(host,"cdninstagram.com")||domain(host,"fbcdn.net")||domain(host,"facebook.com");
            if("TikTok".equals(provider))return domain(host,"tiktok.com")||domain(host,"tiktokcdn.com")||domain(host,"tiktokcdn-us.com")||domain(host,"tiktokcdn-eu.com")||domain(host,"tiktokv.com");
        }catch(IllegalArgumentException ignored){}
        return false;
    }
    static boolean allowedFrameNavigation(String raw,SocialVideo original){
        try{
            URI uri=URI.create(raw);String host=uri.getHost(),path=uri.getRawPath();
            if(host==null||!"https".equalsIgnoreCase(uri.getScheme())||uri.getRawUserInfo()!=null||uri.getPort()!=-1)return false;
            host=host.toLowerCase(Locale.ROOT);
            if("Facebook".equals(original.provider)){
                if(!host.equals("www.facebook.com")&&!host.equals("m.facebook.com"))return false;
                if(!"/plugins/video.php".equals(path)&&!"/plugins/post.php".equals(path))return false;
                // The official mobile player can redirect post.php to video.php with a public reel href.
                // Never accept arbitrary destination URLs, credentialed URLs, or another host.
                java.util.List<String> hrefs=SocialVideo.values(uri,"href");
                if(hrefs.size()!=1)return false;
                String href=hrefs.get(0).replaceFirst("^https://www\\.facebook\\.com/Reel/","https://www.facebook.com/reel/");
                return SocialVideo.resolvedFacebook(href)!=null;
            }
            if(original.isTikTok()&&host.equals("www.tiktok.com")){
                if(!URI.create(original.frame).getRawPath().equals(path))return false;
                java.util.List<String> autoplay=SocialVideo.values(uri,"autoplay");
                return (autoplay.isEmpty()||(autoplay.size()==1&&"0".equals(autoplay.get(0))))&&
                    SocialVideo.values(uri,"playlist").isEmpty()&&SocialVideo.values(uri,"listType").isEmpty()&&SocialVideo.values(uri,"list").isEmpty();
            }
            if("Instagram".equals(original.provider)&&host.equals("www.instagram.com")){
                String expected=URI.create(original.frame).getRawPath();
                return expected.equals(path)||(expected+"captioned/").equals(path);
            }
        }catch(IllegalArgumentException ignored){}
        return false;
    }
    static String html(SocialVideo video,boolean autoplay){
        String frame=video.frame(autoplay).replace("&","&amp;").replace("\"","&quot;").replace("<","&lt;").replace(">","&gt;");
        String host="Facebook".equals(video.provider)?"https://www.facebook.com/plugins/video.php https://www.facebook.com/plugins/post.php https://m.facebook.com/plugins/video.php https://m.facebook.com/plugins/post.php":video.isTikTok()?"https://www.tiktok.com/player/v1/":"https://www.instagram.com";
        return "<!doctype html><html><head><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"+
            "<meta name=\"referrer\" content=\"no-referrer\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; frame-src "+host+"; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">"+
            "<style>html,body{margin:0;width:100%;height:100%;background:#10141b}iframe{display:block;width:100%;height:100%;border:0;background:#10141b}</style></head><body>"+
            "<iframe title=\""+video.provider+" embedded content\" referrerpolicy=\"no-referrer\" sandbox=\"allow-scripts allow-same-origin allow-presentation\" allow=\""+(autoplay?"fullscreen; autoplay":"fullscreen")+"\" allowfullscreen src=\""+frame+"\"></iframe></body></html>";
    }
    @Override public View view(){return view;}
    @Override public void release(){
        if(released)return;released=true;
        if(view.getParent() instanceof ViewGroup)((ViewGroup)view.getParent()).removeView(view);
        try{view.stopLoading();view.onPause();view.clearHistory();view.clearCache(true);}finally{view.destroy();}
    }
}
