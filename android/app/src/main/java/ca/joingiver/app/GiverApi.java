package ca.joingiver.app;

import org.json.JSONObject;
import org.json.JSONException;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import javax.net.ssl.HttpsURLConnection;

/** No WebView, analytics, external SDK, global cookies, or persistent private cache. */
final class GiverApi {
    static final String ORIGIN = "https://joingiver.ca";
    static final class Failure extends IOException {
        final int status;
        Failure(int status, String message) { super(message); this.status = status; }
    }
    interface Transport {
        JSONObject request(String method, String path, JSONObject body, String csrf) throws Exception;
        default byte[] avatar(String path) throws Exception { return null; }
        void clear();
    }
    private static final class HttpsTransport implements Transport {
        private final CookieManager cookies = new CookieManager(null, CookiePolicy.ACCEPT_ORIGINAL_SERVER);
        @Override public JSONObject request(String method, String path, JSONObject body, String csrf) throws Exception {
            URI uri = URI.create(ORIGIN + path);
            if (!"https".equals(uri.getScheme()) || !"joingiver.ca".equals(uri.getHost()) ||
                    uri.getPort() != -1 || !uri.getRawPath().startsWith("/api/") || uri.getFragment() != null)
                throw new Failure(400, "Invalid request.");
            HttpsURLConnection connection = (HttpsURLConnection)uri.toURL().openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(12000);
            connection.setReadTimeout(20000);
            connection.setRequestMethod(method);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Cache-Control", "no-store");
            connection.setRequestProperty("User-Agent", "Giver-Android/0.1");
            for (Map.Entry<String,List<String>> e : cookies.get(uri, Collections.emptyMap()).entrySet())
                for (String value : e.getValue()) connection.addRequestProperty(e.getKey(), value);
            try {
                if (body != null) {
                    connection.setDoOutput(true);
                    connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                    connection.setRequestProperty("Origin", ORIGIN);
                    if (csrf != null) connection.setRequestProperty("X-CSRF-Token", csrf);
                    byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                    connection.setFixedLengthStreamingMode(bytes.length);
                    try (OutputStream out = connection.getOutputStream()) { out.write(bytes); }
                }
                int status = connection.getResponseCode();
                if (status >= 300 && status < 400)
                    throw new Failure(status, "Unexpected redirect. Try again later.");
                cookies.put(uri, connection.getHeaderFields());
                InputStream input = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
                String raw = "";
                if (input != null) try (InputStream in = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[8192]; int n, total = 0;
                    while ((n = in.read(buffer)) != -1) {
                        if ((total += n) > 4 * 1024 * 1024) throw new IOException("Response too large");
                        out.write(buffer, 0, n);
                    }
                    raw = out.toString("UTF-8");
                }
                JSONObject value;
                try { value = new JSONObject(raw); } catch (JSONException ignored) {
                    if(status >= 200 && status < 300) throw new IOException("Invalid server response");
                    value = new JSONObject();
                }
                if (status < 200 || status >= 300)
                    throw new Failure(status, value.optString("error", "Giv’er couldn’t complete this request."));
                if (raw.isEmpty() || !raw.trim().startsWith("{")) throw new IOException("Invalid response");
                return value;
            } finally { connection.disconnect(); }
        }
        @Override public byte[] avatar(String path)throws Exception {
            URI uri=URI.create(ORIGIN+path);
            if(!"https".equals(uri.getScheme())||!"joingiver.ca".equals(uri.getHost())||uri.getPort()!=-1||!uri.getRawPath().startsWith("/api/avatars/")||uri.getFragment()!=null)return null;
            HttpsURLConnection connection=(HttpsURLConnection)uri.toURL().openConnection();
            connection.setInstanceFollowRedirects(false);connection.setUseCaches(false);connection.setConnectTimeout(6500);connection.setReadTimeout(8000);
            connection.setRequestProperty("Accept","image/jpeg,image/png,image/webp,image/gif");
            connection.setRequestProperty("Cache-Control","no-store");
            for(Map.Entry<String,List<String>> entry:cookies.get(uri,Collections.emptyMap()).entrySet())
                for(String value:entry.getValue())connection.addRequestProperty(entry.getKey(),value);
            final int max=2*1024*1024;
            try{
                if(connection.getResponseCode()!=200||connection.getContentLength()>max)return null;
                String mime=connection.getContentType();if(mime==null||!Arrays.asList("image/jpeg","image/png","image/webp","image/gif").contains(mime.split(";")[0].trim().toLowerCase(Locale.ROOT)))return null;
                try(InputStream in=connection.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                    byte[] buffer=new byte[8192];int n,total=0;
                    while((n=in.read(buffer))!=-1){if((total+=n)>max)return null;out.write(buffer,0,n);}return out.toByteArray();
                }
            }finally{connection.disconnect();}
        }
        @Override public void clear() { cookies.getCookieStore().removeAll(); }
    }
    private final Transport transport;
    private String csrf;
    GiverApi() { this(new HttpsTransport()); }
    GiverApi(Transport transport) { this.transport = transport; }
    JSONObject request(String method, String path, JSONObject body, boolean protectedWrite) throws Exception {
        if (protectedWrite && csrf == null) me();
        if (protectedWrite && csrf == null) throw new Failure(401,"Sign in to continue.");
        try { return transport.request(method, path, body, protectedWrite ? csrf : null); }
        catch (Failure e) { if (e.status == 401) clear(); throw e; }
    }
    JSONObject get(String path) throws Exception { return request("GET", path, null, false); }
    byte[] avatar(String handle,String avatarId)throws Exception {
        if(!Contract.validHandle(handle)||!Contract.validId(avatarId))return null;
        return transport.avatar("/api/avatars/"+Contract.handle(handle)+"?v="+Contract.id(avatarId));
    }
    JSONObject write(String path, JSONObject body) throws Exception { return request("POST", path, body, true); }
    JSONObject me() throws Exception {
        JSONObject result = get("/api/me");
        JSONObject member = result.optJSONObject("user");
        if (member == null) { clear(); throw new Failure(401,"Sign in to continue."); }
        csrf = result.optString("csrf",null);
        if (csrf == null || csrf.isEmpty()) throw new Failure(401,"Sign in to continue.");
        return member;
    }
    JSONObject login(String handle, String password) throws Exception {
        clear();
        request("POST","/api/auth/login",json("login",handle.trim(),"password",password),false);
        return me();
    }
    JSONObject profile(String handle) throws Exception { return get("/api/users/"+Contract.handle(handle)+"?tab=posts"); }
    JSONObject thread(String id) throws Exception { return get("/api/posts/"+Contract.id(id)); }
    JSONObject feed(String tab, boolean canada) throws Exception {
        if (!tab.equals("latest") && !tab.equals("following")) throw new IllegalArgumentException("Invalid feed.");
        return get("/api/feed?tab="+tab+(canada?"&scope=canada":""));
    }
    JSONObject publish(String body, String reply, String quote) throws Exception {
        JSONObject payload = json("body",body);
        if (reply != null) payload.put("replyToId",Contract.id(reply));
        if (quote != null) payload.put("quoteOfId",Contract.id(quote));
        return write("/api/posts",payload);
    }
    JSONObject react(String id, String action, String reaction) throws Exception {
        return write("/api/posts/"+Contract.id(id)+"/react",json("action",action,"reaction",reaction==null?JSONObject.NULL:reaction));
    }
    JSONObject editPost(String id,String body,String expectedEditedAt,boolean confirmPii) throws Exception {
        if(body.length()>2000)throw new Failure(400,"Posts can be up to 2,000 characters.");
        JSONObject response=write("/api/posts/"+Contract.id(id),json("body",body,"expectedEditedAt",expectedEditedAt==null?JSONObject.NULL:expectedEditedAt,"confirmPii",confirmPii));
        JSONObject updated=response.optJSONObject("post");
        if(updated==null||!id.equals(updated.optString("id")))throw new IOException("Invalid edit response.");
        return updated;
    }
    void deletePost(String id) throws Exception {
        request("DELETE","/api/posts/"+Contract.id(id),new JSONObject(),true);
    }
    void deleteAccount(String handle) throws Exception {
        request("DELETE","/api/account",json("confirm",Contract.handle(handle)),true); clear();
    }
    void report(String target, String value, String category, String details) throws Exception {
        JSONObject data = json("targetType",target,"category",category,"details",details);
        if (target.equals("post")) data.put("postId",Contract.id(value));
        else if (target.equals("message")) data.put("messageId",Contract.id(value));
        else if (target.equals("profile")) data.put("handle",Contract.handle(value));
        else throw new IllegalArgumentException("Invalid report target");
        write("/api/reports",data);
    }
    void relate(String handle,String action) throws Exception { write("/api/users/"+Contract.handle(handle)+"/relate",json("action",action)); }
    void logout() throws Exception { write("/api/auth/logout",new JSONObject()); clear(); }
    void clear() { csrf=null; transport.clear(); }
    static String query(String value) throws UnsupportedEncodingException {
        return URLEncoder.encode(value,"UTF-8");
    }
    static JSONObject json(Object... pairs) throws JSONException {
        JSONObject o=new JSONObject();
        for(int i=0;i<pairs.length;i+=2) o.put((String)pairs[i],pairs[i+1]);
        return o;
    }
}
