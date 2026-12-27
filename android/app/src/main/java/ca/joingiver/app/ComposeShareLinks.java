package ca.joingiver.app;

import java.io.UnsupportedEncodingException;
import java.net.URI;
import java.net.URLDecoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Mirror the public-link guard locally. Pure text processing: never follows or fetches a URL. */
final class ComposeShareLinks {
    static final String WARNING="This sharing link may reveal your social profile or private access details. Use the direct public video, Reel or page address instead, without a personalized share token. Giv’er removes known link tracking, but cannot hide the original creator or personal information in external media.";
    static final String PLACEHOLDER="[Link hidden to protect personal information. Ask for a direct public link.]";
    static final String FAILURE="This link could not be verified as public. Use the direct public video, Reel or page address instead.";
    static final String CONSENT="Convert this link privately before posting. Giv’er will send the shortened URL to its provider to check the public destination (not your Giv’er credentials or post). Only the verified direct URL replaces it. The original creator or information inside the media may still be visible.";
    static final String READY="Direct public link ready. Review it before posting.";
    private static final String SPACE="\\s\\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF";
    private static final Pattern LINK=Pattern.compile("(?:https?://|//|www\\.|(?:[a-z0-9-]+\\.)+[a-z]{2,63}(?=[/?#%]))[^"+SPACE+"<>\"'“”‘’\\\\]+",Pattern.CASE_INSENSITIVE);
    private static final Pattern PRECEDING=Pattern.compile("[\\p{L}\\p{N}\\p{M}_@./:+%=-]");
    private static final Pattern OPAQUE=Pattern.compile("(?:^|[^a-z0-9._-])(?:https?://|//)?(?:(?:[a-z0-9-]+\\.)*(?:facebook\\.com|fb\\.com)\\.?(?::\\d+)?/share(?:/|\\.php|[?#]|$)|(?:[a-z0-9-]+\\.)*fb\\.watch\\.?(?::\\d+)?/|(?:[a-z0-9-]+\\.)*(?:instagram\\.com|instagr\\.am)\\.?(?::\\d+)?/(?:share|s)(?:/|\\.php|[?#]|$)|(?:[a-z0-9-]+\\.)*ig\\.me\\.?(?::\\d+)?/|(?:vm|vt)\\.tiktok\\.com\\.?(?::\\d+)?/|(?:[a-z0-9-]+\\.)*tiktok\\.com\\.?(?::\\d+)?/(?:t|share)(?:/|\\.php|[?#]|$))",Pattern.CASE_INSENSITIVE);
    private static Set<String> set(String... terms){return new HashSet<>(Arrays.asList(terms));}
    private static final Set<String> GLOBAL_TRACKING=set("fbclid","gclid","dclid","msclkid","mc_cid","mc_eid","yclid");
    private static final Set<String> FB_TRACKING=set("mibextid","rdid","share_url","sfnsn","fs","ref","refsrc","referrer","refid","_rdr","__cft__","__tn__","acontext","eav","paipv","wtsid","extid","hc_ref","fref");
    private static final Set<String> IG_TRACKING=set("igsh","igshid","igsi","stkn","avpt");
    private static final Set<String> TT_TRACKING=set("_t","_r","tt_from","sender_device","sender_web_id","share_iid","share_app_id","is_from_webapp","social_share_type","checksum","enable_checksum","u_code");
    private static final Set<String> SENSITIVE=set("access_token","id_token","refresh_token","session_token","auth_token","api_key","apikey","x-amz-signature","x-amz-credential","x-goog-signature","x-goog-credential");
    private static final Set<String> AMBIGUOUS=set("sig","signature","token","auth","key");
    private static final Set<String> PERSONAL=set("email","e-mail","email_address","phone","phone_number","first_name","last_name","full_name","street_address","ssn","sin");
    private static final Set<String> CANONICAL_HOST=set("facebook.com","www.facebook.com","m.facebook.com","instagram.com","www.instagram.com","tiktok.com","www.tiktok.com");
    private ComposeShareLinks(){}
    static final class Candidate {
        final int index;
        final String raw;
        final SocialVideo video;
        Candidate(int index,String raw,SocialVideo video){this.index=index;this.raw=raw;this.video=video;}
        String converted(String input,String url){
            String safe=validConvertedUrl(url,video.provider);
            if(safe==null||input==null||index<0||index+raw.length()>input.length()||!input.regionMatches(index,raw,0,raw.length()))return null;
            return input.substring(0,index)+safe+input.substring(index+raw.length());
        }
    }
    static final class Inspection {
        final String text;
        final boolean blocked;
        final Candidate candidate;
        Inspection(String text,boolean blocked,Candidate candidate){this.text=text;this.blocked=blocked;this.candidate=candidate;}
    }
    private static boolean beginsHttps(String s){return s.regionMatches(true,0,"https://",0,8);}
    private static boolean beginsHttp(String s){return s.regionMatches(true,0,"http://",0,7)||beginsHttps(s);}
    private static boolean nested(String body,int index){
        return index>0&&PRECEDING.matcher(new String(Character.toChars(body.codePointBefore(index)))).matches();
    }
    static Candidate convertible(String body,int index,String raw){
        if(raw.length()>2048||!beginsHttps(raw)||nested(body,index))return null;
        SocialVideo video=SocialVideo.parse(raw);
        return video!=null&&video.shortLink&&("Facebook".equals(video.provider)||video.isTikTok())?new Candidate(index,raw,video):null;
    }
    static String validConvertedUrl(String value,String provider){
        if(!"Facebook".equals(provider)&&!"TikTok".equals(provider))return null;
        SocialVideo video=SocialVideo.resolved(provider,value);
        return video!=null&&video.url.equals(value)?video.url:null;
    }
    private static String decoded(String value,boolean form){
        try{return URLDecoder.decode(form?value:value.replace("+","%2B"),"UTF-8");}
        catch(UnsupportedEncodingException impossible){throw new AssertionError(impossible);}
    }
    private static String decode(String value){
        if(value==null)return "";
        for(int i=0;i<2;i++){
            try{String next=decoded(value,false);if(next.equals(value))break;value=next;}
            catch(IllegalArgumentException bad){break;}
        }
        return value;
    }
    private static boolean opaque(String value){return OPAQUE.matcher(decode(value)).find();}
    private static int suffixStart(String token){
        int end=token.length();
        while(end>0){
            char ch=token.charAt(end-1),open=ch==')'?'(':ch==']'?'[':ch=='}'?'{':0;
            if(open!=0){
                int balance=0;
                for(int i=0;i<end;i++){char c=token.charAt(i);if(c==open)balance++;if(c==ch)balance--;}
                if(balance>=0)break;
            }else if(".,!?;:…".indexOf(ch)<0)break;
            end--;
        }
        return end;
    }
    private static URI direct(String raw){
        try{return URI.create(beginsHttp(raw)?raw:raw.startsWith("//")?"https:"+raw:"https://"+raw);}
        catch(IllegalArgumentException e){return null;}
    }
    private static boolean belongs(String host,String domain){return host.equals(domain)||host.endsWith("."+domain);}
    private static boolean opaquePath(String host,String path){
        if(belongs(host,"fb.watch")||belongs(host,"ig.me")||host.equals("vm.tiktok.com")||host.equals("vt.tiktok.com"))return true;
        if(belongs(host,"facebook.com")||belongs(host,"fb.com"))return path.matches("(?i)/share(?:/.*|\\.php.*|$)");
        if(belongs(host,"instagram.com")||belongs(host,"instagr.am"))return path.matches("(?i)/(?:share|s)(?:/.*|\\.php.*|$)");
        if(belongs(host,"tiktok.com"))return path.matches("(?i)/(?:t|share)(?:/.*|\\.php.*|$)");
        return false;
    }
    private static boolean tracking(String key,String host){
        if(key.matches("utm_[a-z0-9_]+")||GLOBAL_TRACKING.contains(key))return true;
        if((belongs(host,"facebook.com")||belongs(host,"fb.com"))&&FB_TRACKING.contains(key))return true;
        if((belongs(host,"instagram.com")||belongs(host,"instagr.am"))&&IG_TRACKING.contains(key))return true;
        if(belongs(host,"tiktok.com")&&TT_TRACKING.contains(key))return true;
        return (belongs(host,"youtube.com")||belongs(host,"youtu.be")||belongs(host,"spotify.com"))&&key.equals("si");
    }
    private static final class TokenResult {
        final boolean blocked;
        final String value;
        TokenResult(boolean blocked,String value){this.blocked=blocked;this.value=value;}
    }
    private static TokenResult hide(){return new TokenResult(true,PLACEHOLDER);}
    private static TokenResult keep(String value){return new TokenResult(false,value);}
    private static TokenResult protect(String raw){
        URI u=direct(raw);if(u==null||u.getRawAuthority()==null)return opaque(raw)?hide():keep(raw);
        String host=u.getHost()==null?"":u.getHost().toLowerCase(Locale.ROOT).replaceFirst("\\.$","");
        if(u.getRawUserInfo()!=null||u.getRawAuthority().contains("@")||opaquePath(host,decode(u.getRawPath())))return hide();
        boolean signed=false,hasTracking=false;ArrayList<String> retained=new ArrayList<>();
        try{
            if(u.getRawQuery()!=null)for(String part:u.getRawQuery().split("&",-1)){
                String[] bits=part.split("=",2);
                String key=decoded(bits[0],true).toLowerCase(Locale.ROOT),value=decoded(bits.length>1?bits[1]:"",true);
                if(!value.isEmpty()&&(SENSITIVE.contains(key)||PERSONAL.contains(key)))return hide();
                if(!value.isEmpty()&&AMBIGUOUS.contains(key))signed=true;
                if(tracking(key,host))hasTracking=true;else retained.add(part);
            }
        }catch(IllegalArgumentException malformed){return opaque(raw)?hide():keep(raw);}
        if(signed)return hasTracking||opaque(raw)?hide():keep(raw);
        // Direct provider identifiers remain intact; known share tracking is stripped without contacting them.
        if(u.getPort()==-1&&CANONICAL_HOST.contains(host)){
            String direct="https://"+host+(u.getRawPath()==null?"":u.getRawPath())+(u.getRawQuery()==null?"":"?"+u.getRawQuery())+(u.getRawFragment()==null?"":"#"+u.getRawFragment());
            SocialVideo video=SocialVideo.parse(direct);
            if(video!=null&&!video.shortLink)return keep(video.url);
        }
        String stripped=u.getScheme()+"://"+u.getRawAuthority()+(u.getRawPath()==null?"":u.getRawPath())+
            (retained.isEmpty()?"":"?"+String.join("&",retained))+(u.getRawFragment()==null?"":"#"+u.getRawFragment());
        if(opaque(stripped))return hide();
        return keep(hasTracking?stripped:raw);
    }
    static Inspection inspect(String body){
        if(body==null)return new Inspection("",false,null);
        Matcher matcher=LINK.matcher(body);StringBuilder clean=new StringBuilder();int previous=0;
        boolean blocked=false;Candidate candidate=null;
        while(matcher.find()){
            String token=matcher.group();
            if(!beginsHttp(token)&&nested(body,matcher.start()))continue;
            int suffix=suffixStart(token);String raw=token.substring(0,suffix);
            TokenResult result=protect(raw);
            clean.append(body,previous,matcher.start()).append(result.value).append(token.substring(suffix));
            previous=matcher.end();
            if(result.blocked){blocked=true;if(candidate==null)candidate=convertible(body,matcher.start(),raw);}
        }
        clean.append(body,previous,body.length());return new Inspection(clean.toString(),blocked,candidate);
    }
}
