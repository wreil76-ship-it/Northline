package ca.joingiver.app;

/** Presentation-only helpers. No member state, network, credentials or content storage. */
final class HomeParity {
    private HomeParity() {}
    static final java.util.Set<String> ACTION_FIELDS=java.util.Collections.unmodifiableSet(new java.util.HashSet<>(java.util.Arrays.asList("reaction","reactionCounts","likeCount","boosted","boostCount","bookmarked","bookmarkCount","replyCount")));
    static boolean samePostContent(java.util.Map<String,Object> older,java.util.Map<String,Object> newer){
        if(older==null||newer==null)return false;
        java.util.Map<String,Object> a=new java.util.LinkedHashMap<>(older),b=new java.util.LinkedHashMap<>(newer);
        for(String key:ACTION_FIELDS){a.remove(key);b.remove(key);}
        return a.equals(b);
    }
    static String timestamp(long created,long now){
        long seconds=Math.max(0,now-created)/1000L;
        if(seconds<60)return "now";
        if(seconds<3600)return (seconds/60)+"m";
        if(seconds<86400)return (seconds/3600)+"h";
        if(seconds<604800)return (seconds/86400)+"d";
        if(seconds<31536000)return (seconds/604800)+"w";
        return (seconds/31536000)+"y";
    }
    static boolean fresh(String instant,long now){
        try{long age=now-java.time.Instant.parse(instant).toEpochMilli();return age>=0&&age<=7L*24*60*60*1000;}
        catch(Exception ignored){return false;}
    }
    static boolean plainBody(String body){
        if(body==null||body.trim().isEmpty())return false;
        // Reserve text selection and links/mentions for their existing explicit actions.
        return !java.util.regex.Pattern.compile("(?i)(://|www\\.|@|\\b[A-Z0-9-]+\\.[A-Z]{2,}(?:/|\\b)|\\[link removed)").matcher(body).find();
    }
}
