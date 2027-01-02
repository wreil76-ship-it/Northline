package ca.joingiver.app;

import android.graphics.*;
import android.media.ExifInterface;
import java.io.*;

/** Bounded still-image handling for photos explicitly selected in the device picker.
 * Re-encodes fresh pixels, preserving aspect ratio and stripping identifying metadata. */
final class PostPhoto {
    static final int MAX_UPLOAD=4*1024*1024;
    private static final int MAX_SOURCE=24*1024*1024, MAX_SIDE=16384;
    private static final long MAX_PIXELS=100_000_000L;
    static byte[] prepare(InputStream input)throws IOException{
        if(input==null)throw new IOException("Photo unavailable.");
        ByteArrayOutputStream src=new ByteArrayOutputStream();
        byte[] buf=new byte[8192];int n,total=0;
        while((n=input.read(buf))!=-1){if((total+=n)>MAX_SOURCE)throw new IOException("Photo too large.");src.write(buf,0,n);}
        byte[] original=src.toByteArray();if(CommunityGIF.originalHeader(original))throw new IOException("Choose GIF attachment rather than converting it to a photo.");Bitmap decoded=null,oriented=null,resized=null,fresh=null;
        try{
            BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;
            BitmapFactory.decodeByteArray(original,0,original.length,bounds);
            if(!validBounds(bounds))throw new IOException("Choose a readable photo of a smaller size.");
            BitmapFactory.Options options=new BitmapFactory.Options();options.inSampleSize=1;options.inPreferredConfig=Bitmap.Config.ARGB_8888;
            while(Math.max(bounds.outWidth,bounds.outHeight)/options.inSampleSize>2400)options.inSampleSize*=2;
            decoded=BitmapFactory.decodeByteArray(original,0,original.length,options);
            if(decoded==null||decoded.getWidth()>4800||decoded.getHeight()>4800)throw new IOException("Photo cannot be decoded.");
            Matrix transform=new Matrix();int o=ExifInterface.ORIENTATION_NORMAL;
            try{o=new ExifInterface(new ByteArrayInputStream(original)).getAttributeInt(ExifInterface.TAG_ORIENTATION,ExifInterface.ORIENTATION_NORMAL);}catch(IOException|RuntimeException ignored){}
            switch(o){
                case ExifInterface.ORIENTATION_FLIP_HORIZONTAL:transform.setScale(-1,1);break;
                case ExifInterface.ORIENTATION_ROTATE_180:transform.setRotate(180);break;
                case ExifInterface.ORIENTATION_FLIP_VERTICAL:transform.setScale(1,-1);break;
                case ExifInterface.ORIENTATION_TRANSPOSE:transform.setRotate(90);transform.postScale(-1,1);break;
                case ExifInterface.ORIENTATION_ROTATE_90:transform.setRotate(90);break;
                case ExifInterface.ORIENTATION_TRANSVERSE:transform.setRotate(-90);transform.postScale(-1,1);break;
                case ExifInterface.ORIENTATION_ROTATE_270:transform.setRotate(-90);break;
                default:break;
            }
            oriented=transform.isIdentity()?decoded:Bitmap.createBitmap(decoded,0,0,decoded.getWidth(),decoded.getHeight(),transform,true);
            double scale=Math.min(1,1600d/Math.max(oriented.getWidth(),oriented.getHeight()));
            int w=Math.max(1,(int)Math.round(oriented.getWidth()*scale)),h=Math.max(1,(int)Math.round(oriented.getHeight()*scale));
            resized=Bitmap.createScaledBitmap(oriented,w,h,true);
            fresh=Bitmap.createBitmap(w,h,Bitmap.Config.ARGB_8888);
            Canvas canvas=new Canvas(fresh);canvas.drawColor(Color.WHITE);canvas.drawBitmap(resized,0,0,null);
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            if(!fresh.compress(Bitmap.CompressFormat.JPEG,88,out)||out.size()==0||out.size()>MAX_UPLOAD)
                throw new IOException("Could not prepare a photo under 4 MB.");
            return out.toByteArray();
        }catch(RuntimeException|OutOfMemoryError e){throw new IOException("Photo could not be prepared.",e);}
        finally{
            if(fresh!=null)fresh.recycle();
            if(resized!=null&&resized!=oriented&&resized!=decoded)resized.recycle();
            if(oriented!=null&&oriented!=decoded)oriented.recycle();
            if(decoded!=null)decoded.recycle();
        }
    }
    private static boolean validBounds(BitmapFactory.Options b){return b.outWidth>0&&b.outHeight>0&&b.outWidth<=MAX_SIDE&&b.outHeight<=MAX_SIDE&&(long)b.outWidth*b.outHeight<=MAX_PIXELS;}
    static Bitmap decode(byte[] bytes,int maxSide){
        if(bytes==null||bytes.length==0||bytes.length>MAX_UPLOAD||maxSide<1||maxSide>1600)return null;
        try{
            BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(bytes,0,bytes.length,bounds);
            if(!validBounds(bounds)||bounds.outWidth>1600||bounds.outHeight>1600)return null;
            BitmapFactory.Options o=new BitmapFactory.Options();o.inPreferredConfig=Bitmap.Config.ARGB_8888;o.inSampleSize=1;
            while(Math.max(bounds.outWidth,bounds.outHeight)/o.inSampleSize>maxSide*2)o.inSampleSize*=2;
            Bitmap b=BitmapFactory.decodeByteArray(bytes,0,bytes.length,o);
            if(b==null)return null;
            float factor=Math.min(1,maxSide/(float)Math.max(b.getWidth(),b.getHeight()));
            if(factor>=1)return b;
            Bitmap scaled=Bitmap.createScaledBitmap(b,Math.max(1,Math.round(b.getWidth()*factor)),Math.max(1,Math.round(b.getHeight()*factor)),true);
            if(scaled!=b)b.recycle();return scaled;
        }catch(RuntimeException|OutOfMemoryError e){return null;}
    }
}
