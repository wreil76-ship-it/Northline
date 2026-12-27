package ca.joingiver.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class ComposeShareLinksTest {
    @Test public void rejectsOpaqueSensitiveNestedAndCredentialedLinksWithoutNetwork(){
        for(String raw:new String[]{
            "https://www.facebook.com/share/r/PrivateShareToken123/?mibextid=abc",
            "[video](HTTPS://WWW.FACEBOOK.COM/SHARE/V/PrivateShareToken123/)",
            "facebook.com/share/p/PrivateShareToken123/","//m.facebook.com/Share/R/PrivateShareToken123/",
            "https://www.facebook.com/%73hare%2Fr%2FPrivateShareToken123%2F","https://fb.watch/PrivateShareToken123/",
            "https://www.instagram.com/share/reel/PrivateShareToken123/","https://instagram.com/s/PrivateShareToken123/",
            "https://ig.me/PrivateShareToken123/","https://vm.tiktok.com/PrivateShareToken123/","https://vt.tiktok.com/PrivateShareToken123/",
            "https://www.tiktok.com/t/PrivateShareToken123/",
            "https://example.invalid/wrapper?next=https%3A%2F%2Ffacebook.com%2Fshare%2Fr%2FPrivateShareToken123",
            "https://example.invalid/file?access_token=PrivateShareToken123",
            "https://example.invalid/path?email=PrivateShareToken123%40example.invalid",
            "https://example.invalid/path?signature=PrivateShareToken123&utm_source=share",
            "https://alice:PrivateShareToken123@example.invalid/path"
        }){
            ComposeShareLinks.Inspection checked=ComposeShareLinks.inspect(raw);
            assertTrue(raw,checked.blocked);
            assertTrue(checked.text.contains(ComposeShareLinks.PLACEHOLDER));
            assertFalse(checked.text.contains("PrivateShareToken123"));
        }
        for(String unsupported:new String[]{"https://www.facebook.com/share/p/PrivateShareToken123/","https://www.instagram.com/share/reel/PrivateShareToken123/","https://ig.me/PrivateShareToken123/","facebook.com/share/r/PrivateShareToken123/","https://evil.invalid/?next=https://www.facebook.com/share/r/PrivateShareToken123/","https://example.invalid/?access_token=PrivateShareToken123"}){
            ComposeShareLinks.Inspection checked=ComposeShareLinks.inspect(unsupported);assertTrue(unsupported,checked.blocked);assertNull(unsupported,checked.candidate);
        }
    }
    @Test public void directPublicContentIdentifiersAndGenericUnknownParametersStayFunctional(){
        String[][] cases={
            {"https://www.facebook.com/reel/123456789012345/?rdid=private&share_url=https%3A%2F%2Ffacebook.com%2Fshare%2Fr%2Fprivate","https://www.facebook.com/reel/123456789012345/"},
            {"https://www.facebook.com/story.php?story_fbid=123456789012345&id=456789012345&mibextid=private","https://www.facebook.com/story.php?story_fbid=123456789012345&id=456789012345"},
            {"https://facebook.com/some-page/posts/public?rdid=private&id=42","https://facebook.com/some-page/posts/public?id=42"},
            {"https://www.instagram.com/p/Synthetic123/?igsh=private","https://www.instagram.com/p/Synthetic123/"},
            {"https://www.tiktok.com/@synthetic/video/1234567890123456789?_t=private&sender_web_id=123","https://www.tiktok.com/@synthetic/video/1234567890123456789"},
            {"https://youtu.be/abcdefghijk?si=private&t=30","https://youtu.be/abcdefghijk?t=30"},
            {"https://www.youtube.com/watch?v=abcdefghijk&list=PLabc&si=private","https://www.youtube.com/watch?v=abcdefghijk&list=PLabc"},
            {"https://example.invalid/product?id=123&utm_source=private&color=red","https://example.invalid/product?id=123&color=red"},
            {"https://facebook.com.evil.invalid/share/r/not-facebook","https://facebook.com.evil.invalid/share/r/not-facebook"},
            {"https://example.invalid/resource?id=123&signature=keep","https://example.invalid/resource?id=123&signature=keep"}
        };
        for(String[] pair:cases){
            ComposeShareLinks.Inspection checked=ComposeShareLinks.inspect(pair[0]);assertFalse(pair[0],checked.blocked);assertNull(checked.candidate);assertEquals(pair[1],checked.text);
        }
    }
    @Test public void conversionIsStrictSameProviderCanonicalAndReplacesOnlyTheOriginatingOccurrence(){
        String opaque="https://www.facebook.com/share/r/PrivateShareToken123/?mibextid=discard";
        String original="Look ("+opaque+"). Again "+opaque;
        ComposeShareLinks.Candidate candidate=ComposeShareLinks.inspect(original).candidate;
        assertNotNull(candidate);assertEquals("https://www.facebook.com/share/r/PrivateShareToken123/",candidate.video.url);
        String direct="https://www.facebook.com/reel/123456789012345/";
        assertEquals("Look ("+direct+"). Again "+opaque,candidate.converted(original,direct));
        assertNull(candidate.converted("stale draft",direct));
        for(String unsafe:new String[]{null,"https://www.facebook.com/share/r/PrivateShareToken123/","https://www.facebook.com/reel/123456789012345/?rdid=secret","https://www.tiktok.com/@synthetic/video/1234567890123456789","https://evil.invalid/123"})
            assertNull(candidate.converted(original,unsafe));
        ComposeShareLinks.Candidate tt=ComposeShareLinks.inspect("Watch https://vm.tiktok.com/Abcd1234/?_t=private").candidate;
        assertNotNull(tt);assertEquals("https://vm.tiktok.com/Abcd1234/",tt.video.url);
        assertNotNull(tt.converted("Watch https://vm.tiktok.com/Abcd1234/?_t=private","https://www.tiktok.com/@synthetic/video/1234567890123456789"));
    }
}
