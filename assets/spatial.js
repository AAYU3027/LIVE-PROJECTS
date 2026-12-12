(() => {
    "use strict";
    const root = document.documentElement;
    const sound = document.querySelector("#sound");
    const tilt = document.querySelector("#tilt");
    const clamp = n => Math.max(-1, Math.min(1,n));
    const controls = "button,a[href],summary,label[for]";
    let context, master, panner, enabled = false, lastTone = -1;
    const Audio = window.AudioContext || window.webkitAudioContext;
    sound.hidden = !Audio;

    // Arm silently in a trusted gesture. Create the soundscape only on opt-in.
    function unlock() {
        if (!Audio || document.hidden || (context && !enabled && master)) return;
        try {
            context ||= new Audio();
            if (context.state !== "running") context.resume().catch(() => {});
            if (!enabled) {
                clearTimeout(sleep);
                sleep = setTimeout(() => { if (!enabled) context.suspend().catch(()=>{}); },500);
            }
        } catch { sound.title = "Audio unavailable"; }
    }
    for (const type of ["pointerdown","touchend","keydown","click"])
        window.addEventListener(type,unlock,{once:true,capture:true,passive:true});

    function atmosphere() {
        master = context.createGain();
        master.gain.value = 0;
        master.connect(context.destination);
        panner = context.createPanner();
        panner.panningModel = "HRTF";
        panner.connect(master);
        // A slow, detuned open chord. No audio download or hero-video dependency.
        for (const [i,hz] of [146.83,220,293.94,369.99,440.3].entries()) {
            const tone = context.createOscillator(), volume = context.createGain();
            const wave = context.createOscillator(), depth = context.createGain();
            tone.frequency.value = hz;
            volume.gain.value = .029/(1+i*.4);
            wave.frequency.value = .045+i*.014;
            depth.gain.value = volume.gain.value*.87;
            wave.connect(depth).connect(volume.gain);
            tone.connect(volume).connect(panner);
            wave.start(); tone.start();
        }
        pan(0,-1);
    }
    function pan(x,y) {
        if (!panner || !enabled) return;
        const t = context.currentTime;
        panner.positionX.setTargetAtTime(1.3*x,t,.065);
        panner.positionY.setTargetAtTime(.25,t,.065);
        panner.positionZ.setTargetAtTime(1.3*y,t,.065);
    }
    function chime(click) {
        if (!enabled || !master || document.hidden) return;
        const t = context.currentTime;
        if (!click && t-lastTone < .1) return;
        lastTone = t;
        const note = context.createOscillator(), env = context.createGain();
        note.frequency.value = click ? 660 : 880;
        note.frequency.exponentialRampToValueAtTime(click ? 990 : 988,t+.07);
        env.gain.value = 0;
        env.gain.linearRampToValueAtTime(click ? .027 : .012,t+.007);
        env.gain.exponentialRampToValueAtTime(.0001,t+.14);
        note.connect(env).connect(master);
        note.start(); note.stop(t+.15);
    }
    let sleep;
    sound.onclick = () => {
        if (!context) unlock();
        if (!context) return;
        if (!enabled && context.state !== "running") context.resume().catch(() => {});
        clearTimeout(sleep);
        enabled = !enabled;
        if (!master) atmosphere();
        master.gain.setTargetAtTime(enabled ? .75 : 0,context.currentTime,.025);
        if (!enabled) sleep = setTimeout(() => context.suspend().catch(()=>{}),170);
        sound.setAttribute("aria-pressed",String(enabled));
        sound.title = enabled ? "Mute spatial audio" : "Enable spatial audio";
        sound.setAttribute("aria-label",sound.title);
    };
    document.addEventListener("pointerover",e => {
        const item = e.target.closest(controls);
        if (item && !item.contains(e.relatedTarget) && e.pointerType === "mouse") chime(false);
    });
    document.addEventListener("click",e => {if(e.target.closest(controls)) chime(true);});

    const canvas = document.querySelector("#ripples");
    const ink = canvas.getContext("2d");
    const bursts = [];
    let paint, lastBurst = -100;
    // Limit compositing to a small patch around the pointer, even on 4K screens.
    let left, top, size;
    function position(x,y) {
        if (!size) {
            size = 380;
            const scale = Math.min(1.5,devicePixelRatio);
            canvas.width = canvas.height = Math.round(size*scale);
            canvas.style.width = canvas.style.height = size+"px";
            ink.setTransform(scale,0,0,scale,0,0);
        }
        if (left == null || Math.abs(x-left-size/2)>108 || Math.abs(y-top-size/2)>80) {
            left = Math.round(x-size/2);
            top = Math.round(y-size/2);
            canvas.style.translate = left+"px "+top+"px";
        }
    }
    function draw(now) {
        ink.clearRect(0,0,size,size);
        while (bursts.length && now-bursts[0].time >= 610) bursts.shift();
        for (const b of bursts) {
            const t = Math.max(0,(now-b.time)/610), r = b.radius*(1-(1-t)**3);
            ink.globalAlpha = (1-t)**2;
            ink.beginPath(); ink.arc(b.x-left,b.y-top,2+r,0,Math.PI*2);
            ink.strokeStyle = "#65cbff55"; ink.lineWidth = 6; ink.stroke();
            ink.strokeStyle = "#d3faff"; ink.lineWidth = 1.6; ink.stroke();
            for(let i=0;i<7;i++) {
                const a = i*.898+b.time, d = r*(.65+i*.12);
                ink.fillStyle = i%2 ? "#fff1ac" : "#75dfff";
                ink.beginPath(); ink.arc(b.x-left+Math.cos(a)*d,b.y-top+Math.sin(a)*d-30*t,2.3-t,0,Math.PI*2); ink.fill();
            }
        }
        paint = bursts.length ? requestAnimationFrame(draw) : 0;
    }
    function burst(e,drag) {
        if (paused || !ink || document.querySelector("dialog[open]")) return;
        const time = performance.now();
        if (drag && time-lastBurst < 62) return;
        lastBurst = time;
        position(e.clientX,e.clientY);
        if (bursts.length >= 10) return;
        bursts.push({time,x:e.clientX,y:e.clientY,radius:drag ? 24 : 52});
        if (!paint) paint = requestAnimationFrame(draw);
    }

    const cards = [...document.querySelectorAll(".platforms article,.setup-flow li,.privacy > div")];
    const buttons = [...document.querySelectorAll(".dock a,.launch,#play-demo,.art-open,.scenes button")];
    const springs = new Map();
    let animation, prev, current;
    function spring(now) {
        const dt = Math.min(2,(now-prev)/16.67 || 1);
        prev = now;
        for (const [el,s] of springs) {
            for (const k of ["x","y"]) {
                const v = "v"+k;
                s[v] = (s[v]+(s["to"+k]-s[k])*.17*dt)*.55**dt;
                s[k] += s[v]*dt;
            }
            el.style.translate = s.x+"px "+s.y+"px";
            if (Math.abs(s.vx)+Math.abs(s.vy)+Math.abs(s.x-s.tox)+Math.abs(s.y-s.toy)<.025) {
                if (!s.tox && !s.toy) el.style.translate = "";
                springs.delete(el);
            }
        }
        animation = springs.size ? requestAnimationFrame(spring) : 0;
    }
    function pull(el,x,y) {
        const pos = el.style.translate.split(" ");
        const s = springs.get(el) || {x:parseFloat(pos[0])||0,y:parseFloat(pos[1])||0,vx:0,vy:0};
        s.tox = x*7; s.toy = y*5;
        springs.set(el,s);
        if (!animation) {prev=performance.now(); animation=requestAnimationFrame(spring);}
    }
    function shine(el,x,y) {
        el.classList.add("lit");
        el.style.transform = "perspective(850px) rotateX("+(-5*y)+"deg) rotateY("+(6*x)+"deg)";
        el.style.setProperty("--sx",50+x*50+"%");
        el.style.setProperty("--sy",50+y*50+"%");
    }
    function reset(el) {
        el.classList.remove("lit");
        el.style.transform = "";
        if (current === el) current = null;
    }
    for (const el of [...cards,...buttons]) {
        const card = cards.includes(el);
        if (card) el.classList.add("prism");
        function move(e) {
            if (paused) return;
            const box = el.getBoundingClientRect();
            const x = clamp(2*(e.clientX-box.left)/box.width-1);
            const y = clamp(2*(e.clientY-box.top)/box.height-1);
            if (card) { current = el; shine(el,x,y); }
            else pull(el,x,y);
        }
        el.addEventListener("pointermove",move,{passive:true});
        el.addEventListener("pointerdown",move,{passive:true});
        for (const type of ["pointerleave","pointercancel","pointerup"]) el.addEventListener(type,() => {
            if (!paused) card ? reset(el) : pull(el,0,0);
        });
    }
    function view(x,y) {
        if (!paused && !hero.classList.contains("still"))
            hero.dispatchEvent(new CustomEvent("viewpoint",{detail:{x,y}}));
    }
    function point(e) {
        const x = 2*e.clientX/innerWidth-1, y = 2*e.clientY/innerHeight-1;
        pan(x,y); view(x,y);
        if (e.target !== motion && (e.buttons || e.type === "pointerdown")) burst(e,e.type === "pointermove");
    }
    window.addEventListener("pointerdown",point,{passive:true});
    window.addEventListener("pointermove",point,{passive:true});
    window.addEventListener("pointercancel",()=>view(0,0));
    window.addEventListener("pointerup",e=>{if(e.pointerType!=="mouse") view(0,0);});
    document.documentElement.addEventListener("pointerleave",()=>view(0,0));

    const orientation = window.DeviceOrientationEvent;
    tilt.hidden = !orientation || !navigator.maxTouchPoints;
    let origin, gyro = false;
    const visible = new Set();
    const observer = new IntersectionObserver(entries => {
        for (const entry of entries) entry.isIntersecting ? visible.add(entry.target) : visible.delete(entry.target);
    });
    cards.forEach(el => observer.observe(el));
    function orient(e) {
        if (!gyro || paused || document.hidden || e.beta == null || e.gamma == null) return;
        origin ||= [e.gamma,e.beta];
        const x = clamp((e.gamma-origin[0])/23), y = clamp((e.beta-origin[1])/23);
        view(x,y);
        for (const card of visible) if (current !== card && gyro) shine(card,x*.65,y*.65);
    }
    function gyroOff() {
        window.removeEventListener("deviceorientation",orient);
        gyro = false; origin = null;
        tilt.setAttribute("aria-pressed","false");
        cards.forEach(reset); view(0,0);
    }
    tilt.onclick = async () => {
        if (gyro) return gyroOff();
        try {
            if (orientation.requestPermission && await orientation.requestPermission() !== "granted") throw Error();
            if (paused) return;
            gyro = true;
            tilt.setAttribute("aria-pressed","true");
            window.addEventListener("deviceorientation",orient);
        } catch { tilt.textContent = "Tilt blocked"; tilt.disabled = true; }
    };

    let lenis, scene;
    const tick = seconds => lenis.raf(seconds*1000);
    function sync() {
        if (paused) {
            gyroOff();
            cancelAnimationFrame(animation); animation = 0;
            springs.clear(); buttons.forEach(el => el.style.translate = "");
            cancelAnimationFrame(paint); paint = 0; bursts.length = 0;
            canvas.width = canvas.height = 1; size = 0;
            if (lenis) {
                gsap.ticker.remove(tick);
                scene.revert(); lenis.destroy(); lenis = null;
            }
        } else if (!lenis && window.Lenis && window.gsap && window.ScrollTrigger) {
            gsap.registerPlugin(ScrollTrigger);
            lenis = new Lenis({autoRaf:false,lerp:.115,prevent:el => el.matches("textarea,dialog")});
            lenis.on("scroll",ScrollTrigger.update);
            gsap.ticker.add(tick);
            scene = gsap.context(() => {
                for (const el of document.querySelectorAll(".platforms,.features h2,.setup-flow,.privacy,.review-section")) {
                    gsap.fromTo(el,{opacity:.58,y:24},{opacity:1,y:0,ease:"none",
                        scrollTrigger:{trigger:el,start:"top 99%",end:"top 76%",scrub:true}});
                }
            });
        }
    }
    let last = paused;
    new MutationObserver(() => {
        if (last !== paused) {last = paused; sync();}
    }).observe(root,{attributeFilter:["class"]});
    document.addEventListener("visibilitychange",() => {
        if (document.hidden) context?.suspend().catch(()=>{});
        else if (enabled) unlock();
    });
    sync();
})();
