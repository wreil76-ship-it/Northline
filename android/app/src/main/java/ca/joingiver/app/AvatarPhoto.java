package ca.joingiver.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.media.ExifInterface;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

/** Prepare only a selected image. Never upload the original file, name, or metadata. */
final class AvatarPhoto {
    private static final int MAX_SOURCE = 24*1024*1024, MAX_SIDE=16384;
    private static final long MAX_PIXELS=100_000_000L;
    static byte[] prepare(InputStream input)throws IOException {
        if(input==null)throw new IOException("Could not open the selected photo.");
        ByteArrayOutputStream source=new ByteArrayOutputStream();
        byte[] buf=new byte[8192];int n,total=0;
        while((n=input.read(buf))!=-1){
            if((total+=n)>MAX_SOURCE)throw new IOException("Choose a photo smaller than 24 MB.");
            source.write(buf,0,n);
        }
        byte[] original=source.toByteArray();
        BitmapFactory.Options bounds=new BitmapFactory.Options();bounds.inJustDecodeBounds=true;
        BitmapFactory.decodeByteArray(original,0,original.length,bounds);
        if(bounds.outWidth<1||bounds.outHeight<1||bounds.outWidth>MAX_SIDE||bounds.outHeight>MAX_SIDE||
            (long)bounds.outWidth*bounds.outHeight>MAX_PIXELS)throw new IOException("Choose a readable photo of a smaller size.");
        BitmapFactory.Options options=new BitmapFactory.Options();
        options.inSampleSize=1;
        while(Math.max(bounds.outWidth,bounds.outHeight)/options.inSampleSize>2048)options.inSampleSize*=2;
        options.inPreferredConfig=Bitmap.Config.ARGB_8888;
        Bitmap decoded=null, oriented=null, square=null, resized=null, opaque=null;
        try{
            decoded=BitmapFactory.decodeByteArray(original,0,original.length,options);
            if(decoded==null)throw new IOException("This file could not be read as a photo.");
            if(decoded.getWidth()>4096||decoded.getHeight()>4096)throw new IOException("Choose a smaller photo.");
            Matrix transform=new Matrix();
            int orientation=ExifInterface.ORIENTATION_NORMAL;
            try{
                ExifInterface exif=new ExifInterface(new ByteArrayInputStream(original));
                orientation=exif.getAttributeInt(ExifInterface.TAG_ORIENTATION,ExifInterface.ORIENTATION_NORMAL);
            }catch(IOException|RuntimeException ignored){/* Missing or unsupported metadata. */}
            switch(orientation){
                case ExifInterface.ORIENTATION_FLIP_HORIZONTAL: transform.setScale(-1,1);break;
                case ExifInterface.ORIENTATION_ROTATE_180: transform.setRotate(180);break;
                case ExifInterface.ORIENTATION_FLIP_VERTICAL: transform.setScale(1,-1);break;
                case ExifInterface.ORIENTATION_TRANSPOSE: transform.setRotate(90);transform.postScale(-1,1);break;
                case ExifInterface.ORIENTATION_ROTATE_90: transform.setRotate(90);break;
                case ExifInterface.ORIENTATION_TRANSVERSE: transform.setRotate(-90);transform.postScale(-1,1);break;
                case ExifInterface.ORIENTATION_ROTATE_270: transform.setRotate(-90);break;
                default: break;
            }
            oriented=transform.isIdentity()?decoded:Bitmap.createBitmap(decoded,0,0,decoded.getWidth(),decoded.getHeight(),transform,true);
            int side=Math.min(oriented.getWidth(),oriented.getHeight());
            square=Bitmap.createBitmap(oriented,(oriented.getWidth()-side)/2,(oriented.getHeight()-side)/2,side,side);
            int finalSide=Math.min(side,1024);
            resized=Bitmap.createScaledBitmap(square,finalSide,finalSide,true);
            // Fresh pixels on a fresh canvas ensure GPS/EXIF and any original auxiliary data are absent.
            opaque=Bitmap.createBitmap(finalSide,finalSide,Bitmap.Config.ARGB_8888);
            Canvas fresh=new Canvas(opaque);fresh.drawColor(Color.WHITE);fresh.drawBitmap(resized,0,0,null);
            ByteArrayOutputStream jpeg=new ByteArrayOutputStream();
            if(!opaque.compress(Bitmap.CompressFormat.JPEG,88,jpeg)||jpeg.size()==0||jpeg.size()>4*1024*1024)
                throw new IOException("Could not prepare a photo within the upload size limit.");
            return jpeg.toByteArray();
        }catch(RuntimeException|OutOfMemoryError e){throw new IOException("This photo is too large or could not be prepared.",e);}
        finally{
            if(opaque!=null)opaque.recycle();
            if(resized!=null&&resized!=square&&resized!=oriented&&resized!=decoded)resized.recycle();
            if(square!=null&&square!=oriented&&square!=decoded)square.recycle();
            if(oriented!=null&&oriented!=decoded)oriented.recycle();
            if(decoded!=null)decoded.recycle();
        }
    }
}
