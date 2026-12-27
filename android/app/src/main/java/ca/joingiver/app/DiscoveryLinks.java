package ca.joingiver.app;

import java.net.URI;
import java.util.Locale;

/** Strict direct HTTPS links matching the server's currently supported news and music providers.
 * No network requests, player, audio download, credential sharing, or automatic navigation. */
final class DiscoveryLinks {
    private static URI https(String raw,int max) {
        try {
            if(raw==null||raw.length()>max)return null;
            URI u=new URI(raw.trim());
            if(!"https".equalsIgnoreCase(u.getScheme())||u.getHost()==null||u.getRawUserInfo()!=null||u.getPort()!=-1)return null;
            return u;
        }catch(Exception ignored){return null;}
    }
    static boolean cabinId(String value){return value!=null&&value.length()<=48&&value.matches("[a-z0-9]+(?:-[a-z0-9]+)*");}
    private static String param(URI uri,String key){
        String q=uri.getRawQuery();if(q==null)return "";
        String found=null;for(String item:q.split("&")){
            if(item.startsWith(key+"=")){if(found!=null)return "";found=item.substring(key.length()+1);}
        }return found==null?"":found;
    }
    static final class Music {
        final String url,provider;
        Music(String url,String provider){this.url=url;this.provider=provider;}
    }
    static Music music(String raw){
        URI u=https(raw,500);if(u==null)return null;
        String h=u.getHost().toLowerCase(Locale.ROOT),p=u.getRawPath(),v;
        if(p==null)return null;
        if(h.equals("youtu.be")&&p.matches("/[A-Za-z0-9_-]{11}/?"))
            return new Music("https://www.youtube.com/watch?v="+p.substring(1,12),"YouTube");
        if(h.matches("(www\\.|m\\.|music\\.)?youtube\\.com")&&p.equals("/watch")&&(v=param(u,"v")).matches("[A-Za-z0-9_-]{11}"))
            return new Music("https://www.youtube.com/watch?v="+v,"YouTube");
        if(h.equals("open.spotify.com")&&p.matches("/track/[A-Za-z0-9]{22}/?"))
            return new Music("https://open.spotify.com"+p.replaceFirst("/$",""),"Spotify");
        if(h.matches("(www\\.)?soundcloud\\.com")&&p.matches("/[A-Za-z0-9_-]{1,100}/[A-Za-z0-9_-]{1,100}/?"))
            return new Music("https://soundcloud.com"+p.replaceFirst("/$",""),"SoundCloud");
        if(h.matches("[a-z0-9-]+\\.bandcamp\\.com")&&p.matches("/track/[A-Za-z0-9_-]{1,100}/?"))
            return new Music("https://"+h+p.replaceFirst("/$",""),"Bandcamp");
        if(h.equals("music.apple.com")&&p.matches("/[a-z]{2}/(album|song)/[a-zA-Z0-9%._-]{1,150}/[0-9]{4,20}/?")){
            if(p.contains("/song/"))return new Music("https://music.apple.com"+p.replaceFirst("/$",""),"Apple Music");
            if((v=param(u,"i")).matches("[0-9]{4,20}"))return new Music("https://music.apple.com"+p.replaceFirst("/$","")+"?i="+v,"Apple Music");
        }
        return null;
    }
    static Music canonicalMusic(String raw,String provider){
        Music music=music(raw);
        return music!=null&&music.url.equals(raw)&&music.provider.equals(provider)?music:null;
    }
    static String news(String raw,String region){
        URI u=https(raw,1800);if(u==null||u.getRawQuery()!=null||u.getRawFragment()!=null)return null;
        String h=u.getHost().toLowerCase(Locale.ROOT).replaceFirst("^www\\.",""),p=u.getPath();
        if(p==null||p.length()<10||p.matches("(?i).*(^|/)(redirect|out|login|signin|signup|account|search|auth|oauth)(/|$).*"))return null;
        String hosts="canada".equals(region)?"cbc.ca ctvnews.ca globalnews.ca thestar.com theglobeandmail.com citynews.ca nationalpost.com cp24.com tsn.ca":
            "world".equals(region)?"reuters.com apnews.com bbc.com bbc.co.uk france24.com dw.com aljazeera.com theguardian.com abc.net.au thehindu.com canberratimes.com.au":"";
        for(String host:hosts.split(" "))if(host.equals(h))return u.toASCIIString();
        return null;
    }
}
