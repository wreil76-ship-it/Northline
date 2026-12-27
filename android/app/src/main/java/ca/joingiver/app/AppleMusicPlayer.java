package ca.joingiver.app;
import android.content.Context;
import android.net.Uri;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.*;
import java.io.ByteArrayInputStream;

/** Manual, visible, isolated official player. No cookie bridge or music file access. */
final class AppleMusicPlayer implements MainActivity.InlinePlayer {
    private final WebView view;
    private boolean released;
    AppleMusicPlayer(Context context,String raw,Runnable failure){
        String frame=AppleMusicLink.frame(raw);if(frame==null)throw new IllegalArgumentException("Invalid Apple Music track");
        view=new WebView(context);view.setBackgroundColor(0xff10141b);view.setContentDescription("Apple Music embedded player");
        WebSettings settings=view.getSettings();
        settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(false);settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);settings.setAllowUniversalAccessFromFileURLs(false);settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);settings.setMediaPlaybackRequiresUserGesture(true);settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);settings.setGeolocationEnabled(false);settings.setSafeBrowsingEnabled(true);
        CookieManager cookies=CookieManager.getInstance();cookies.setAcceptCookie(false);cookies.setAcceptThirdPartyCookies(view,false);
        ServiceWorkerController workers=ServiceWorkerController.getInstance();workers.getServiceWorkerWebSettings().setAllowFileAccess(false);workers.getServiceWorkerWebSettings().setAllowContentAccess(false);workers.getServiceWorkerWebSettings().setBlockNetworkLoads(true);
        view.setDownloadListener((u,ua,cd,mime,len)->{});
        view.setWebChromeClient(new WebChromeClient(){
            @Override public void onPermissionRequest(PermissionRequest request){request.deny();}
            @Override public void onGeolocationPermissionsShowPrompt(String origin,GeolocationPermissions.Callback callback){callback.invoke(origin,false,false);}
            @Override public boolean onShowFileChooser(WebView web,ValueCallback<Uri[]> callback,FileChooserParams params){callback.onReceiveValue(null);return true;}
        });
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView web,WebResourceRequest request){return request.isForMainFrame()||!AppleMusicLink.navigation(request.getUrl().toString(),frame);}
            @Override public boolean shouldOverrideUrlLoading(WebView web,String url){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView web,WebResourceRequest request){
                String u=request.getUrl().toString();if(request.isForMainFrame()&&("about:blank".equals(u)||u.startsWith("data:text/html")))return null;
                return !request.isForMainFrame()&&AppleMusicLink.resource(u)?null:new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onReceivedError(WebView web,WebResourceRequest request,WebResourceError error){if(request.isForMainFrame()||frame.equals(request.getUrl().toString()))web.post(()->{if(!released)failure.run();});}
            @Override public void onReceivedHttpError(WebView web,WebResourceRequest request,WebResourceResponse response){if(request.isForMainFrame()||frame.equals(request.getUrl().toString()))web.post(()->{if(!released)failure.run();});}
            @Override public boolean onRenderProcessGone(WebView web,RenderProcessGoneDetail detail){if(!released)failure.run();return true;}
        });
        view.loadDataWithBaseURL(null,AppleMusicLink.html(frame),"text/html","UTF-8",null);
    }
    @Override public View view(){return view;}
    @Override public void release(){if(released)return;released=true;if(view.getParent() instanceof ViewGroup)((ViewGroup)view.getParent()).removeView(view);try{view.stopLoading();view.onPause();view.clearHistory();view.clearCache(true);}finally{view.destroy();}}
}
