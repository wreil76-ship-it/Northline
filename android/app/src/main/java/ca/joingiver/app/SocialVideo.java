package ca.joingiver.app;

import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.io.UnsupportedEncodingException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Pure, allowlisted parser matching Giv'er's public social-video web contract. */
final class SocialVideo {
    private static final Pattern LINK=Pattern.compile("https://[^\\s\\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF<>\"'“”‘’\\\\]+",Pattern.CASE_INSENSITIVE);
    private static final Pattern PRECEDING=Pattern.compile("[\\p{L}\\p{N}\\p{M}_@./:+%=-]");
    private static final Pattern NUMBER=Pattern.compile("[0-9]{1,24}");
    final String provider,url,frame;
    final boolean vertical,shortLink,post;
    private SocialVideo(String provider,String url,String frame,boolean vertical,boolean shortLink,boolean post){
        this.provider=provider;this.url=url;this.frame=frame;this.vertical=vertical;this.shortLink=shortLink;this.post=post;
    }
    private static String encoded(String value){try{return URLEncoder.encode(value,"UTF-8");}catch(UnsupportedEncodingException impossible){throw new AssertionError(impossible);}}
    private static String decoded(String value){try{return URLDecoder.decode(value,"UTF-8");}catch(UnsupportedEncodingException impossible){throw new AssertionError(impossible);}}
    private static boolean facebook(String host){return host.equals("facebook.com")||host.equals("www.facebook.com")||host.equals("m.facebook.com");}
    private static boolean tiktok(String host){return host.equals("tiktok.com")||host.equals("www.tiktok.com");}
    private static boolean instagram(String host){return host.equals("instagram.com")||host.equals("www.instagram.com");}
    private static Matcher match(String path,String pattern){Matcher m=Pattern.compile(pattern).matcher(path);return m.matches()?m:null;}
    static List<String> values(URI uri,String key){
        List<String> result=new ArrayList<>();String query=uri.getRawQuery();if(query==null)return result;
        for(String item:query.split("&",-1)){
            String[] parts=item.split("=",2);
            if(decoded(parts[0]).equals(key))result.add(decoded(parts.length==2?parts[1]:""));
        }
        return result;
    }
    private static String number(URI uri,String key){List<String> v=values(uri,key);return v.size()==1&&NUMBER.matcher(v.get(0)).matches()?v.get(0):null;}
    static SocialVideo parse(String raw){
        if(raw==null||raw.length()>2200)return null;
        try{
            URI source=URI.create(raw.replaceFirst("[.,!?;:…\\])}]+$",""));
            String host=source.getHost();
            if(!"https".equalsIgnoreCase(source.getScheme())||host==null||source.getRawUserInfo()!=null||source.getPort()!=-1)return null;
            host=host.toLowerCase(Locale.ROOT);String path=source.getRawPath();
            Matcher share=facebook(host)?match(path,"/share/(v|r)/([A-Za-z0-9_-]{4,80})/?"):null;
            Matcher watch=host.equals("fb.watch")?match(path,"/([A-Za-z0-9_-]{4,80})/?"):null;
            if(share!=null||watch!=null){
                String url=share!=null?"https://www.facebook.com/share/"+share.group(1)+"/"+share.group(2)+"/":"https://fb.watch/"+watch.group(1)+"/";
                return new SocialVideo("Facebook",url,"",share!=null&&"r".equals(share.group(1)),true,false);
            }
            if(facebook(host)){
                if(path.equals("/story.php")){
                    String story=number(source,"story_fbid"),owner=number(source,"id");if(story==null||owner==null)return null;
                    String url="https://www.facebook.com/story.php?story_fbid="+story+"&id="+owner;
                    return new SocialVideo("Facebook",url,"https://www.facebook.com/plugins/post.php?href="+encoded(url)+"&width=500&height=500",true,false,true);
                }
                Matcher reel=match(path,"/reel/([0-9]{1,24})/?"),video=match(path,"/(?:[A-Za-z0-9._-]{1,100}/)?videos/([0-9]{1,24})/?");
                String id=reel!=null?reel.group(1):video!=null?video.group(1):path.matches("/(?:watch/?|video\\.php)")?number(source,"v"):null;
                if(id==null)return null;
                String url=reel!=null?"https://www.facebook.com/reel/"+id+"/":"https://www.facebook.com/video.php?v="+id;
                return new SocialVideo("Facebook",url,"https://www.facebook.com/plugins/video.php?href="+encoded(url)+"&show_text=false&autoplay=false&allowfullscreen=true",reel!=null,false,false);
            }
            if(tiktok(host)){
                Matcher direct=match(path,"/@([A-Za-z0-9._]{1,24})/video/([0-9]{1,24})/?");
                if(direct!=null){
                    String url="https://www.tiktok.com/@"+direct.group(1)+"/video/"+direct.group(2);
                    return new SocialVideo("TikTok",url,"https://www.tiktok.com/player/v1/"+direct.group(2)+"?autoplay=0&controls=1&description=1&music_info=1",true,false,false);
                }
            }
            Matcher ttShort=tiktok(host)?match(path,"/t/([A-Za-z0-9_-]{4,80})/?"):
                (host.equals("vm.tiktok.com")||host.equals("vt.tiktok.com"))?match(path,"/([A-Za-z0-9_-]{4,80})/?"):null;
            if(ttShort!=null){
                String url=tiktok(host)?"https://www.tiktok.com/t/"+ttShort.group(1)+"/":"https://"+host+"/"+ttShort.group(1)+"/";
                return new SocialVideo("TikTok",url,"",true,true,false);
            }
            if(instagram(host)){
                Matcher m=match(path,"/(p|reel)/([A-Za-z0-9_-]{3,40})/?");if(m==null)return null;
                String url="https://www.instagram.com/"+m.group(1)+"/"+m.group(2)+"/";
                return new SocialVideo("Instagram",url,url+"embed/",true,false,false);
            }
        }catch(IllegalArgumentException ignored){/* Unrecognized URL remains text. */}
        return null;
    }
    static SocialVideo first(String body){
        if(body==null)return null;
        Matcher links=LINK.matcher(body);
        while(links.find()){
            if(links.start()>0&&PRECEDING.matcher(new String(Character.toChars(body.codePointBefore(links.start())))).matches())continue;
            SocialVideo v=parse(links.group());if(v!=null)return v;
        }
        return null;
    }
    static SocialVideo resolved(String provider,String candidate){
        SocialVideo v=parse(candidate);return v!=null&&provider.equals(v.provider)&&!v.shortLink?v:null;
    }
    static SocialVideo resolvedFacebook(String candidate){return resolved("Facebook",candidate);}
    boolean isTikTok(){return "TikTok".equals(provider);}
    String kind(){return "Instagram".equals(provider)?"post":"video";}
    String automaticLabel(){return isTikTok()?"Always show TikTok videos":"Always show Facebook and Instagram videos";}
    String frame(boolean autoplay){return autoplay&&"Facebook".equals(provider)&&!post?frame.replace("autoplay=false","autoplay=true"):frame;}
}
