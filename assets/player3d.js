(() => {
    const canvas = document.querySelector("#player-gl");
    const banner = document.querySelector(".banner");
    const rig = document.querySelector("#stage3d-rig");
    const mediaButtons = [...document.querySelectorAll("[data-player-media]")];
    const videos = [...document.querySelectorAll(".stage3d-video")];
    const imgs = [...document.querySelectorAll(".stage3d-img")];
    const motionBtn = document.querySelector("#player-motion");
    const tabButtons = [...document.querySelectorAll("[data-platform-tab]")];
    const tabPanels = [...document.querySelectorAll("[data-platform-panel]")];
    const copyHashBtn = document.querySelector("#copy-sha");
    const copyFeedback = document.querySelector("#sha-feedback");
    const checksumEl = document.querySelector("#checksum");
    const diagList = document.querySelector("#player-diag");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");

    const native = !!(window.ANishare || window.webkit?.messageHandlers?.player);
    if (native) {
        for (const video of videos) video.pause();
        return;
    }
    let manual = false;
    try { manual = localStorage.getItem("reduce-effects") === "1"; } catch {}
    let paused = manual || reduced.matches;
    let visible = true;
    let pointerX = 0;
    let pointerY = 0;
    let currentMedia = "video";

    function syncVideos() {
        const shouldPlay = visible && currentMedia === "video" && !paused && !reduced.matches && !document.hidden;
        for (const v of videos) {
            v.hidden = currentMedia !== "video";
            if (shouldPlay) v.play().catch(() => {});
            else v.pause();
        }
        for (const img of imgs) {
            img.hidden = currentMedia === "video";
        }
    }

    function updateMotionUI() {
        document.documentElement.classList.toggle("player-motion-off", paused);
        if (motionBtn) {
            motionBtn.disabled = reduced.matches;
            motionBtn.textContent = reduced.matches ? "Motion off · device setting" : paused ? "Play 3D motion" : "Pause 3D motion";
            motionBtn.setAttribute("aria-pressed", String(paused));
        }
        if (paused && rig) {
            rig.style.removeProperty("--rx");
            rig.style.removeProperty("--ry");
        }
        syncVideos();
    }

    if (motionBtn) {
        motionBtn.addEventListener("click", () => {
            manual = !manual;
            try { localStorage.setItem("reduce-effects", manual ? "1" : "0"); } catch {}
            paused = manual || reduced.matches;
            updateMotionUI();
            syncGL();
        });
    }

    reduced.addEventListener("change", () => {
        paused = manual || reduced.matches;
        updateMotionUI();
        syncGL();
    });

    // Interactive 3D media switcher (Video + 3D Artwork scenes)
    for (const btn of mediaButtons) {
        btn.addEventListener("click", () => {
            const mode = btn.dataset.playerMedia;
            const src = btn.dataset.playerSrc;
            currentMedia = mode === "video" ? "video" : "image";
            for (const b of mediaButtons) {
                b.setAttribute("aria-pressed", String(b === btn));
            }
            if (currentMedia === "image" && src) {
                for (const img of imgs) img.src = src;
            }
            syncVideos();
        });
    }

    // Pointer-reactive 3D stage tilt + card 3D hover tilt
    const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;
    if (finePointer && banner && rig) {
        banner.addEventListener("pointermove", (e) => {
            if (paused || reduced.matches || e.pointerType !== "mouse") return;
            const r = banner.getBoundingClientRect();
            if (!r.width || !r.height) return;
            pointerX = ((e.clientX - r.left) / r.width) * 2 - 1;
            pointerY = ((e.clientY - r.top) / r.height) * 2 - 1;
            rig.style.setProperty("--rx", `${(-pointerY * 8).toFixed(2)}deg`);
            rig.style.setProperty("--ry", `${(pointerX * 11).toFixed(2)}deg`);
        }, { passive: true });
        banner.addEventListener("pointerleave", () => {
            pointerX = 0;
            pointerY = 0;
            rig.style.removeProperty("--rx");
            rig.style.removeProperty("--ry");
        });
    }

    if (finePointer) {
        const cards = document.querySelectorAll(".tilt-card");
        for (const card of cards) {
            card.addEventListener("pointermove", (e) => {
                if (paused || reduced.matches || e.pointerType !== "mouse") return;
                const r = card.getBoundingClientRect();
                if (!r.width || !r.height) return;
                const nx = (e.clientX - r.left) / r.width;
                const ny = (e.clientY - r.top) / r.height;
                const rx = (0.5 - ny) * 7;
                const ry = (nx - 0.5) * 9;
                card.style.setProperty("--crx", `${rx.toFixed(2)}deg`);
                card.style.setProperty("--cry", `${ry.toFixed(2)}deg`);
                card.style.setProperty("--cgx", `${(nx * 100).toFixed(1)}%`);
                card.style.setProperty("--cgy", `${(ny * 100).toFixed(1)}%`);
            }, { passive: true });
            card.addEventListener("pointerleave", () => {
                card.style.removeProperty("--crx");
                card.style.removeProperty("--cry");
            });
        }
    }

    // Platform tabs (auto-select from URL hash or OS)
    function selectTab(target) {
        if (!tabButtons.length) return;
        for (const btn of tabButtons) {
            const active = btn.dataset.platformTab === target;
            btn.setAttribute("aria-selected", String(active));
        }
        for (const panel of tabPanels) {
            panel.hidden = target !== "all" && panel.dataset.platformPanel !== target;
        }
    }

    for (const btn of tabButtons) {
        btn.addEventListener("click", () => selectTab(btn.dataset.platformTab));
    }

    const ua = navigator.userAgent || "";
    const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/i.test(ua);
    const hashTab = location.hash === "#ios" ? "ios" : location.hash === "#android" ? "android" : location.hash === "#browser" ? "browser" : "";
    selectTab(hashTab || (isIOS ? "ios" : isAndroid ? "android" : "all"));
    window.addEventListener("hashchange", () => {
        if (location.hash === "#ios" || location.hash === "#android" || location.hash === "#browser") {
            selectTab(location.hash.slice(1));
        }
    });

    // Copy APK SHA-256 checksum
    if (copyHashBtn && checksumEl) {
        copyHashBtn.addEventListener("click", async () => {
            const hash = checksumEl.textContent.trim();
            try {
                await navigator.clipboard.writeText(hash);
                if (copyFeedback) copyFeedback.textContent = "SHA-256 copied to clipboard.";
            } catch {
                if (copyFeedback) copyFeedback.textContent = "Select and copy the SHA-256 text above.";
            }
        });
    }

    // Live browser capability diagnostics
    if (diagList) {
        const checks = [
            ["WebRTC PeerConnection", typeof window.RTCPeerConnection === "function"],
            ["Web Crypto (ECDSA / AES-GCM)", Boolean(window.isSecureContext && crypto?.subtle)],
            ["Screen Capture (Browser)", typeof navigator.mediaDevices?.getDisplayMedia === "function"],
            ["Native App Bridge", Boolean(window.ANishare || window.webkit?.messageHandlers?.player)]
        ];
        diagList.replaceChildren(...checks.map(([label, ok]) => {
            const li = document.createElement("li");
            li.className = ok ? "diag-ok" : "diag-warn";
            const name = document.createElement("span");
            name.textContent = label;
            const badge = document.createElement("strong");
            badge.textContent = ok ? "Ready" : "Use native/desktop";
            li.append(name, badge);
            return li;
        }));
    }

    // Self-hosted WebGL 3D grid + particle shader for player hero banner
    let drawGL = null;
    let glRaf = 0;
    let glLast = 0;
    let glElapsed = 0;

    function initGL() {
        if (!canvas || !banner) return null;
        const gl = canvas.getContext("webgl", { alpha: true, antialias: true, powerPreference: "low-power" });
        if (!gl) return null;
        const program = gl.createProgram();
        const addShader = (type, src) => {
            const sh = gl.createShader(type);
            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
            gl.attachShader(program, sh);
            gl.deleteShader(sh);
        };
        addShader(gl.VERTEX_SHADER, `
            attribute vec3 position;
            uniform vec2 cam;
            uniform float time, ratio, stars;
            varying float glow;
            void main() {
                vec3 p = position;
                float wave = sin(3.6 * p.x + time + p.z * 2.2 + cam.x);
                if (stars > 0.5) {
                    p.y += 0.08 * sin(time * 0.7 + p.x * 10.0);
                    glow = 0.45 + 0.35 * sin(time * 1.9 + p.z * 60.0);
                } else {
                    p.y += 0.10 * wave + cam.y * 0.05;
                    glow = 0.16 + 0.07 * wave;
                }
                float dz = 1.0 + p.z;
                p.xy += cam * vec2(0.14, -0.10) * p.z;
                gl_Position = vec4(p.xy, 0.0, dz);
                gl_PointSize = ratio * (2.6 + glow * 2.2) / dz;
            }
        `);
        addShader(gl.FRAGMENT_SHADER, `
            precision mediump float;
            uniform float stars;
            varying float glow;
            void main() {
                float a = glow;
                if (stars > 0.5) a *= 1.0 - smoothstep(0.1, 0.5, length(gl_PointCoord - 0.5));
                gl_FragColor = vec4(mix(vec3(0.42, 0.80, 1.0), vec3(1.0, 0.87, 0.52), stars), a);
            }
        `);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
        gl.useProgram(program);

        const verts = [];
        for (let i = 0; i < 110; i++) verts.push(Math.random() * 3.6 - 1.8, Math.random() * 2.6 - 1.3, Math.random());
        const pushGrid = (i, j) => verts.push(i / 8 - 2, -0.82 + j * 0.02, j * 0.07);
        for (let j = 0; j <= 10; j++) {
            for (let i = 0; i <= 32; i++) {
                if (i < 32) { pushGrid(i, j); pushGrid(i + 1, j); }
                if (j < 10) { pushGrid(i, j); pushGrid(i, j + 1); }
            }
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
        const pos = gl.getAttribLocation(program, "position");
        gl.enableVertexAttribArray(pos);
        gl.vertexAttribPointer(pos, 3, gl.FLOAT, false, 0, 0);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

        const uTime = gl.getUniformLocation(program, "time");
        const uCam = gl.getUniformLocation(program, "cam");
        const uStars = gl.getUniformLocation(program, "stars");
        const uRatio = gl.getUniformLocation(program, "ratio");

        const resize = () => {
            const scale = Math.min(devicePixelRatio || 1, 1.5);
            const w = Math.max(1, banner.clientWidth);
            const h = Math.max(1, banner.clientHeight);
            canvas.width = Math.round(w * scale);
            canvas.height = Math.round(h * scale);
            gl.viewport(0, 0, canvas.width, canvas.height);
            gl.uniform1f(uRatio, scale);
        };
        if ("ResizeObserver" in window) new ResizeObserver(resize).observe(banner);
        resize();

        return (t) => {
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.uniform1f(uTime, t);
            gl.uniform2f(uCam, pointerX, pointerY);
            gl.uniform1f(uStars, 0);
            gl.drawArrays(gl.LINES, 110, verts.length / 3 - 110);
            gl.uniform1f(uStars, 1);
            gl.drawArrays(gl.POINTS, 0, 110);
        };
    }

    function glTick(now) {
        if (!visible || paused || reduced.matches || document.hidden || document.body.classList.contains("native")) {
            glRaf = 0;
            return;
        }
        if (now - glLast >= 32) {
            glElapsed += Math.min(now - glLast, 64) / 1000;
            glLast = now;
            if (drawGL) drawGL(glElapsed);
        }
        glRaf = requestAnimationFrame(glTick);
    }

    function syncGL() {
        cancelAnimationFrame(glRaf);
        glRaf = 0;
        if (!visible || paused || reduced.matches || document.hidden || document.body.classList.contains("native")) return;
        if (drawGL === null) {
            try { drawGL = initGL(); } catch { drawGL = undefined; }
        }
        if (drawGL) glRaf = requestAnimationFrame(glTick);
    }

    if (banner && window.IntersectionObserver) {
        new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting;
            syncVideos();
            syncGL();
        }).observe(banner);
    }
    document.addEventListener("visibilitychange", () => {
        syncVideos();
        syncGL();
    });
    updateMotionUI();
    syncGL();
})();
