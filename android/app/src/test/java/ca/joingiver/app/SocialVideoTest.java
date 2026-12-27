package ca.joingiver.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class SocialVideoTest {
    @Test public void canonicalPublicCandidatesOnly(){
        SocialVideo share=SocialVideo.first("Watch https://www.facebook.com/share/v/1BJZ8j6csX/?mibextid=synthetic.");
        assertNotNull(share);assertTrue(share.shortLink);
        assertEquals("https://www.facebook.com/share/v/1BJZ8j6csX/",share.url);assertEquals("",share.frame);
        assertEquals("https://fb.watch/Abcd1234/",SocialVideo.parse("https://fb.watch/Abcd1234/?secret=1").url);
        SocialVideo post=SocialVideo.resolvedFacebook("https://m.facebook.com/story.php?story_fbid=123&id=456&ref=secret");
        assertNotNull(post);assertTrue(post.post);
        assertEquals("https://www.facebook.com/story.php?story_fbid=123&id=456",post.url);
        assertTrue(post.frame.startsWith("https://www.facebook.com/plugins/post.php?href="));
        assertFalse(post.frame.contains("secret"));
        SocialVideo reel=SocialVideo.first("A reel (https://www.facebook.com/reel/12345/).");
        assertNotNull(reel);assertTrue(reel.vertical);assertTrue(reel.frame(false).contains("autoplay=false"));assertTrue(reel.frame(true).contains("autoplay=true"));
        SocialVideo instagram=SocialVideo.parse("https://www.instagram.com/reel/Abc123/?igsh=secret");
        assertNotNull(instagram);assertEquals("https://www.instagram.com/reel/Abc123/embed/",instagram.frame);
        assertEquals(instagram.frame,instagram.frame(true));
        for(String bad:new String[]{
            "https://facebook.com.evil.example/watch?v=1","https://www.facebook.com@evil.example/watch?v=1",
            "https://evil.example?next=https://www.facebook.com/watch?v=1","https://www.facebook.com/watch?v=1&v=2",
            "http://www.facebook.com/reel/1/","https://www.facebook.com:444/reel/1/",
            "https://www.facebook.com/share/v/abc/","https://www.instagram.com/reels/Abc123/",
            "https://www.facebook.com/story.php?story_fbid=1&id=2&id=3","https://www.facebook.com/plugins/video.php?href=x"
        })assertNull(bad,SocialVideo.first(bad));
        assertNull(SocialVideo.resolvedFacebook("https://www.instagram.com/reel/Abc123/"));
        assertNull(SocialVideo.resolvedFacebook(share.url));
    }
    @Test public void officialMobileRedirectAndSandboxAreBounded(){
        SocialVideo post=SocialVideo.parse("https://www.facebook.com/story.php?story_fbid=123&id=456");
        String mobile="https://m.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2FReel%2F2692135247906552%2F";
        assertTrue(ExternalVideoPlayer.allowedFrameNavigation(mobile,post));
        assertTrue(ExternalVideoPlayer.allowedFrameNavigation(post.frame,post));
        assertFalse(ExternalVideoPlayer.allowedFrameNavigation("https://m.facebook.com/watch/?v=123",post));
        assertFalse(ExternalVideoPlayer.allowedFrameNavigation("https://m.facebook.com/plugins/video.php?href=https%3A%2F%2Fevil.example%2F",post));
        assertFalse(ExternalVideoPlayer.allowedFrameNavigation("https://m.facebook.com.evil.example/plugins/video.php?href=x",post));
        assertTrue(ExternalVideoPlayer.allowedResource("https://video.xx.fbcdn.net/synthetic",post.provider));
        for(String blocked:new String[]{"https://joingiver.ca/api/me","file:///private","content://private","http://facebook.com","https://facebook.com.evil.example","https://evil.example"})
            assertFalse(blocked,ExternalVideoPlayer.allowedResource(blocked,post.provider));
        String wrapper=ExternalVideoPlayer.html(post,false);
        assertTrue(wrapper.contains("referrerpolicy=\"no-referrer\""));
        assertTrue(wrapper.contains("sandbox=\"allow-scripts allow-same-origin allow-presentation\""));
        assertTrue(wrapper.contains("https://m.facebook.com/plugins/video.php"));
        assertFalse(wrapper.contains("allow-top-navigation"));
        assertFalse(wrapper.contains("allow-forms"));
        assertFalse(wrapper.contains("joingiver.ca"));
        SocialVideo ig=SocialVideo.parse("https://www.instagram.com/reel/Abc123/");
        assertTrue(ExternalVideoPlayer.allowedFrameNavigation(ig.frame,ig));
        assertFalse(ExternalVideoPlayer.allowedFrameNavigation("https://www.instagram.com/reel/other123/embed/",ig));
    }
}
