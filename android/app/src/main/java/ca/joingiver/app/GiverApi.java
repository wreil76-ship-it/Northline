package ca.joingiver.app;

import android.content.Context;
import org.json.JSONObject;
import org.json.JSONException;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import javax.net.ssl.HttpsURLConnection;

/** Authenticated API transport keeps first-party cookies isolated from external players. */
final class GiverApi {
    static final String ORIGIN = "https://joingiver.ca";
    static final class Failure extends IOException {
        final int status;
        final java.util.List<String> piiFlags;
        Failure(int status,String message){this(status,message,null);}
        Failure(int status,String message,org.json.JSONArray flags){
            super(message);this.status=status;
            java.util.ArrayList<String> safe=new java.util.ArrayList<>();
            if(status==409&&flags!=null)for(int i=0;i<flags.length();i++){
                String flag=flags.optString(i);
                if(java.util.Arrays.asList("phone","sin","address").contains(flag)&&!safe.contains(flag))safe.add(flag);
            }
            piiFlags=java.util.Collections.unmodifiableList(safe);
        }
    }
    interface Transport {
        JSONObject request(String method, String path, JSONObject body, String csrf) throws Exception;
        default byte[] avatar(String path) throws Exception { return null; }
        default byte[] postPhoto(String path)throws Exception{return null;}
        default JSONObject uploadPostVideo(byte[] clip,String csrf)throws Exception{throw new IOException("Video upload unavailable.");}
        default long videoSize(String path)throws Exception{throw new IOException("Video unavailable.");}
        default byte[] videoRange(String path,long start,int count,long total)throws Exception{throw new IOException("Video unavailable.");}
        default JSONObject uploadPostPhoto(byte[] photo,String csrf)throws Exception{throw new IOException("Post photo upload unavailable.");}
        default JSONObject uploadPrivateGIF(byte[] gif,String csrf)throws Exception{throw new IOException("GIF upload unavailable.");}
        default byte[] communityGIFBytes(String id,String postId)throws Exception{return null;}
        default JSONObject uploadAvatar(byte[] photo,String csrf)throws Exception { throw new IOException("Profile photo upload unavailable."); }
        void clear();
        default boolean mayRestoreSession(){return false;}
    }
    static final class HttpsTransport implements Transport {
        private static final URI ROOT=URI.create(ORIGIN+"/");
        private final CookieManager cookies = new CookieManager(null, CookiePolicy.ACCEPT_ORIGINAL_SERVER);
        private final SessionVault vault;
        private boolean restored;
        HttpsTransport(SessionVault vault){this.vault=vault;}
        @Override public synchronized boolean mayRestoreSession(){return !restored?vault.mayHaveSession():sessionToken()!=null;}
        private String sessionToken(){
            for(HttpCookie c:cookies.getCookieStore().get(ROOT))if("nl_session".equals(c.getName())&&SessionVault.validToken(c.getValue())&&!c.hasExpired())return c.getValue();
            return null;
        }
        private synchronized void restore(){
            if(restored)return;restored=true;SessionVault.Saved saved=vault.read();if(saved==null)return;
            long remaining=(saved.expiresAt-System.currentTimeMillis())/1000;if(remaining<=0){vault.clearIfMatching(saved.token);return;}
            HttpCookie cookie=new HttpCookie("nl_session",saved.token);cookie.setVersion(0);cookie.setPath("/");cookie.setSecure(true);cookie.setHttpOnly(true);cookie.setMaxAge(remaining);
            cookies.getCookieStore().add(ROOT,cookie);
        }
        // The exact first-party login response is the sole source of persistent credentials.
        // Use the received Max-Age once, not a sliding clock on unrelated requests.
        synchronized void acceptHeaders(URI uri,Map<String,List<String>> headers,boolean signedIn)throws IOException{
            if(!ROOT.getScheme().equals(uri.getScheme())||!ROOT.getHost().equals(uri.getHost())||uri.getPort()!=-1||uri.getRawUserInfo()!=null||uri.getFragment()!=null||!uri.getRawPath().startsWith("/api/"))throw new IOException("Invalid cookie origin.");
            restore();String previous=sessionToken();cookies.put(uri,headers);
            // Android CookieManager may retain a host-only restored cookie when the
            // server expires a matching wire cookie. An explicit first-party expiry
            // must revoke both representations, including the encrypted copy.
            if(!signedIn){
                boolean expired=false;
                for(Map.Entry<String,List<String>> h:headers.entrySet())if("Set-Cookie".equalsIgnoreCase(h.getKey()))for(String raw:h.getValue()){
                    try{for(HttpCookie c:HttpCookie.parse(raw))if("nl_session".equals(c.getName())&&"/".equals(c.getPath())&&c.getDomain()==null&&c.getSecure()&&c.isHttpOnly()&&(c.getMaxAge()==0||c.getValue().isEmpty()))expired=true;}
                    catch(IllegalArgumentException ignored){/* No header logging. */}
                }
                if(expired)cookies.getCookieStore().removeAll();
                if(previous!=null&&(expired||sessionToken()==null))vault.clearIfMatching(previous);
                return;
            }
            if(!"/api/auth/login".equals(uri.getPath()))return;
            for(Map.Entry<String,List<String>> h:headers.entrySet())if("Set-Cookie".equalsIgnoreCase(h.getKey()))for(String raw:h.getValue()){
                try{for(HttpCookie c:HttpCookie.parse(raw)){
                    if(!"nl_session".equals(c.getName())||!SessionVault.validToken(c.getValue())||!"/".equals(c.getPath())||!c.getSecure()||!c.isHttpOnly()||c.getDomain()!=null||c.getMaxAge()<=0||c.getMaxAge()>SessionVault.MAX_COOKIE_MS/1000||!c.getValue().equals(sessionToken()))continue;
                    vault.save(c.getValue(),System.currentTimeMillis()+c.getMaxAge()*1000);return;
                }}catch(IllegalArgumentException ignored){/* No header or credential logging. */}
            }
        }
        @Override public JSONObject request(String method, String path, JSONObject body, String csrf) throws Exception {
            byte[] bytes=body==null?null:body.toString().getBytes(StandardCharsets.UTF_8);
            return requestBytes(method,path,bytes,"application/json; charset=utf-8",csrf);
        }
        @Override public JSONObject uploadAvatar(byte[] photo,String csrf)throws Exception{return uploadImage("/api/me/avatar",photo,csrf,"profile.jpg");}
        @Override public JSONObject uploadPostPhoto(byte[] photo,String csrf)throws Exception{return uploadImage("/api/media",photo,csrf,"photo.jpg");}
        @Override public JSONObject uploadPrivateGIF(byte[] gif,String csrf)throws Exception{
            if(!CommunityGIF.originalHeader(gif)||gif.length>CommunityGIF.MAX_ORIGINAL)throw new Failure(400,"Choose an original GIF up to 4 MiB.");
            String boundary="GiverGIF"+UUID.randomUUID().toString().replace("-","");
            ByteArrayOutputStream body=new ByteArrayOutputStream();
            body.write(("--"+boundary+"\r\nContent-Disposition: form-data; name=\"file\"; filename=\"attachment.gif\"\r\nContent-Type: image/gif\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            body.write(gif);body.write("\r\n".getBytes(StandardCharsets.UTF_8));
            String[][] fields={{"kind","gif"},{"rights","true"},{"contribute","false"},{"credit","false"}};
            for(String[] field:fields)body.write(("--"+boundary+"\r\nContent-Disposition: form-data; name=\""+field[0]+"\"\r\n\r\n"+field[1]+"\r\n").getBytes(StandardCharsets.UTF_8));
            body.write(("--"+boundary+"--\r\n").getBytes(StandardCharsets.UTF_8));
            return requestBytes("POST","/api/community-gifs",body.toByteArray(),"multipart/form-data; boundary="+boundary,csrf);
        }
        private JSONObject uploadImage(String path,byte[] photo,String csrf,String filename)throws Exception{
            if(photo==null||photo.length==0||photo.length>4*1024*1024)throw new Failure(400,"Choose a photo no larger than 4 MB.");
            String boundary="GiverAvatar"+UUID.randomUUID().toString().replace("-","");
            ByteArrayOutputStream body=new ByteArrayOutputStream();
            body.write(("--"+boundary+"\r\nContent-Disposition: form-data; name=\"file\"; filename=\""+filename+"\"\r\nContent-Type: image/jpeg\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            body.write(photo);
            body.write(("\r\n--"+boundary+"--\r\n").getBytes(StandardCharsets.UTF_8));
            return requestBytes("POST",path,body.toByteArray(),"multipart/form-data; boundary="+boundary,csrf);
        }
        @Override public JSONObject uploadPostVideo(byte[] clip,String csrf)throws Exception{
            if(clip==null||clip.length==0||clip.length>20*1024*1024)throw new Failure(413,"Videos must be 20 MB or smaller.");
            return requestBytes("POST","/api/videos",clip,"application/octet-stream",csrf);
        }
        private JSONObject requestBytes(String method,String path,byte[] bytes,String contentType,String csrf)throws Exception {
            URI uri = URI.create(ORIGIN + path);
            if (!"https".equals(uri.getScheme()) || !"joingiver.ca".equals(uri.getHost()) ||
                    uri.getPort() != -1 || !uri.getRawPath().startsWith("/api/") || uri.getFragment() != null)
                throw new Failure(400, "Invalid request.");
            restore();
            HttpsURLConnection connection = (HttpsURLConnection)uri.toURL().openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(12000);
            connection.setReadTimeout(path.equals("/api/videos")?75000:20000);
            connection.setRequestMethod(method);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Cache-Control", "no-store");
            connection.setRequestProperty("User-Agent", "Giver-Android/0.10");
            for (Map.Entry<String,List<String>> e : cookies.get(uri, Collections.emptyMap()).entrySet())
                for (String value : e.getValue()) connection.addRequestProperty(e.getKey(), value);
            try {
                if (bytes != null) {
                    connection.setDoOutput(true);
                    connection.setRequestProperty("Content-Type", contentType);
                    connection.setRequestProperty("Origin", ORIGIN);
                    if (csrf != null) connection.setRequestProperty("X-CSRF-Token", csrf);
                    connection.setFixedLengthStreamingMode(bytes.length);
                    try (OutputStream out = connection.getOutputStream()) { out.write(bytes); }
                }
                int status = connection.getResponseCode();
                if (status >= 300 && status < 400)
                    throw new Failure(status, "Unexpected redirect. Try again later.");
                acceptHeaders(uri,connection.getHeaderFields(),status>=200&&status<300&&"/api/auth/login".equals(path));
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
                    throw new Failure(status, value.optString("error", "Giv’er couldn’t complete this request."),value.optJSONArray("piiFlags"));
                if (raw.isEmpty() || !raw.trim().startsWith("{")) throw new IOException("Invalid response");
                return value;
            } finally { connection.disconnect(); }
        }
        // Never take an arbitrary media URL. The post-scoped endpoint
        // rechecks membership, block/mute, safety/review and byte quotas.
        @Override public byte[] communityGIFBytes(String id,String postId)throws Exception{
            if(!Contract.validId(id)||!Contract.validId(postId))return null;
            URI uri=URI.create(ORIGIN+"/api/community-gifs/"+Contract.id(id)+"?post="+Contract.id(postId));
            restore();HttpsURLConnection c=(HttpsURLConnection)uri.toURL().openConnection();
            c.setInstanceFollowRedirects(false);c.setUseCaches(false);c.setConnectTimeout(6500);c.setReadTimeout(8000);
            c.setRequestProperty("Accept","image/webp");c.setRequestProperty("Cache-Control","no-store");
            for(Map.Entry<String,List<String>> e:cookies.get(uri,Collections.emptyMap()).entrySet())for(String value:e.getValue())c.addRequestProperty(e.getKey(),value);
            try{
                if(c.getResponseCode()!=200)return null;
                String mime=c.getContentType();long size=c.getContentLengthLong();
                if(mime==null||!"image/webp".equalsIgnoreCase(mime.split(";")[0].trim())||size<1||size>CommunityGIF.MAX_NORMALIZED)return null;
                byte[] out=new byte[(int)size];
                try(InputStream in=c.getInputStream()){for(int pos=0;pos<out.length;){int n=in.read(out,pos,out.length-pos);if(n<1)return null;pos+=n;}if(in.read()!=-1)return null;}
                return out;
            }finally{c.disconnect();}
        }
        @Override public byte[] avatar(String path)throws Exception{return image(path,false);}
        @Override public byte[] postPhoto(String path)throws Exception{return image(path,true);}
        private byte[] image(String path,boolean postPhoto)throws Exception{
            URI uri=URI.create(ORIGIN+path);
            if(!"https".equals(uri.getScheme())||!"joingiver.ca".equals(uri.getHost())||uri.getPort()!=-1||uri.getFragment()!=null||uri.getRawUserInfo()!=null)return null;
            if(postPhoto){
                String rawPath=uri.getRawPath();
                if(uri.getRawQuery()!=null||rawPath==null||!rawPath.startsWith("/api/media/")||!Contract.validId(rawPath.substring("/api/media/".length())))return null;
            }else if(!uri.getRawPath().startsWith("/api/avatars/"))return null;
            restore();
            HttpsURLConnection connection=(HttpsURLConnection)uri.toURL().openConnection();
            connection.setInstanceFollowRedirects(false);connection.setUseCaches(false);connection.setConnectTimeout(6500);connection.setReadTimeout(8000);
            connection.setRequestProperty("Accept","image/jpeg,image/png,image/webp,image/gif");
            connection.setRequestProperty("Cache-Control","no-store");
            for(Map.Entry<String,List<String>> entry:cookies.get(uri,Collections.emptyMap()).entrySet())
                for(String value:entry.getValue())connection.addRequestProperty(entry.getKey(),value);
            final int max=postPhoto?4*1024*1024:2*1024*1024;
            try{
                if(connection.getResponseCode()!=200||connection.getContentLength()>max)return null;
                String mime=connection.getContentType();if(mime==null||!Arrays.asList("image/jpeg","image/png","image/webp","image/gif").contains(mime.split(";")[0].trim().toLowerCase(Locale.ROOT)))return null;
                try(InputStream in=connection.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                    byte[] buffer=new byte[8192];int n,total=0;
                    while((n=in.read(buffer))!=-1){if((total+=n)>max)return null;out.write(buffer,0,n);}return out.toByteArray();
                }
            }finally{connection.disconnect();}
        }
        private HttpsURLConnection videoConnection(String path,String method)throws Exception{
            URI uri=URI.create(ORIGIN+path);
            if(!"https".equals(uri.getScheme())||!"joingiver.ca".equals(uri.getHost())||uri.getPort()!=-1||uri.getRawUserInfo()!=null||
                uri.getRawQuery()!=null||uri.getFragment()!=null||!uri.getRawPath().startsWith("/api/media/")||!Contract.validId(uri.getRawPath().substring("/api/media/".length())))
                throw new IOException("Invalid video reference.");
            restore();
            HttpsURLConnection c=(HttpsURLConnection)uri.toURL().openConnection();c.setInstanceFollowRedirects(false);c.setUseCaches(false);
            c.setConnectTimeout(6500);c.setReadTimeout(8000);c.setRequestMethod(method);c.setRequestProperty("Accept","video/mp4");c.setRequestProperty("Cache-Control","no-store");
            for(Map.Entry<String,List<String>> e:cookies.get(uri,Collections.emptyMap()).entrySet())for(String value:e.getValue())c.addRequestProperty(e.getKey(),value);
            return c;
        }
        private boolean videoMime(HttpsURLConnection c){String mime=c.getContentType();return mime!=null&&"video/mp4".equalsIgnoreCase(mime.split(";")[0].trim());}
        @Override public long videoSize(String path)throws Exception{
            HttpsURLConnection c=videoConnection(path,"HEAD");try{
                if(c.getResponseCode()!=200||!videoMime(c))throw new IOException("Video unavailable.");
                long length=c.getContentLengthLong();if(length<1||length>8*1024*1024L)throw new IOException("Video unavailable.");return length;
            }finally{c.disconnect();}
        }
        @Override public byte[] videoRange(String path,long start,int count,long total)throws Exception{
            if(total<1||total>8*1024*1024L||start<0||start>=total||count<1||count>256*1024||count>total-start)throw new IOException("Invalid video range.");
            long end=start+count-1;HttpsURLConnection c=videoConnection(path,"GET");
            try{
                c.setRequestProperty("Range","bytes="+start+"-"+end);
                if(c.getResponseCode()!=206||!videoMime(c)||!String.format(Locale.ROOT,"bytes %d-%d/%d",start,end,total).equals(c.getHeaderField("Content-Range"))||c.getContentLengthLong()!=count)
                    throw new IOException("Video range unavailable.");
                byte[] out=new byte[count];try(InputStream in=c.getInputStream()){
                    int pos=0;while(pos<count){int n=in.read(out,pos,count-pos);if(n<0)throw new IOException("Incomplete video range.");pos+=n;}
                    if(in.read()!=-1)throw new IOException("Invalid video range length.");
                }return out;
            }finally{c.disconnect();}
        }
        @Override public synchronized void clear() { restore();String token=sessionToken();cookies.getCookieStore().removeAll();vault.clearIfMatching(token); }
    }
    private final Transport transport;
    private String csrf;
    private final java.util.concurrent.atomic.AtomicLong sessionEpoch=new java.util.concurrent.atomic.AtomicLong();
    long sessionVersion(){return sessionEpoch.get();}
    private void requireSession(long expected)throws Failure{
        if(sessionVersion()!=expected)throw new Failure(401,"Sign in again before continuing.");
    }
    GiverApi(Context context) { this(new HttpsTransport(new SessionVault(context.getApplicationContext()))); }
    boolean mayRestoreSession(){return transport.mayRestoreSession();}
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
    byte[] postPhoto(String id)throws Exception{
        if(!Contract.validId(id))return null;
        return transport.postPhoto("/api/media/"+Contract.id(id));
    }
    byte[] communityGIFBytes(String id,String postId,long expected)throws Exception{
        if(!Contract.validId(id)||!Contract.validId(postId)||sessionVersion()!=expected)return null;
        byte[] result=transport.communityGIFBytes(id,postId);
        return sessionVersion()==expected?result:null;
    }
    JSONObject uploadPrivateGIF(byte[] gif,boolean rights,long expected)throws Exception{
        requireSession(expected);
        if(!rights||!CommunityGIF.originalHeader(gif)||gif.length>CommunityGIF.MAX_ORIGINAL)throw new Failure(400,"Choose an original GIF up to 4 MiB and confirm sharing rights.");
        if(csrf==null)me();if(csrf==null||csrf.isEmpty())throw new Failure(401,"Sign in to continue.");
        try{
            requireSession(expected);
            JSONObject result=transport.uploadPrivateGIF(gif,csrf);
            requireSession(expected);
            if(!Contract.validId(result.optString("id"))||!"pending".equals(result.optString("reviewStatus")))throw new IOException("Invalid GIF upload response.");
            return result;
        }catch(Failure failure){if(failure.status==401&&sessionVersion()==expected)clear();throw failure;}
    }
    JSONObject uploadPostPhoto(byte[] image)throws Exception{
        if(image==null||image.length==0||image.length>4*1024*1024)throw new Failure(400,"Choose a photo under 4 MB.");
        if(csrf==null)me();if(csrf==null||csrf.isEmpty())throw new Failure(401,"Sign in to continue.");
        try{
            JSONObject result=transport.uploadPostPhoto(image,csrf);
            if(!Contract.validId(result.optString("id"))||!result.optBoolean("metadataStripped",false))throw new IOException("Invalid photo upload response.");
            return result;
        }catch(Failure failure){if(failure.status==401)clear();throw failure;}
    }
    private static org.json.JSONArray validPhotoIds(java.util.List<String> ids)throws Failure{
        org.json.JSONArray photos=new org.json.JSONArray();
        if(ids==null)return photos;
        if(ids.size()>4)throw new Failure(400,"Choose up to four photos.");
        java.util.HashSet<String> seen=new java.util.HashSet<>();
        for(String id:ids){if(!Contract.validId(id)||!seen.add(id))throw new Failure(400,"Invalid photo reference.");photos.put(id);}
        return photos;
    }
    JSONObject uploadPostVideo(byte[] clip)throws Exception{
        if(clip==null||clip.length==0||clip.length>20*1024*1024)throw new Failure(413,"Videos must be 20 MB or smaller.");
        if(csrf==null)me();if(csrf==null||csrf.isEmpty())throw new Failure(401,"Sign in to continue.");
        try{JSONObject result=transport.uploadPostVideo(clip,csrf);
            if(!Contract.validId(result.optString("id"))||!"video".equals(result.optString("mediaKind")))throw new IOException("Invalid video upload response.");
            return result;
        }catch(Failure failure){if(failure.status==401)clear();throw failure;}
    }
    long videoSize(String id)throws Exception{
        if(!Contract.validId(id))throw new IllegalArgumentException("Invalid video reference.");
        long total=transport.videoSize("/api/media/"+Contract.id(id));
        if(total<1||total>8*1024*1024L)throw new IOException("Invalid video size.");return total;
    }
    byte[] videoRange(String id,long start,int count,long total)throws Exception{
        if(!Contract.validId(id)||total<1||total>8*1024*1024L||start<0||start>=total||count<1||count>256*1024||count>total-start)
            throw new IllegalArgumentException("Invalid video range.");
        byte[] result=transport.videoRange("/api/media/"+Contract.id(id),start,count,total);
        if(result==null||result.length!=count)throw new IOException("Incomplete video range.");return result;
    }
    JSONObject write(String path, JSONObject body) throws Exception { return request("POST", path, body, true); }
    // Recheck account and staff entitlement on the very request that opens an alert.
    // Malformed/absent receipts never send a write; never substitute a bulk receipt.
    JSONObject openAlertReceipt(JSONObject item,String member,long expected)throws Exception{
        if(!Contract.validId(member)||sessionVersion()!=expected)return json("allowed",false);
        JSONObject fresh=me();
        if(sessionVersion()!=expected||!member.equals(fresh.optString("id")))return json("allowed",false);
        if(!Contract.normalAccess(fresh)||!AlertReceiptPolicy.canOpen(item,fresh))return json("allowed",false,"viewer",fresh);
        String receipt=AlertReceiptPolicy.readToken(item);
        if(receipt!=null){
            if(sessionVersion()!=expected)return json("allowed",false);
            final String token=csrf;
            if(token==null||token.isEmpty())return json("allowed",false);
            try{transport.request("POST","/api/notifications?followers=1&radar=1&moderation=1",json("readToken",receipt),token);}
            catch(Failure failure){
                if(sessionVersion()!=expected)return json("allowed",false);
                if(failure.status==401){clear();throw failure;}
                if(failure.status==403)throw failure;
            }
            catch(Exception ignored){/* Read failure does not make a permitted destination unusable. */}
        }
        if(sessionVersion()!=expected)return json("allowed",false);
        return json("allowed",true,"viewer",fresh);
    }
    JSONObject me() throws Exception {
        JSONObject result = get("/api/me");
        JSONObject member = result.optJSONObject("user");
        if (member == null) { clear(); throw new Failure(401,"Sign in to continue."); }
        csrf = result.optString("csrf",null);
        if (csrf == null || csrf.isEmpty()) throw new IOException("Could not verify the session. Try again.");
        return member;
    }
    JSONObject login(String handle, String password) throws Exception {
        clear();
        request("POST","/api/auth/login",json("login",handle.trim(),"password",password),false);
        return me();
    }
    JSONObject updateProfile(String displayName,String bio,String location) throws Exception {
        String name=displayName.trim();
        if(name.length()<2||name.length()>50)throw new Failure(400,"Use a display name of 2 to 50 characters.");
        if(bio.length()>160)throw new Failure(400,"Use a bio of 160 characters or fewer.");
        if(location.length()>40||(!location.isEmpty()&&!location.matches("[\\p{L}\\p{N}][\\p{L}\\p{N} .,'’-]{0,39}")))throw new Failure(400,"Use a short city, region, or country name.");
        JSONObject result=request("PATCH","/api/me",json("displayName",name,"bio",bio,"location",location),true);
        if(!result.optBoolean("ok",false))throw new IOException("Invalid profile update response.");
        return result;
    }
    static boolean policy(String value){return "everyone".equals(value)||"following".equals(value)||"mentioned".equals(value);}
    static boolean dmPolicy(String value){return "everyone".equals(value)||"following".equals(value)||"off".equals(value);}
    JSONObject updatePrivacy(String visibility,boolean hideLists,boolean indexable,String mention,String reply,String dm)throws Exception{
        if(!("public".equals(visibility)||"approved".equals(visibility))||!policy(mention)||!policy(reply)||!dmPolicy(dm))throw new Failure(400,"Invalid privacy settings.");
        JSONObject result=request("PATCH","/api/me",json("visibility",visibility,"hideFollowLists",hideLists,"searchIndexable",indexable,"mentionPolicy",mention,"replyPolicy",reply,"dmPolicy",dm),true);
        if(!result.optBoolean("ok"))throw new IOException("Invalid privacy response.");return result;
    }
    JSONObject followRequests()throws Exception{return get("/api/requests");}
    JSONObject decideFollowRequest(String handle,boolean approve)throws Exception{return write("/api/users/"+Contract.handle(handle)+"/relate",json("action",approve?"approve":"deny"));}
    JSONObject keywords()throws Exception{return get("/api/keywords");}
    JSONObject muteKeyword(String phrase)throws Exception{
        if(phrase==null||phrase.trim().length()<2||phrase.length()>40)throw new Failure(400,"Enter a word or phrase of 2 to 40 characters.");
        return write("/api/keywords",json("phrase",phrase.trim()));
    }
    JSONObject unmuteKeyword(String id)throws Exception{return request("DELETE","/api/keywords?id="+Contract.id(id),new JSONObject(),true);}
    JSONObject uploadAvatar(byte[] photo) throws Exception {
        if(photo==null||photo.length==0||photo.length>4*1024*1024)throw new Failure(400,"Choose a photo no larger than 4 MB.");
        if(csrf==null)me();
        if(csrf==null||csrf.isEmpty())throw new Failure(401,"Sign in to continue.");
        try {
            JSONObject result=transport.uploadAvatar(photo,csrf);
            if(!Contract.validId(result.optString("avatarId"))||!result.optBoolean("metadataStripped",false))throw new IOException("Invalid photo response.");
            return result;
        }catch(Failure failure){if(failure.status==401)clear();throw failure;}
    }
    JSONObject removeAvatar()throws Exception {
        JSONObject result=request("DELETE","/api/me/avatar",new JSONObject(),true);
        if(!result.optBoolean("ok",false)||!result.has("avatarId")||!result.isNull("avatarId"))throw new IOException("Invalid photo removal response.");
        return result;
    }
    String convertShare(SocialVideo video,boolean consent) throws Exception {
        // The only converter call site is the author's explicit draft consent control.
        if(!consent||video==null||!video.shortLink||(!"Facebook".equals(video.provider)&&!video.isTikTok()))
            throw new Failure(400,"Explicit consent to convert this sharing link is required.");
        JSONObject result=write("/api/share/convert",json("url",video.url,"consent",true));
        return result.isNull("url")?null:ComposeShareLinks.validConvertedUrl(result.optString("url"),video.provider);
    }
    static final class RepairPreview {
        final String url,ticket;
        RepairPreview(String url,String ticket){this.url=url;this.ticket=ticket;}
    }
    RepairPreview previewLinkRepair(String postId,boolean consent)throws Exception {
        if(!consent)throw new Failure(400,"Explicit consent to check this hidden link is required.");
        JSONObject result=write("/api/posts/"+Contract.id(postId)+"/repair-link",json("action","preview","consent",true));
        String url=result.optString("url",""),ticket=result.optString("ticket","");
        // No raw stored link or arbitrary provider HTML. Only exact direct Facebook/TikTok canonical URLs.
        if((ComposeShareLinks.validConvertedUrl(url,"Facebook")==null&&ComposeShareLinks.validConvertedUrl(url,"TikTok")==null)||
            !ticket.matches("[A-Za-z0-9_-]{43}"))throw new IOException("Invalid link repair preview.");
        return new RepairPreview(url,ticket);
    }
    JSONObject confirmLinkRepair(String postId,String ticket)throws Exception {
        if(ticket==null||!ticket.matches("[A-Za-z0-9_-]{43}"))throw new Failure(400,"A valid repair confirmation is required.");
        JSONObject result=write("/api/posts/"+Contract.id(postId)+"/repair-link",json("action","confirm","ticket",ticket));
        JSONObject post=result.optJSONObject("post");
        if(!Contract.visiblePost(post)||!postId.equals(post.optString("id")))throw new IOException("Repair outcome could not be confirmed.");
        return post;
    }

    private String safePublicBody(String body)throws Failure {
        if(body.length()>2000)throw new Failure(400,"Posts can be up to 2,000 characters.");
        ComposeShareLinks.Inspection checked=ComposeShareLinks.inspect(body);
        if(checked.blocked)throw new Failure(422,ComposeShareLinks.WARNING);
        if(checked.text.length()>2000)throw new Failure(400,"Posts can be up to 2,000 characters.");
        return checked.text;
    }
    JSONObject profile(String handle) throws Exception { return get("/api/users/"+Contract.handle(handle)+"?tab=posts"); }
    JSONObject thread(String id) throws Exception { return get("/api/posts/"+Contract.id(id)); }
    JSONObject feed(String tab, boolean canada) throws Exception {
        if (!tab.equals("latest") && !tab.equals("following")) throw new IllegalArgumentException("Invalid feed.");
        return get("/api/feed?tab="+tab+(canada?"&scope=canada":""));
    }
    JSONObject publish(String body, String reply, String quote) throws Exception {
        return publish(body,reply,quote,false);
    }
    JSONObject publish(String body,String reply,String quote,boolean confirmPii)throws Exception{return publish(body,reply,quote,confirmPii,null);}
    JSONObject publish(String body,String reply,String quote,boolean confirmPii,java.util.List<String> ids)throws Exception{return publish(body,reply,quote,confirmPii,ids,null);}
    JSONObject publish(String body,String reply,String quote,boolean confirmPii,java.util.List<String> ids,String videoId)throws Exception{return publish(body,reply,quote,confirmPii,ids,videoId,null);}
    JSONObject publish(String body,String reply,String quote,boolean confirmPii,java.util.List<String> ids,String videoId,String gifId)throws Exception{
        JSONObject payload=json("body",safePublicBody(body),"confirmPii",confirmPii);
        org.json.JSONArray photos=validPhotoIds(ids);if(photos.length()>0)payload.put("photoIds",photos);
        if(videoId!=null){if(photos.length()>0||!Contract.validId(videoId))throw new Failure(400,"Choose one video or up to four photos.");payload.put("mediaId",videoId);}
        if(gifId!=null){if(photos.length()>0||videoId!=null||!Contract.validId(gifId))throw new Failure(400,"Choose one GIF with no other attachments.");payload.put("communityGifId",gifId);}
        if (reply != null) payload.put("replyToId",Contract.id(reply));
        if (quote != null) payload.put("quoteOfId",Contract.id(quote));
        return write("/api/posts",payload);
    }
    private String cabinPath(String cabin) {
        if(!DiscoveryLinks.cabinId(cabin))throw new IllegalArgumentException("Invalid Cabin.");
        return "/api/cabins/"+cabin;
    }
    JSONObject cabins()throws Exception{return get("/api/cabins");}
    JSONObject cabin(String cabin)throws Exception{return get(cabinPath(cabin));}
    JSONObject membership(String cabin,boolean join)throws Exception{
        return request(join?"POST":"DELETE",cabinPath(cabin),new JSONObject(),true);
    }
    JSONObject publishCabin(String cabin,String body)throws Exception{return publishCabin(cabin,body,false);}
    JSONObject publishCabin(String cabin,String body,boolean confirmPii)throws Exception{return publishCabin(cabin,body,confirmPii,null);}
    JSONObject publishCabin(String cabin,String body,boolean confirmPii,java.util.List<String> ids)throws Exception{return publishCabin(cabin,body,confirmPii,ids,null);}
    JSONObject publishCabin(String cabin,String body,boolean confirmPii,java.util.List<String> ids,String videoId)throws Exception{return publishCabin(cabin,body,confirmPii,ids,videoId,null);}
    JSONObject publishCabin(String cabin,String body,boolean confirmPii,java.util.List<String> ids,String videoId,String gifId)throws Exception{
        JSONObject payload=json("body",safePublicBody(body),"confirmPii",confirmPii);
        org.json.JSONArray photos=validPhotoIds(ids);if(photos.length()>0)payload.put("photoIds",photos);
        if(videoId!=null){if(photos.length()>0||!Contract.validId(videoId))throw new Failure(400,"Choose one video or up to four photos.");payload.put("mediaId",videoId);}
        if(gifId!=null){if(photos.length()>0||videoId!=null||!Contract.validId(gifId))throw new Failure(400,"Choose one GIF with no other attachments.");payload.put("communityGifId",gifId);}
        return write(cabinPath(cabin)+"/posts",payload);
    }
    JSONObject news(String region)throws Exception{
        if(!"canada".equals(region)&&!"world".equals(region))throw new IllegalArgumentException("Invalid news region.");
        return get("/api/news?region="+region);
    }
    JSONObject jukebox()throws Exception{return get("/api/jukebox");}
    int jukeboxPresence(String tabId,long sequence,String action)throws Exception{
        if(tabId==null||!tabId.matches("[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")||sequence<1||sequence>9_007_199_254_740_991L||!("heartbeat".equals(action)||"leave".equals(action)))throw new IllegalArgumentException("Invalid presence signal");
        JSONObject r=write("/api/jukebox/presence",json("tabId",tabId,"sequence",sequence,"action",action));Object count=r.opt("activeCount");if(!(count instanceof Number))throw new IOException("Room count unavailable");double n=((Number)count).doubleValue();if(n<0||n>1_000_000||n!=Math.floor(n))throw new IOException("Room count unavailable");return (int)n;
    }
    JSONObject queueSong(String title,String artist,String link,String comment)throws Exception{
        if(title==null||title.trim().isEmpty()||title.length()>100||artist==null||artist.trim().isEmpty()||artist.length()>100||comment==null||comment.length()>500)
            throw new Failure(400,"Enter a title, artist and supported HTTPS track link.");
        String cleanLink=safePublicBody(link);
        DiscoveryLinks.Music music=DiscoveryLinks.music(cleanLink);
        if(music==null)throw new Failure(400,"Enter a supported HTTPS track link.");
        return write("/api/jukebox",json("title",safePublicBody(title),"artist",safePublicBody(artist),"link",music.url,"comment",safePublicBody(comment)));
    }
    JSONObject react(String id, String action, String reaction) throws Exception {
        if(!java.util.Arrays.asList("reaction","boost","bookmark").contains(action)||("reaction".equals(action)&&reaction!=null&&!java.util.Arrays.asList("like","love","laugh","wow","sad","cheer","angry","skull").contains(reaction)))throw new Failure(400,"Unknown reaction.");
        return write("/api/posts/"+Contract.id(id)+"/react",json("action",action,"reaction",reaction==null?JSONObject.NULL:reaction));
    }
    JSONObject editPost(String id,String body,String expectedEditedAt,boolean confirmPii) throws Exception {
        JSONObject response=write("/api/posts/"+Contract.id(id),json("body",safePublicBody(body),"expectedEditedAt",expectedEditedAt==null?JSONObject.NULL:expectedEditedAt,"confirmPii",confirmPii));
        JSONObject updated=response.optJSONObject("post");
        if(updated==null||!id.equals(updated.optString("id")))throw new IOException("Invalid edit response.");
        return updated;
    }
    void deletePost(String id) throws Exception {
        request("DELETE","/api/posts/"+Contract.id(id),new JSONObject(),true);
    }
    void deleteAccount(String ownerId,String password,boolean confirmed) throws Exception {
        if(!confirmed||password==null||password.isEmpty()||password.length()>128)throw new Failure(400,"Enter your current password and confirm permanent deletion.");
        JSONObject current=me();if(current==null||!ownerId.equals(current.optString("id")))throw new Failure(403,"Your account changed. Sign in again.");
        JSONObject reply=request("DELETE","/api/account",json("password",password,"confirmed",true),true);
        if(!reply.optBoolean("ok"))throw new IOException("Invalid account deletion response.");
        clear();
    }
    void reportCommunityGIF(String gifId,String postId,String category)throws Exception{
        write("/api/reports",json("targetType","community_gif","gifId",Contract.id(gifId),"postId",Contract.id(postId),"category",category));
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
    void logout() throws Exception { try{write("/api/auth/logout",new JSONObject());}finally{clear();} }
    void clear() { sessionEpoch.incrementAndGet();csrf=null; transport.clear(); }
    static String query(String value) throws UnsupportedEncodingException {
        return URLEncoder.encode(value,"UTF-8");
    }
    static JSONObject json(Object... pairs) throws JSONException {
        JSONObject o=new JSONObject();
        for(int i=0;i<pairs.length;i+=2) o.put((String)pairs[i],pairs[i+1]);
        return o;
    }
}
