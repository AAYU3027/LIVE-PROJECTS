import Foundation
import ReplayKit
import WebRTC

// Runs in the system's upload extension when the main app is suspended.
final class SampleHandler: RPBroadcastSampleHandler, RTCPeerConnectionDelegate, RTCDataChannelDelegate {
    private var id = ""
    private let queue = DispatchQueue(label:"app.anishare.signal")
    private var factory: RTCPeerConnectionFactory!
    private var peer: RTCPeerConnection?
    private var source: RTCVideoSource!
    private var capturer: RTCVideoCapturer!
    private var channels = [RTCDataChannel]()
    private var polling: DispatchSourceTimer?
    private var sent = false, live = false, stopped = false
    private var last: Double = -1
    private var width = 0
    override func broadcastStarted(withSetupInfo setupInfo: [String:NSObject]?) {
        let fields = (Shared.take("pending") ?? "").split(separator:"\n", maxSplits:2)
        guard fields.count == 3, UUID(uuidString:String(fields[0])) != nil,
              let start = Double(fields[1]), abs(Date().timeIntervalSince1970-start) < 70 else {
            fail("Pair a viewer in ANishare player first.");return
        }
        id = String(fields[0])
        RTCInitializeSSL()
        factory = RTCPeerConnectionFactory(encoderFactory:RTCDefaultVideoEncoderFactory(),decoderFactory:RTCDefaultVideoDecoderFactory())
        source = factory.videoSource()
        capturer = RTCVideoCapturer(delegate:source)
        let config = RTCConfiguration()
        config.sdpSemantics = .unifiedPlan
        config.iceServers = [RTCIceServer(urlStrings:["stun:stun.cloudflare.com:3478","stun:stun.l.google.com:19302"])]
        let c = RTCMediaConstraints(mandatoryConstraints:nil, optionalConstraints:nil)
        guard let pc = factory.peerConnection(with:config,constraints:c,delegate:self) else {fail("Could not start WebRTC.");return}
        peer = pc
        if let sender = pc.add(factory.videoTrack(with:source,trackId:"screen"),streamIds:["player"]) {
            let params = sender.parameters
            params.degradationPreference = NSNumber(value: RTCDegradationPreference.balanced.rawValue)
            for enc in params.encodings {
                enc.maxBitrateBps = NSNumber(value: 2_000_000)
                enc.minBitrateBps = NSNumber(value: 350_000)
                enc.maxFramerate = NSNumber(value: 24)
            }
            sender.parameters = params
        }
        let timer = DispatchSource.makeTimerSource(queue:queue)
        polling = timer
        timer.schedule(deadline:.now(),repeating:1)
        timer.setEventHandler { [weak self] in
            guard let self = self else {return}
            if Shared.take(self.id+"stop") != nil { self.fail("Sharing stopped.") }
            else if !self.live && Date().timeIntervalSince1970-start > 90 { self.fail("Viewer did not connect.") }
        }
        timer.resume()
        pc.setRemoteDescription(RTCSessionDescription(type:.offer,sdp:String(fields[2]))) { [weak self] err in
            guard let self = self, err == nil else {self?.fail("Invalid offer.");return}
            pc.answer(for:c) { answer,error in
                guard let answer = answer, error == nil else {self.fail("Could not answer.");return}
                pc.setLocalDescription(answer) { error in
                    if error != nil { self.fail("Could not set answer.");return }
                    self.queue.asyncAfter(deadline:.now()+3) { self.publish() }
                }
            }
        }
    }
    private func publish() {
        guard !sent,!stopped,let sdp = peer?.localDescription?.sdp else {return}
        do {try Shared.put(id+"answer",sdp);sent = true} catch {fail("Cannot deliver answer.")}
    }
    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with type:RPSampleBufferType) {
        guard type == .video, let buffer = CMSampleBufferGetImageBuffer(sampleBuffer), let source = source, let capturer = capturer else {return}
        let time = CMSampleBufferGetPresentationTimeStamp(sampleBuffer).seconds
        guard time.isFinite, time-last >= 1.0/24 else {return}
        last = time
        let w = CVPixelBufferGetWidth(buffer), h = CVPixelBufferGetHeight(buffer)
        if width != w {
            width = w
            let scale = min(1,1280.0/Double(max(w,h)))
            source.adaptOutputFormat(toWidth:Int32(Double(w)*scale) & ~1,height:Int32(Double(h)*scale) & ~1,fps:24)
        }
        let orientation = (CMGetAttachment(sampleBuffer,key:RPVideoSampleOrientationKey as CFString,attachmentModeOut:nil) as? NSNumber)?.intValue
        let degrees = [3:180,6:90,8:270][orientation ?? 1] ?? 0
        let frame = RTCVideoFrame(buffer:RTCCVPixelBuffer(pixelBuffer:buffer),rotation:RTCVideoRotation(rawValue:degrees) ?? ._0,timeStampNs:Int64(time*1e9))
        source.capturer(capturer,didCapture:frame)
    }
    override func broadcastFinished() { queue.async { self.cleanup("Broadcast ended.") } }
    private func cleanup(_ reason:String) {
        stopped = true
        polling?.cancel()
        peer?.close()
        peer = nil
        if !id.isEmpty {try? Shared.put(id+"ended",reason)}
    }
    private func fail(_ reason:String) {
        queue.async {
            if self.stopped {return}
            self.cleanup(reason)
            self.finishBroadcastWithError(NSError(domain:"ANishare",code:1,userInfo:[NSLocalizedDescriptionKey:reason]))
        }
    }
    func peerConnection(_ pc:RTCPeerConnection,didChange state:RTCIceGatheringState) {
        if state == .complete {queue.async {self.publish()}}
    }
    func peerConnection(_ pc:RTCPeerConnection,didChange state:RTCIceConnectionState) {
        if state == .failed {fail("Connection lost.")}
    }
    func peerConnection(_ pc:RTCPeerConnection,didOpen channel:RTCDataChannel) {
        channels.append(channel)
        channel.delegate = self
        dataChannelDidChangeState(channel)
    }
    func dataChannelDidChangeState(_ channel:RTCDataChannel) {
        if channel.label == "session" && channel.readyState == .closed {fail("Viewer disconnected.")}
    }
    func dataChannel(_ channel:RTCDataChannel,didReceiveMessageWith buffer:RTCDataBuffer) {
        guard channel.label == "session",buffer.data.count < 512,let msg = try? JSONSerialization.jsonObject(with:buffer.data) as? [String:Any] else {return}
        if msg["t"] as? String == "video-live" {
            queue.async { self.live = true;try? Shared.put(self.id+"live","") }
        }
    }
    func peerConnection(_ pc:RTCPeerConnection,didChange state:RTCSignalingState) {}
    func peerConnection(_ pc:RTCPeerConnection,didAdd stream:RTCMediaStream) {}
    func peerConnection(_ pc:RTCPeerConnection,didRemove stream:RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ pc:RTCPeerConnection) {}
    func peerConnection(_ pc:RTCPeerConnection,didGenerate candidate:RTCIceCandidate) {}
    func peerConnection(_ pc:RTCPeerConnection,didRemove candidates:[RTCIceCandidate]) {}
}
