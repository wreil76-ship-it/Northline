package ca.joingiver.app;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class CommunityGIFPolicyTest {
    static final String MEMBER="00000000-0000-4000-8000-000000000010", OTHER="00000000-0000-4000-8000-000000000011", POST="00000000-0000-4000-8000-000000000012", GIF="00000000-0000-4000-8000-000000000013";
    JSONObject viewer() throws org.json.JSONException {return new JSONObject().put("id",MEMBER).put("handle","viewer").put("agePolicy",new JSONObject().put("access","normal"));}
    JSONObject row(String status,String owner) throws org.json.JSONException {return new JSONObject().put("id",POST).put("hidden",false).put("removed",false).put("author",new JSONObject().put("id",owner)).put("communityGif",new JSONObject().put("id",GIF).put("status",status).put("width",16).put("height",16));}
    @Test public void approvedOnlyOrOwnPending() throws org.json.JSONException {
        assertNotNull(CommunityGIFPolicy.asset(row("approved",OTHER),viewer(),false));
        assertNull(CommunityGIFPolicy.asset(row("pending",OTHER),viewer(),false));
        assertNotNull(CommunityGIFPolicy.asset(row("pending",MEMBER),viewer(),false));
        assertNull(CommunityGIFPolicy.asset(row("rejected",MEMBER),viewer(),false));
        assertNull(CommunityGIFPolicy.asset(row("approved",OTHER).put("hidden",true),viewer(),false));
        assertNull(CommunityGIFPolicy.asset(row("approved",OTHER).put("removed",true),viewer(),false));
        assertNull(CommunityGIFPolicy.asset(row("approved",OTHER),viewer().put("agePolicy",new JSONObject().put("access","restricted")),false));
    }
    @Test public void quoteAndMalformedMetadataFailClosed() throws org.json.JSONException {
        JSONObject quote=row("pending",OTHER).put("unavailable",false).put("authorHandle","viewer");
        assertNotNull(CommunityGIFPolicy.asset(quote,viewer(),true));
        assertNull(CommunityGIFPolicy.asset(quote.put("unavailable",true),viewer(),true));
        assertNull(CommunityGIFPolicy.asset(quote.put("unavailable",false).put("authorHandle","other"),viewer(),true));
        JSONObject row=row("approved",OTHER);
        row.getJSONObject("communityGif").put("width",641);assertNull(CommunityGIFPolicy.asset(row,viewer(),false));
        row.getJSONObject("communityGif").put("width","16");assertNull(CommunityGIFPolicy.asset(row,viewer(),false));
        row.getJSONObject("communityGif").put("width",16).put("id","https://fixture.invalid/");assertNull(CommunityGIFPolicy.asset(row,viewer(),false));
    }
}
