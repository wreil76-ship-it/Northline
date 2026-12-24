package ca.joingiver.app;
import org.json.JSONObject;

final class Contract {
    static boolean validHandle(String s) { return s!=null && s.matches("[a-z0-9._]{3,20}"); }
    static boolean validId(String s) { return s!=null && s.matches("(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"); }
    static String handle(String s) { if(!validHandle(s)) throw new IllegalArgumentException("Invalid handle."); return s; }
    static String id(String s) { if(!validId(s)) throw new IllegalArgumentException("Invalid reference."); return s; }
    static boolean normalAccess(JSONObject user) {
        JSONObject age=user.optJSONObject("agePolicy");
        return age!=null && "normal".equals(age.optString("access"));
    }
    static long editRemaining(JSONObject p,JSONObject viewer) {
        if(!visiblePost(p)||viewer==null||p.isNull("editUntil"))return 0;
        JSONObject author=p.optJSONObject("author");
        if(author==null||!viewer.optString("id").equals(author.optString("id")))return 0;
        try{return Math.max(0,java.time.Instant.parse(p.getString("editUntil")).toEpochMilli()-System.currentTimeMillis());}
        catch(Exception ignored){return 0;}
    }
    static boolean visiblePost(JSONObject p) {
        return p!=null && validId(p.optString("id")) && Boolean.FALSE.equals(p.opt("hidden")) && Boolean.FALSE.equals(p.opt("removed")) && p.optJSONObject("author")!=null;
    }
    static boolean visibleQuote(JSONObject q) {
        return q!=null && validId(q.optString("id")) && Boolean.FALSE.equals(q.opt("unavailable")) &&
            Boolean.FALSE.equals(q.opt("hidden")) && Boolean.FALSE.equals(q.opt("removed"));
    }
    static JSONObject alertActor(JSONObject entry) {
        JSONObject actor=entry.optJSONObject("actorProfile");
        return actor!=null && validId(actor.optString("id")) && validHandle(actor.optString("handle")) &&
            actor.optString("handle").equals(entry.optString("handle")) ? actor : null;
    }
    static boolean openedActorMatches(JSONObject profile, JSONObject actor) {
        return profile!=null && profile.optBoolean("canView",false) &&
            actor.optString("id").equals(profile.optString("id")) &&
            actor.optString("handle").equals(profile.optString("handle"));
    }
}
