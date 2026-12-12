package app.anishare.player;

import android.app.*;
import android.content.*;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.*;
import android.webkit.*;
import android.view.*;
import android.widget.*;
import java.lang.ref.WeakReference;
import org.json.JSONObject;

public final class PlayerActivity extends Activity {
    static final String PAGE="https://aayu-screen.vercel.app/player.html";
    static WeakReference<PlayerActivity> current=new WeakReference<>(null);
    WebView web;
    String offer;
    boolean ready;
    static boolean isPlayerUrl(String url){
        return url!=null && (PAGE.equals(url) || url.startsWith(PAGE+"#"));
    }
    public void onCreate(Bundle state){
        super.onCreate(state);
        current=new WeakReference<>(this);
        web=new WebView(this);
        web.setOnApplyWindowInsetsListener((v,i)->{
            v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());
            return i.consumeSystemWindowInsets();
        });
        setContentView(web);
        WebSettings settings=web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient(){
            public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){
                Uri uri=request.getUrl();
                String target=uri.toString();
                if(isPlayerUrl(target))return false;
                if("https".equalsIgnoreCase(uri.getScheme())){
                    try{startActivity(new Intent(Intent.ACTION_VIEW,uri));}catch(Exception ignored){}
                }
                return true;
            }
            public void onPageFinished(WebView v,String url){ready=isPlayerUrl(url);}
            public void onReceivedError(WebView v,WebResourceRequest req,WebResourceError error){
                if(req.isForMainFrame()) new AlertDialog.Builder(PlayerActivity.this).setMessage("Cannot load ANishare. Check your connection.").setPositiveButton("Retry",(d,w)->web.loadUrl(PAGE)).setNegativeButton("Close",(d,w)->finish()).show();
            }
        });
        web.addJavascriptInterface(new Bridge(),"ANishare");
        web.loadUrl(PAGE);
        if(Build.VERSION.SDK_INT>=33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=0)
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},4);
    }
    final class Bridge {
        @JavascriptInterface public void postMessage(String json){
            if(json==null || json.length()>65000)return;
            runOnUiThread(()->{
                if(!ready || !isPlayerUrl(web.getUrl()) || isFinishing())return;
                try{
                    JSONObject m=new JSONObject(json);
                    if("stop".equals(m.optString("type"))){
                        offer=null;
                        stopService(new Intent(PlayerActivity.this,ScreenService.class));
                    } else if("offer".equals(m.optString("type")) && offer==null && !ScreenService.running){
                        String sdp=m.getString("sdp");
                        if(!sdp.startsWith("v=0") || sdp.length()>45000)return;
                        offer=sdp;
                        MediaProjectionManager mgr=getSystemService(MediaProjectionManager.class);
                        startActivityForResult(mgr.createScreenCaptureIntent(),21);
                    }
                }catch(Exception e){offer=null;event("ended","Screen sharing unavailable on this phone.");}
            });
        }
    }
    protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code!=21 || offer==null)return;
        String sdp=offer;offer=null;
        if(result!=RESULT_OK || data==null){event("ended","Permission cancelled.");return;}
        try {
            startForegroundService(new Intent(this,ScreenService.class).putExtra("grant",data).putExtra("sdp",sdp));
        }catch(Exception e){event("ended","Keep the app visible while starting.");}
    }
    static void event(String kind,String data){
        PlayerActivity a=current.get();
        if(a!=null)a.runOnUiThread(()->{
            if(a.ready && !a.isDestroyed() && isPlayerUrl(a.web.getUrl()))
                a.web.evaluateJavascript("window.playerEvent("+JSONObject.quote(kind)+","+JSONObject.quote(data)+")",null);
        });
    }
    @Override public void onBackPressed(){
        if(ScreenService.running)new AlertDialog.Builder(this).setMessage("Stop the broadcast and exit?").setPositiveButton("Stop",(d,w)->finish()).setNegativeButton("Keep sharing",null).show();
        else finish();
    }
    protected void onDestroy(){
        ready=false;
        if(isFinishing())stopService(new Intent(this,ScreenService.class));
        web.removeJavascriptInterface("ANishare");
        web.destroy();
        super.onDestroy();
    }
}
