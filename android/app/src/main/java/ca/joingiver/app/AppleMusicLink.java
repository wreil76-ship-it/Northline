package ca.joingiver.app;

import java.net.URI;

/** Deterministic reconstruction of Apple's official individual track frame. No network. */
final class AppleMusicLink {
    static String frame(String raw){
        if(raw==null||raw.length()>500||!raw.equals(raw.trim()))return null;
        try{
            URI u=new URI(raw);
            if(!"https".equals(u.getScheme())||!"music.apple.com".equals(u.getHost())||u.getPort()!=-1||u.getRawUserInfo()!=null||u.getRawFragment()!=null)return null;
            String path=u.getRawPath();
            java.util.regex.Matcher m=java.util.regex.Pattern.compile("^/([a-z]{2})/(song|album)/((?:[A-Za-z0-9._-]|%[0-9A-Fa-f]{2}){1,150})/([0-9]{4,20})$").matcher(path);
            if(!m.matches())return null;
            String slug=new URI("https://music.apple.com/"+m.group(3)).getPath().substring(1);
            if(slug.isEmpty()||slug.equals(".")||slug.equals("..")||slug.matches("(?s).*[\\\\/?#%\\x00-\\x1f\\x7f\\ufffd].*"))return null;
            String q=u.getRawQuery();
            if("song".equals(m.group(2))){if(q!=null)return null;}else if(q==null||!q.matches("i=[0-9]{4,20}"))return null;
            if(DiscoveryLinks.canonicalMusic(raw,"Apple Music")==null)return null;
            return "https://embed.music.apple.com"+path+(q==null?"":"?"+q);
        }catch(Exception e){return null;}
    }
    static boolean navigation(String raw,String expected){return expected!=null&&expected.equals(raw);}
    static boolean resource(String raw){
        try{
            URI u=new URI(raw);String h=u.getHost();
            if(h==null||!"https".equals(u.getScheme())||u.getPort()!=-1||u.getRawUserInfo()!=null)return false;
            h=h.toLowerCase(java.util.Locale.ROOT);
            return domain(h,"music.apple.com")||domain(h,"itunes.apple.com")||domain(h,"mzstatic.com");
        }catch(Exception e){return false;}
    }
    private static boolean domain(String host,String base){return host.equals(base)||host.endsWith("."+base);}
    static String html(String frame){
        if(frame==null||!frame.startsWith("https://embed.music.apple.com/"))throw new IllegalArgumentException("Invalid Apple player");
        String href=frame.replace("&","&amp;").replace("\"","&quot;").replace("<","&lt;").replace(">","&gt;");
        return "<!doctype html><html><head><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"referrer\" content=\"no-referrer\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; frame-src https://embed.music.apple.com; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\"><style>html,body,iframe{width:100%;height:100%;margin:0;border:0;background:#10141b}</style></head><body><iframe title=\"Apple Music embedded player\" src=\""+href+"\" referrerpolicy=\"no-referrer\" sandbox=\"allow-scripts allow-same-origin allow-forms\" allow=\"encrypted-media; autoplay 'none'\"></iframe></body></html>";
    }
}
