(() => {
    const hero = document.querySelector(".hero");
    const canvas = document.querySelector("#constellation");
    const rig = document.querySelector("#sync-demo");
    const screens = rig.querySelectorAll("img");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const paused = () => reduced.matches || document.documentElement.classList.contains("motion-off");
    const idle = () => document.documentElement.classList.contains("opening") || paused() || hero.classList.contains("still") || document.hidden || document.querySelector("#art-dialog").open;
    const choices = [...document.querySelectorAll("[data-scene]")];
    rig.onclick = () => {
        const current = choices.findIndex(button => button.getAttribute("aria-pressed") === "true");
        choices[(current + 1) % choices.length].click();
    };
    new MutationObserver(() => {
        for (const img of screens) img.src = document.getElementById("scene").src;
    }).observe(hero, {attributes:true, attributeFilter:["data-art"]});

    let x = 0, y = 0, depth = 0;
    const picture = hero.querySelector("#hero-picture");
    const dust = hero.querySelector(".stardust");
    const movie = hero.querySelector("#aurora");
    const title = hero.querySelector(".billboard");
    let frameId;
    function place() {
        frameId = 0;
        if (idle()) return;
        rig.style.setProperty("--yaw", (x * 13 - 10) + "deg");
        rig.style.setProperty("--pitch", (4 - y * 9) + "deg");
        picture.style.translate = movie.style.translate = (-x*8)+"px "+(depth*38-y*7)+"px";
        dust.style.translate = (x*14)+"px "+(y*12-depth*10)+"px";
        title.style.translate = (x*5)+"px "+(y*4-depth*18)+"px";
    }
    function schedule() { if (!frameId && !idle()) frameId = requestAnimationFrame(place); }
    hero.addEventListener("viewpoint", e => {
        x = e.detail.x;
        y = e.detail.y;
        schedule();
    });
    function scrollDepth(){
        depth = Math.min(1, Math.max(0, scrollY / hero.offsetHeight));
        schedule();
    }
    window.addEventListener("scroll", scrollDepth, {passive:true});
    // A small perspective-projected point field and wire surface share one shader.
    function renderer() {
        const gl = canvas.getContext("webgl",{alpha:true,antialias:false,powerPreference:"low-power"});
        if (!gl) return null;
        const program = gl.createProgram();
        function shader(type, source) {
            const part = gl.createShader(type);
            gl.shaderSource(part,source);
            gl.compileShader(part);
            if (!gl.getShaderParameter(part,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(part));
            gl.attachShader(program,part);
            gl.deleteShader(part);
        }
        shader(gl.VERTEX_SHADER, `
            attribute vec3 position;
            uniform vec3 camera;
            uniform float time, ratio; uniform mediump float stars;
            varying mediump float light;
            void main() {
                vec3 p = position;
                float wave = sin(4.0*p.x + time + p.z*2.0 + camera.x);
                if (stars > 0.5) {
                    p.y += 0.09*sin(time*0.6+p.x*12.0);
                    p.x += 0.03*cos(time+p.y*7.0);
                    light = 0.45 + 0.38*sin(time*1.8+p.z*75.0);
                } else {
                    p.y += 0.12*wave + 0.045*cos(p.x*8.0-time) + camera.y*0.06;
                    light = 0.13 + 0.06*wave;
                }
                float distanceZ = 1.0 + p.z;
                p.xy += (camera.xy*vec2(0.15,-0.12)+vec2(0.0,camera.z*0.24))*p.z;
                gl_Position = vec4(p.xy,0.0,distanceZ);
                gl_PointSize = ratio * (2.7 + light*2.0)/distanceZ;
            }`);
        shader(gl.FRAGMENT_SHADER, `
            precision mediump float;
            uniform float stars;
            varying mediump float light;
            void main() {
                float alpha = light;
                if(stars>0.5) alpha *= 1.0-smoothstep(0.10,0.5,length(gl_PointCoord-0.5));
                gl_FragColor=vec4(mix(vec3(0.52,0.85,1.0),vec3(1.0,0.9,0.58),stars),alpha);
            }`);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
        gl.useProgram(program);
        const vertices = [];
        for(let i=0;i<150;i++) vertices.push(Math.random()*3.8-1.9,Math.random()*3.5-1.75,Math.random());
        function grid(i,j) { vertices.push(i/10-2,-0.87+j*0.016,j*0.062); }
        for(let j=0;j<=12;j++) for(let i=0;i<=40;i++){
            if(i<40){ grid(i,j); grid(i+1,j); }
            if(j<12){ grid(i,j); grid(i,j+1); }
        }
        gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW);
        const pos = gl.getAttribLocation(program,"position");
        gl.enableVertexAttribArray(pos);
        gl.vertexAttribPointer(pos,3,gl.FLOAT,false,0,0);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
        const uniform = name => gl.getUniformLocation(program,name);
        const time = uniform("time"), camera = uniform("camera"), stars = uniform("stars"), ratio = uniform("ratio");
        function resize() {
            const scale = Math.min(devicePixelRatio,1.4,Math.sqrt(850000/(hero.clientWidth*hero.clientHeight)));
            canvas.width = Math.round(hero.clientWidth*scale);
            canvas.height = Math.round(hero.clientHeight*scale);
            gl.viewport(0,0,canvas.width,canvas.height);
            gl.uniform1f(ratio,scale);
        }
        new ResizeObserver(resize).observe(hero);
        resize();
        return seconds => {
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.uniform1f(time,seconds);
            gl.uniform3f(camera,x,y,depth);
            gl.uniform1f(stars,0);
            gl.drawArrays(gl.LINES,150,vertices.length/3-150);
            gl.uniform1f(stars,1);
            gl.drawArrays(gl.POINTS,0,150);
        };
    }
    let draw, scheduled, last=0, elapsed=0, sample=0, frames=0;
    // Shed the continuous GPU pass on slow devices. Keep the video and CSS stars.
    let lite = false;
    function tick(now) {
        if(idle()) return;
        if (!sample) sample = now;
        else if (++frames >= 24) {
            if (now-sample > 480) {
                lite = true;
                hero.classList.add("lite");
                canvas.width = canvas.height = 1;
                return;
            }
            sample = now;
            frames = 0;
        }
        if(now>last){
            elapsed+=Math.min(now-last,65)/1000;
            last=now;
            draw(elapsed);
        }
        scheduled=requestAnimationFrame(tick);
    }
    function sync() {
        cancelAnimationFrame(scheduled);
        if(paused()){
            x = y = depth = 0;
            rig.style.removeProperty("--yaw");
            rig.style.removeProperty("--pitch");
            hero.querySelector("#hero-picture").style.removeProperty("translate");
            dust.style.translate = movie.style.translate = title.style.translate = "";
            for(const anim of document.getAnimations()) if(anim.id==="scene-fade" || anim.id==="reveal") anim.finish();
        }
        if(idle()) return;
        scrollDepth();
        if(lite) return;
        frames = sample = 0;
        if(draw===undefined) {
            try {draw=renderer();} catch (error) {console.warn(error.message);draw=null;}
        }
        if(draw) scheduled=requestAnimationFrame(tick);
    }
    const observer=new MutationObserver(sync);
    observer.observe(hero,{attributes:true,attributeFilter:["class"]});
    observer.observe(document.documentElement,{attributes:true,attributeFilter:["class"]});
    document.addEventListener("visibilitychange",sync);
    reduced.addEventListener("change",sync);
    sync();
})();
