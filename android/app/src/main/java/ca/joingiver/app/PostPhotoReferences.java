package ca.joingiver.app;
import org.json.*;
import java.util.*;
/** Only photo IDs explicitly supplied in a visible server-authorized post/quote.
 * Gallery membership and access are independently enforced at the media endpoint. */
final class PostPhotoReferences {
    static List<String> ids(JSONObject post,String ownerId,String ownerHandle,boolean quoted){
        ArrayList<String> result=new ArrayList<>();
        if(quoted?!Contract.visibleQuote(post):!Contract.visiblePost(post))return result;
        if("video".equals(post.optString("mediaKind")))return result;
        JSONObject author=quoted?null:post.optJSONObject("author");
        boolean own=quoted?Contract.validHandle(ownerHandle)&&ownerHandle.equals(post.optString("authorHandle")):
            author!=null&&Contract.validId(ownerId)&&ownerId.equals(author.optString("id"));
        String status=post.isNull("mediaReviewStatus")?"approved":post.optString("mediaReviewStatus");
        boolean held="pending".equals(status)||"rejected".equals(status);
        if(!held&&!"approved".equals(status))return result;
        String primary=post.isNull("mediaId")?"":post.optString("mediaId");
        JSONArray gallery=post.optJSONArray("photoIds");
        if(gallery!=null){
            if(gallery.length()>4)return result;
            HashSet<String> seen=new HashSet<>();
            for(int i=0;i<gallery.length();i++){
                String id=gallery.optString(i);
                if(!Contract.validId(id)||!seen.add(id))return new ArrayList<>();
                if(!(held&&!own&&id.equals(primary)))result.add(id);
            }
        }else if("image".equals(post.optString("mediaKind"))&&Contract.validId(primary)&&(!held||own))result.add(primary);
        return result;
    }
}
