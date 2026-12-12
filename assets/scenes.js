const hero = document.querySelector(".hero");
const frame = document.querySelector("#hero-picture");
const label = document.querySelector("#scene-name");
const motion = document.querySelector("#motion");
const buttons = [...document.querySelectorAll("[data-scene]")];
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let manual = false;
try { manual = localStorage.getItem("reduce-effects") === "1"; } catch {}
let paused = reduced.matches || manual;
hero.dataset.art = "0";
let visible = true;
let revision = 0;

function updateMotion() {
    document.documentElement.classList.toggle("motion-off", paused);
    hero.classList.toggle("still", paused || !visible || document.hidden || document.querySelector("#demo").open || document.querySelector("#art-dialog").open);
    motion.textContent = paused ? "Enable effects" : "Reduce motion";
    motion.setAttribute("aria-label", motion.textContent);
    motion.setAttribute("aria-pressed", String(paused));
}
motion.title = "Performance / Reduce motion";
motion.hidden = false;
motion.onclick = () => { manual = !manual;
    try { localStorage.setItem("reduce-effects", manual ? "1" : "0"); } catch {}
    paused = manual || reduced.matches; updateMotion(); };
reduced.addEventListener("change", () => { paused = manual || reduced.matches; updateMotion(); });
document.addEventListener("visibilitychange", updateMotion);
new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; updateMotion(); }).observe(hero);
updateMotion();

for (const button of buttons) {
    button.addEventListener("click", async () => {
        const request = ++revision;
        if (button.getAttribute("aria-pressed") === "true") {
            label.textContent = button.getAttribute("aria-label");
            if (!document.querySelector("#demo").open) hero.scrollIntoView({behavior:paused ? "instant" : "smooth"});
            return;
        }
        const next = new Image();
        next.alt = "";
        next.src = "assets/art-" + button.dataset.scene + ".jpg";
        try { await next.decode(); }
        catch { if (request === revision) label.textContent = "Artwork unavailable. Try again."; return; }
        if (request !== revision) return;
        frame.getAnimations({subtree:true}).filter(a => a.id === "scene-fade").forEach(a => a.finish());
        const previous = frame.lastElementChild;
        previous.removeAttribute("id");
        next.id = "scene";
        frame.replaceChildren(previous, next);
        if (!hero.classList.contains("still") && !reduced.matches) {
            const fade = next.animate([{opacity:0,transform:"perspective(900px) translateZ(45px)"},{opacity:1,transform:"scale(1.015)"}], {duration:420,easing:"ease-out",id:"scene-fade"});
            fade.finished.then(() => previous.remove(), () => previous.remove());
        } else previous.remove();
        for (const item of buttons) item.setAttribute("aria-pressed", String(item === button));
        hero.dataset.art = button.dataset.scene;
        label.textContent = button.getAttribute("aria-label");
        if (!document.querySelector("#demo").open) hero.scrollIntoView({behavior: paused ? "instant" : "smooth"});
    });
}

const artworkDialog = document.querySelector("#art-dialog");
const artworkOriginal = document.querySelector("#art-original");
document.querySelector("#art-open").addEventListener("click", () => {
    document.querySelector("#art-title").textContent = label.textContent;
    artworkOriginal.src = frame.lastElementChild.currentSrc || frame.lastElementChild.src;
    artworkDialog.showModal();
    hero.classList.add("still");
});
document.querySelector("#art-close").onclick = () => artworkDialog.close();
artworkDialog.addEventListener("close", updateMotion);
