"""Browser integration. Exercise the real signing, approval and WebRTC path with a synthetic camera-free sender."""
from playwright.sync_api import sync_playwright
import os
base='http://127.0.0.1:8932'
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.getenv('CHROME'),args=['--autoplay-policy=no-user-gesture-required','--disable-features=WebRtcHideLocalIpsWithMdns','--allow-loopback-in-peer-connection'])
    hp=b.new_page(viewport={'width':375,'height':810})
    vp=b.new_page()
    errors=[]
    for page in [hp,vp]:
        page.set_default_timeout(35000)
        page.on('pageerror',lambda e: errors.append(str(e)))
    hp.add_init_script("""window.ANishare={async postMessage(data){
        const m=JSON.parse(data);
        if(m.type==="stop"){window.pc?.close();return}
        if(!window.approved)throw Error("Unapproved screen");
        const pc=window.pc=new RTCPeerConnection();
        pc.ondatachannel=ev=>{
           window.session=ev.channel;
           session.onmessage=e=>{if(JSON.parse(e.data).t==="video-live")playerEvent("live","")};
        };
        const canvas=window.canvas=document.createElement("canvas");
        canvas.width=480;canvas.height=270;
        const g=canvas.getContext('2d');
        setInterval(()=>{g.fillStyle=window.changed?"#0000ee":"#ee0000";g.fillRect(0,0,480,270);g.fillStyle="white";g.fillText(String(Date.now()),20,30)},70);
        const stream=canvas.captureStream(15);
        pc.addTrack(stream.getVideoTracks()[0],stream);
        await pc.setRemoteDescription({type:"offer",sdp:m.sdp});
        await pc.setLocalDescription(await pc.createAnswer());
        for(let i=0;i<45&&pc.iceGatheringState!=="complete";i++)await new Promise(r=>setTimeout(r,100));
        playerEvent("answer",pc.localDescription.sdp)
    }}""")
    hp.goto(base+'/player.html');vp.goto(base+'/Connect.html')
    for accept in [False,True]:
        hp.locator('#start').click()
        hp.locator('#key').wait_for()
        key=hp.locator('#key').inner_text()
        assert key.isdigit() and len(key)==6
        vp.locator('#invitation').fill(key)
        vp.locator('#connect').click()
        hp.locator('#verification').wait_for()
        assert hp.locator('#verification').inner_text()==vp.locator('#viewer-code').inner_text()
        assert not hp.evaluate('!!window.pc')
        if not accept:
            hp.locator('#deny').click()
            assert not hp.evaluate('!!window.pc')
            vp.locator('#stop').click()
            continue
        hp.evaluate('window.approved=true')
        hp.locator('#approve').click()
        hp.wait_for_function("document.getElementById('state').textContent==='Screen live'")
        assert vp.locator('.file-panel').is_hidden()
        check="""(channel)=>{const c=document.createElement('canvas'), g=c.getContext('2d');
            g.drawImage(document.querySelector('video'),0,0,100,100);
            return g.getImageData(50,50,1,1).data[channel]>180}"""
        vp.wait_for_function(check,arg=0)
        hp.evaluate("window.changed=true")
        vp.wait_for_function(check,arg=2)
        vp.locator('#fullscreen-toggle').click()
        vp.wait_for_function('!!document.fullscreenElement')
        hp.locator('#stop').click()
        vp.locator('#stop').wait_for(state='hidden')
    assert not errors,errors
    print("Denied and approved sessions, two distinct frames, fullscreen, stop passed")
    b.close()
