package ca.joingiver.app;

import org.json.JSONObject;

/** Only guarded server-supplied, post-scoped first-party GIF references. */
final class CommunityGIFPolicy {
    private CommunityGIFPolicy() {}
    static JSONObject asset(JSONObject post,JSONObject viewer,boolean quoted){
        if(viewer==null||!Contract.validId(viewer.optString("id"))||!Contract.normalAccess(viewer)||
            !(quoted?Contract.visibleQuote(post):Contract.visiblePost(post)))return null;
        JSONObject gif=post.optJSONObject("communityGif");
        if(gif==null||!Contract.validId(gif.optString("id")))return null;
        Object width=gif.opt("width"),height=gif.opt("height");
        if(!dimension(width)||!dimension(height))return null;
        String status=gif.optString("status");
        if("approved".equals(status))return gif;
        if(!"pending".equals(status))return null;
        String handle=viewer.optString("handle");
        boolean own=quoted?(Contract.validHandle(handle)&&handle.equals(post.optString("authorHandle"))):
            viewer.optString("id").equals(post.optJSONObject("author").optString("id"));
        return own?gif:null;
    }
    private static boolean dimension(Object o){
        if(!(o instanceof Number))return false;double n=((Number)o).doubleValue();
        return n>=1&&n<=320&&n==Math.floor(n);
    }
}
