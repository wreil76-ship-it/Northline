package ca.joingiver.app;

import android.content.Context;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.net.*;
import java.nio.file.Files;
import java.io.File;
import java.util.*;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class SessionVaultTest {
    private static final URI LOGIN=URI.create("https://joingiver.ca/api/auth/login"),ME=URI.create("https://joingiver.ca/api/me");
    private static String synthetic(char c){return String.valueOf(c).repeat(43);}
    private static Map<String,List<String>> headers(String value,long age){return Collections.singletonMap("Set-Cookie",Arrays.asList(
        "nl_session="+value+"; Path=/; Max-Age="+age+"; Secure; HttpOnly; SameSite=Lax",
        "nl_csrf="+synthetic('C')+"; Path=/; Max-Age=1209600; Secure; SameSite=Lax",
        "unrelated="+synthetic('U')+"; Path=/; Max-Age=1209600; Secure; HttpOnly"));}
    private static Map<String,List<String>> requestCookies(GiverApi.HttpsTransport transport)throws Exception{
        java.lang.reflect.Field f=GiverApi.HttpsTransport.class.getDeclaredField("cookies");f.setAccessible(true);
        return ((CookieManager)f.get(transport)).get(ME,Collections.emptyMap());
    }
    private static boolean cookiePresent(Map<String,List<String>> cookies,String name,String token){
        return cookies.values().stream().flatMap(List::stream).anyMatch(v->v.contains(name+"="+token));
    }
    @Test public void exactFirstPartySessionEncryptedAndRecoveredInFreshTransportWithoutOtherCookies()throws Exception{
        Context context=ApplicationProvider.getApplicationContext();SessionVault vault=new SessionVault(context);vault.clear();
        String token=synthetic('A'),next=synthetic('B');
        try{
            GiverApi.HttpsTransport first=new GiverApi.HttpsTransport(vault);assertFalse(first.mayRestoreSession());
            first.acceptHeaders(LOGIN,headers(token,1209600),true);
            assertTrue(first.mayRestoreSession());
            SessionVault.Saved saved=vault.read();assertNotNull(saved);assertTrue(token.equals(saved.token));
            long expiry=saved.expiresAt;assertTrue(expiry>System.currentTimeMillis());assertTrue(expiry-System.currentTimeMillis()<=SessionVault.MAX_COOKIE_MS);
            File encrypted=new File(context.getNoBackupFilesDir(),"giver-session-v1.enc");byte[] raw=Files.readAllBytes(encrypted.toPath());
            assertFalse(new String(raw,java.nio.charset.StandardCharsets.ISO_8859_1).contains(token));
            // Fresh vault and transport = no shared CookieManager/CSRF memory, as on process restart.
            GiverApi.HttpsTransport resumed=new GiverApi.HttpsTransport(new SessionVault(context));assertTrue(resumed.mayRestoreSession());
            resumed.acceptHeaders(ME,Collections.emptyMap(),false);
            Map<String,List<String>> cookies=requestCookies(resumed);
            assertTrue(cookiePresent(cookies,"nl_session",token));
            assertFalse(cookiePresent(cookies,"nl_csrf",synthetic('C')));assertFalse(cookiePresent(cookies,"unrelated",synthetic('U')));
            assertEquals(expiry,vault.read().expiresAt);
            resumed.acceptHeaders(LOGIN,headers(next,1209600),true);assertTrue(next.equals(vault.read().token));
            first.clear();assertTrue(next.equals(vault.read().token)); // late old-activity clear cannot erase newer session
            resumed.acceptHeaders(URI.create("https://joingiver.ca/api/auth/logout"),headers("",0),false);
            assertNull(vault.read());assertFalse(new SessionVault(context).mayHaveSession());
        }finally{vault.clear();}
    }
    @Test public void invalidExpiredTamperedAndThirdPartyPersistenceFailClosed()throws Exception{
        Context context=ApplicationProvider.getApplicationContext();SessionVault vault=new SessionVault(context);vault.clear();String token=synthetic('T');
        try{
            GiverApi.HttpsTransport t=new GiverApi.HttpsTransport(vault);
            try{t.acceptHeaders(URI.create("https://external.invalid/api/auth/login"),headers(token,1209600),true);fail("Foreign origin accepted");}catch(java.io.IOException expected){}
            assertNull(vault.read());
            t.acceptHeaders(ME,headers(token,1209600),false);assertNull(vault.read());
            t.acceptHeaders(LOGIN,Collections.singletonMap("Set-Cookie",Collections.singletonList("nl_session="+token+"; Path=/; Max-Age=1209600")),true);assertNull(vault.read());
            assertFalse(vault.save(token,System.currentTimeMillis()-1));assertFalse(vault.save(token,System.currentTimeMillis()+SessionVault.MAX_COOKIE_MS+10000));
            assertTrue(vault.save(token,System.currentTimeMillis()+1000));Thread.sleep(1250);assertNull(new SessionVault(context).read());
            assertTrue(vault.save(token,System.currentTimeMillis()+60000));
            File encrypted=new File(context.getNoBackupFilesDir(),"giver-session-v1.enc");byte[] raw=Files.readAllBytes(encrypted.toPath());raw[raw.length-1]^=1;Files.write(encrypted.toPath(),raw);
            assertNull(new SessionVault(context).read());assertFalse(vault.mayHaveSession());
        }finally{vault.clear();}
    }
}
