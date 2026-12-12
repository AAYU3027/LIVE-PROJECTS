package app.anishare.player;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.media.projection.MediaProjection;
import android.os.*;
import android.util.DisplayMetrics;
import android.view.WindowManager;
import java.nio.ByteBuffer;
import java.util.*;
import org.webrtc.*;
import org.json.JSONObject;

public final class ScreenService extends Service implements PeerConnection.Observer {
    static volatile boolean running;
    final Handler main=new Handler(Looper.getMainLooper());
    final List<DataChannel> channels=new ArrayList<>();
    PeerConnectionFactory factory;
    PeerConnection pc;
    EglBase egl;
    ScreenCapturerAndroid capture;
    SurfaceTextureHelper helper;
    VideoSource source;
    VideoTrack track;
    boolean answered,live,ending;
    String reason="Sharing stopped.";
    public IBinder onBind(Intent i){return null;}
    public int onStartCommand(Intent i,int flags,int startId){
        if(i==null || "stop".equals(i.getAction())){stopSelf();return START_NOT_STICKY;}
        if(running)return START_NOT_STICKY;
        running=true;
        try {
            NotificationManager nm=getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel("share","Screen broadcast",NotificationManager.IMPORTANCE_LOW));
            int opts=PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE;
            PendingIntent stop=PendingIntent.getService(this,2,new Intent(this,ScreenService.class).setAction("stop"),opts);
            Notification notice=new Notification.Builder(this,"share").setSmallIcon(android.R.drawable.ic_menu_share)
                .setContentTitle("ANishare player • Screen sharing").setContentText("Your selected screen is being shared. Tap Stop to end.")
                .setContentIntent(PendingIntent.getActivity(this,1,new Intent(this,PlayerActivity.class),opts))
                .setOngoing(true).addAction(new Notification.Action.Builder(null,"Stop",stop).build()).build();
            startForeground(7,notice,ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
            Intent grant=Build.VERSION.SDK_INT>=33 ? i.getParcelableExtra("grant",Intent.class) : i.getParcelableExtra("grant");
            start(grant,i.getStringExtra("sdp"));
            main.postDelayed(()->{if(!live)end("No video confirmation. Check Wi-Fi and reconnect.");},90000);
        }catch(Exception e){end("Capture could not start. Grant permission and try again.");}
        return START_NOT_STICKY;
    }
    void start(Intent grant,String offer){
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(getApplicationContext()).createInitializationOptions());
        egl=EglBase.create();
        factory=PeerConnectionFactory.builder().setVideoEncoderFactory(new DefaultVideoEncoderFactory(egl.getEglBaseContext(),true,true))
            .setVideoDecoderFactory(new DefaultVideoDecoderFactory(egl.getEglBaseContext())).createPeerConnectionFactory();
        PeerConnection.RTCConfiguration cfg=new PeerConnection.RTCConfiguration(Arrays.asList(
            PeerConnection.IceServer.builder("stun:stun.cloudflare.com:3478").createIceServer(),
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer()));
        cfg.sdpSemantics=PeerConnection.SdpSemantics.UNIFIED_PLAN;
        pc=Objects.requireNonNull(factory.createPeerConnection(cfg,this));
        source=factory.createVideoSource(true);
        helper=SurfaceTextureHelper.create("ANishare capture",egl.getEglBaseContext());
        capture=new ScreenCapturerAndroid(grant,new MediaProjection.Callback(){
            public void onStop(){end("Android stopped screen capture.");}
            public void onCapturedContentResize(int w,int h){main.post(()->resize(w,h,false));}
        });
        capture.initialize(helper,getApplicationContext(),source.getCapturerObserver());
        dimensions(true);
        track=factory.createVideoTrack("screen",source);
        RtpSender sender=pc.addTrack(track,Collections.singletonList("player"));
        if(sender!=null){
            RtpParameters params=sender.getParameters();
            params.degradationPreference=RtpParameters.DegradationPreference.BALANCED;
            if(!params.encodings.isEmpty()){
                RtpParameters.Encoding enc=params.encodings.get(0);
                enc.maxBitrateBps=2500000;
                enc.minBitrateBps=350000;
                enc.maxFramerate=30;
            }
            sender.setParameters(params);
        }
        pc.setRemoteDescription(new SDP(){
            public void onSetSuccess(){run(()->pc.createAnswer(new SDP(){
                public void onCreateSuccess(SessionDescription answer){
                    run(()->pc.setLocalDescription(new SDP(){
                        public void onSetSuccess(){main.postDelayed(ScreenService.this::publish,3000);}
                    },answer));
                }
            },new MediaConstraints()));}
        },new SessionDescription(SessionDescription.Type.OFFER,offer));
    }
    void dimensions(boolean first){
        DisplayMetrics m=new DisplayMetrics();
        getSystemService(WindowManager.class).getDefaultDisplay().getRealMetrics(m);
        resize(m.widthPixels,m.heightPixels,first);
    }
    void resize(int w,int h,boolean first){
        if(ending || w<1 || h<1)return;
        double scale=Math.min(1,1600.0/Math.max(w,h));
        int x=((int)(w*scale))&~1, y=((int)(h*scale))&~1;
        if(x<2 || y<2)return;
        source.adaptOutputFormat(x,y,30);
        if(first)capture.startCapture(x,y,30);else capture.changeCaptureFormat(x,y,30);
    }
    public void onConfigurationChanged(Configuration c){
        super.onConfigurationChanged(c);
        if(capture!=null && Build.VERSION.SDK_INT<34)dimensions(false);
    }
    void run(Runnable task){main.post(()->{if(!ending)task.run();});}
    void publish(){
        if(ending || answered || pc==null)return;
        SessionDescription s=pc.getLocalDescription();
        if(s!=null){answered=true;PlayerActivity.event("answer",s.description);}
    }
    class SDP implements SdpObserver {
        public void onCreateSuccess(SessionDescription s){}
        public void onSetSuccess(){}
        public void onSetFailure(String s){end("Could not negotiate video.");}
        public void onCreateFailure(String s){end("Could not create a video answer.");}
    }
    public void onIceGatheringChange(PeerConnection.IceGatheringState s){
        if(s==PeerConnection.IceGatheringState.COMPLETE)run(this::publish);
    }
    public void onIceConnectionChange(PeerConnection.IceConnectionState s){
        if(s==PeerConnection.IceConnectionState.FAILED)end("Network connection lost.");
    }
    public void onDataChannel(DataChannel ch){
        run(()->{
            channels.add(ch);
            if(!"session".equals(ch.label()))return;
            ch.registerObserver(new DataChannel.Observer(){
                public void onBufferedAmountChange(long n){}
                public void onStateChange(){run(()->{if(ch.state()==DataChannel.State.CLOSED)end("Viewer left.");});}
                public void onMessage(DataChannel.Buffer b){
                    if(b.binary || b.data.remaining()>1024)return;
                    try{
                        byte[] raw=new byte[b.data.remaining()];b.data.get(raw);
                        JSONObject m=new JSONObject(new String(raw,"UTF-8"));
                        if("video-live".equals(m.optString("t")))run(()->{live=true;PlayerActivity.event("live","");});
                    }catch(Exception ignored){}
                }
            });
        });
    }
    void end(String message){run(()->{reason=message;ending=true;stopSelf();});}
    public void onDestroy(){
        ending=true;running=false;main.removeCallbacksAndMessages(null);
        if(capture!=null){try{capture.stopCapture();}catch(Exception ignored){}capture.dispose();}
        for(DataChannel ch:channels){if("session".equals(ch.label()))ch.unregisterObserver();ch.dispose();}
        if(pc!=null)pc.dispose();
        if(track!=null)track.dispose();
        if(source!=null)source.dispose();
        if(helper!=null)helper.dispose();
        if(factory!=null)factory.dispose();
        if(egl!=null)egl.release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        PlayerActivity.event("ended",reason);
        super.onDestroy();
    }
    public void onIceCandidate(IceCandidate c){}
    public void onIceCandidatesRemoved(IceCandidate[] c){}
    public void onSignalingChange(PeerConnection.SignalingState s){}
    public void onIceConnectionReceivingChange(boolean b){}
    public void onAddStream(MediaStream stream){}
    public void onRemoveStream(MediaStream stream){}
    public void onRenegotiationNeeded(){}
}
