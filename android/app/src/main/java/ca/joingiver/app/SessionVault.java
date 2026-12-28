package ca.joingiver.app;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Only the expiring first-party server session cookie, never a password or profile.
 * App-private, non-exportable Android Keystore AES-GCM, excluded from device/backup transfer.
 * Missing, invalid, expired, unreadable or unauthenticated ciphertext fails closed.
 */
final class SessionVault {
    static final long MAX_COOKIE_MS=14L*24*60*60*1000;
    private static final String ALIAS="giver.session.aes.v1";
    private static final byte[] AAD="Giver session v1 https://joingiver.ca".getBytes(StandardCharsets.UTF_8);
    private static final Object LOCK=new Object();
    private final AtomicFile file;
    static final class Saved {
        final String token;final long expiresAt;
        Saved(String token,long expiresAt){this.token=token;this.expiresAt=expiresAt;}
    }
    SessionVault(Context context){file=new AtomicFile(new File(context.getNoBackupFilesDir(),"giver-session-v1.enc"));}
    boolean mayHaveSession(){return file.getBaseFile().exists();}
    static boolean validToken(String token){return token!=null&&token.matches("[A-Za-z0-9_-]{43}");}
    private static boolean validExpiry(long expiresAt,long now){return expiresAt>now&&expiresAt-now<=MAX_COOKIE_MS;}
    private static KeyStore keyStore()throws Exception{KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);return ks;}
    private static SecretKey key(boolean create)throws Exception{
        KeyStore ks=keyStore();if(ks.containsAlias(ALIAS)){java.security.Key k=ks.getKey(ALIAS,null);if(k instanceof SecretKey)return (SecretKey)k;throw new IOException("Session key unavailable");}
        if(!create)throw new IOException("Session key unavailable");
        KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).setRandomizedEncryptionRequired(true).build());
        return gen.generateKey();
    }
    Saved read(){synchronized(LOCK){return readLocked();}}
    private Saved readLocked(){
        if(!mayHaveSession())return null;
        try{
            byte[] raw;try(FileInputStream in=file.openRead()){
                raw=new byte[128];int n=0,r;while(n<raw.length&&(r=in.read(raw,n,raw.length-n))>0)n+=r;
                if(n!=12+8+43+16||in.read()!=-1)throw new IOException("Invalid encrypted session");
                raw=java.util.Arrays.copyOf(raw,n);
            }
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,raw,0,12));cipher.updateAAD(AAD);
            byte[] plain=cipher.doFinal(raw,12,raw.length-12);
            try{
                if(plain.length!=51)throw new IOException("Invalid session");
                long expiry=ByteBuffer.wrap(plain,0,8).getLong();String token=new String(plain,8,43,StandardCharsets.US_ASCII);
                if(!validToken(token)||!validExpiry(expiry,System.currentTimeMillis()))throw new IOException("Session unavailable");
                return new Saved(token,expiry);
            }finally{java.util.Arrays.fill(plain,(byte)0);}
        }catch(Exception ignored){clearLocked();return null;}
    }
    boolean save(String token,long expiresAt){
        synchronized(LOCK){
            if(!validToken(token)||!validExpiry(expiresAt,System.currentTimeMillis()))return false;
            byte[] plain=ByteBuffer.allocate(51).putLong(expiresAt).put(token.getBytes(StandardCharsets.US_ASCII)).array();
            FileOutputStream out=null;
            try{
                Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,key(true));cipher.updateAAD(AAD);
                byte[] iv=cipher.getIV();if(iv==null||iv.length!=12)throw new IOException("Invalid session encryption");
                byte[] sealed=cipher.doFinal(plain);
                out=file.startWrite();out.write(iv);out.write(sealed);file.finishWrite(out);out=null;
                return true;
            }catch(Exception ignored){if(out!=null)file.failWrite(out);clearLocked();return false;}
            finally{java.util.Arrays.fill(plain,(byte)0);}
        }
    }
    // A late failure from an older Activity must not delete a different session.
    void clearIfMatching(String token){synchronized(LOCK){
        if(token==null)return;Saved current=readLocked();
        if(current!=null&&MessageDigest.isEqual(current.token.getBytes(StandardCharsets.US_ASCII),token.getBytes(StandardCharsets.US_ASCII)))clearLocked();
    }}
    void clear(){synchronized(LOCK){clearLocked();}}
    private void clearLocked(){file.delete();try{keyStore().deleteEntry(ALIAS);}catch(Exception ignored){/* Never log secret material. */}}
}
