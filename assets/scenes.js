const hero = document.querySelector(".hero");
const frame = document.querySelector("#hero-picture");
const label = document.querySelector("#scene-name");
const motion = document.querySelector("#motion");
const buttons = [...document.querySelectorAll("[data-scene]")];
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let paused = reduced.matches;
hero.dataset.art = "0";
let visible = true;
let revision = 0;

function updateMotion() {
    document.documentElement.classList.toggle("motion-off", paused);
    hero.classList.toggle("still", paused || !visible || document.hidden || document.querySelector("#demo").open || document.querySelector("#art-dialog").open);
    motion.textContent = paused ? "Play motion" : "Pause motion";
    motion.setAttribute("aria-label", paused ? "Play site animation" : "Pause site animation");
    motion.setAttribute("aria-pressed", String(paused));
}
motion.hidden = false;
motion.onclick = () => { paused = !paused; updateMotion(); };
reduced.addEventListener("change", () => { paused = reduced.matches; updateMotion(); });
document.addEventListener("visibilitychange", updateMotion);
new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; updateMotion(); }).observe(hero);
updateMotion();

for (const button of buttons) {
    button.addEventListener("click", async () => {
        const request = ++revision;
        if (button.getAttribute("aria-pressed") === "true") return;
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

if (!reduced.matches && "IntersectionObserver" in window) {
    const reveals = new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) {
            reveals.unobserve(entry.target);
            if (!paused && !reduced.matches) entry.target.animate(
                [{transform:"translateY(12px)",opacity:.7},{transform:"none",opacity:1}],
                {duration:420,easing:"ease-out",id:"reveal"}
            );
        }
    });
    document.querySelectorAll(".section-intro, .features h2, .platforms article, .setup-flow li, .privacy > div, .review-section > *").forEach(el => reveals.observe(el));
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
