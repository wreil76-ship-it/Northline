package ca.joingiver.app;

import org.json.JSONObject;

/** Accept only explicit, server-minted alert receipts and fixed system destinations. */
final class AlertReceiptPolicy {
    private AlertReceiptPolicy() {}
    static String readToken(JSONObject item){
        if(item==null||!Boolean.TRUE.equals(item.opt("unread")))return null;
        Object value=item.opt("readToken");
        return value instanceof String&&((String)value).matches("[0-9a-f]{64}")?(String)value:null;
    }
    static boolean systemAlert(JSONObject item){
        if(item==null)return false;
        String kind=item.optString("kind");
        return "approval".equals(kind)||"review_needed".equals(kind)||item.has("moderationType");
    }
    static boolean reviewer(JSONObject member){
        return member!=null&&Contract.normalAccess(member)&&
            ("moderator".equals(member.optString("role"))||Boolean.TRUE.equals(member.opt("isAdmin")));
    }
    static boolean canOpen(JSONObject item,JSONObject member){
        if(item==null||member==null||!Contract.validId(member.optString("id"))||!Contract.normalAccess(member))return false;
        if(!systemAlert(item))return true;
        return moderationAction(item)!=null&&(!"review_needed".equals(item.optString("kind"))||reviewer(member));
    }
    static String moderationAction(JSONObject item){
        if(item==null)return null;
        String kind=item.optString("kind"),type=item.optString("moderationType");
        String label=type.equals("gif")?"GIF":type.equals("meme")?"meme":type.equals("context_note")?"Context Note":null;
        if(label==null)return null;
        if(kind.equals("approval"))return "Your "+label+" was approved";
        if(kind.equals("review_needed"))return "A "+label+" needs review";
        return null;
    }
    static String moderationPath(JSONObject item){
        if(moderationAction(item)==null)return null;
        boolean approval=item.optString("kind").equals("approval");
        String type=item.optString("moderationType");
        if(type.equals("context_note"))return approval?"/safety":"/context-review";
        return approval?"/community-gifs?kind="+type+"&mine=1":"/moderation/community-gifs?kind="+type;
    }
}
