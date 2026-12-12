// Each peer gathers with one server, so only a server-reflexive candidate proves a response.
export function fastestStun(signal, timeout = 3200) {
    const servers = ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"];
    return new Promise(resolve => {
        const peers = [];
        let remaining = servers.length;
        let done = false;
        const stop = () => finish("");
        const timer = setTimeout(stop, timeout);
        function finish(url) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            signal.removeEventListener("abort", stop);
            for (const pc of peers) {
                pc.onicecandidate = null;
                pc.close();
            }
            resolve(url);
        }
        if (signal.aborted) return stop();
        signal.addEventListener("abort", stop, {once:true});
        for (const url of servers) {
            void (async () => {
                let completed = false;
                function unavailable() {
                    if (completed || done) return;
                    completed = true;
                    if (--remaining === 0) stop();
                }
                try {
                    const pc = new RTCPeerConnection({iceServers:[{urls:url}]});
                    peers.push(pc);
                    pc.onicecandidate = ({candidate}) => {
                        if (candidate?.type === "srflx") finish(url);
                        else if (!candidate) unavailable();
                    };
                    pc.createDataChannel("discovery");
                    const offer = await pc.createOffer();
                    if (!done) await pc.setLocalDescription(offer);
                } catch { unavailable(); }
            })();
        }
    });
}
