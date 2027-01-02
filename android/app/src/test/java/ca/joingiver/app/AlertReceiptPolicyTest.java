package ca.joingiver.app;

import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class AlertReceiptPolicyTest {
    @Test public void requiresExplicitUnreadAndOpaqueToken() throws Exception {
        String token="a".repeat(64);
        JSONObject alert=new JSONObject().put("unread",true).put("readToken",token);
        assertEquals(token,AlertReceiptPolicy.readToken(alert));
        alert.put("unread",false);assertNull(AlertReceiptPolicy.readToken(alert));
        alert.put("unread",true).put("readToken","forged");assertNull(AlertReceiptPolicy.readToken(alert));
        alert.put("unread","true").put("readToken",token);assertNull(AlertReceiptPolicy.readToken(alert));
        alert.put("unread",true).put("readToken",new java.math.BigInteger("1".repeat(64)));assertNull(AlertReceiptPolicy.readToken(alert));
        alert.remove("readToken");assertNull(AlertReceiptPolicy.readToken(alert));
    }
    @Test public void moderationRoutesAreFixedAndDoNotUseCallerURLs() throws Exception {
        JSONObject alert=new JSONObject().put("kind","approval").put("moderationType","meme").put("url","https://fixture.invalid/");
        assertEquals("Your meme was approved",AlertReceiptPolicy.moderationAction(alert));
        assertEquals("/community-gifs?kind=meme&mine=1",AlertReceiptPolicy.moderationPath(alert));
        alert.put("kind","review_needed");
        assertEquals("/moderation/community-gifs?kind=meme",AlertReceiptPolicy.moderationPath(alert));
        alert.put("moderationType","context_note");assertEquals("/context-review",AlertReceiptPolicy.moderationPath(alert));
        alert.put("kind","approval");assertEquals("/safety",AlertReceiptPolicy.moderationPath(alert));
        alert.put("moderationType","malicious");assertNull(AlertReceiptPolicy.moderationPath(alert));
    }
    @Test public void reviewRequiresCurrentStaffAndSystemRowsFailClosed() throws Exception {
        JSONObject member=new JSONObject().put("id","00000000-0000-4000-8000-000000000001").put("role","user").put("agePolicy",new JSONObject().put("access","normal"));
        JSONObject review=new JSONObject().put("kind","review_needed").put("moderationType","gif");
        assertFalse(AlertReceiptPolicy.canOpen(review,member));
        assertFalse(AlertReceiptPolicy.canOpen(review,member.put("isAdmin","true")));
        assertTrue(AlertReceiptPolicy.canOpen(review,member.put("isAdmin",true)));
        assertTrue(AlertReceiptPolicy.canOpen(review,member.put("isAdmin",false).put("role","moderator")));
        assertFalse(AlertReceiptPolicy.canOpen(review,member.put("agePolicy",new JSONObject().put("access","restricted"))));
        member.put("agePolicy",new JSONObject().put("access","normal")).put("role","user");
        assertTrue(AlertReceiptPolicy.canOpen(review.put("kind","approval"),member));
        assertFalse(AlertReceiptPolicy.canOpen(review.put("moderationType","unknown"),member));
        assertFalse(AlertReceiptPolicy.canOpen(review.put("kind","reaction"),member));
    }
}
