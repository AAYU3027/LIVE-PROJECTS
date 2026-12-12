(() => {
    const intro = document.querySelector("#opening");
    const demo = document.querySelector("#demo");
    const video = document.querySelector("#aurora");
    const sound = document.querySelector("#sound");
    const root = document.documentElement;
    const replay = document.querySelector("#replay-intro");
    let introTimer;
    const end = () => {
        clearTimeout(introTimer);
        if (intro.open) intro.close();
        root.classList.remove("opening");
        root.classList.add("arrived");
        playback();
    };
    function playback() {
        const first = hero.dataset.art === "0";
        const stop = !first || hero.classList.contains("still") || reduced.matches || intro.open;
        sound.hidden = !first || !!video.error || paused || reduced.matches;
        if (stop) video.pause();
        else if (!video.error) video.play().catch(() => {});
    }
    sound.onclick = async () => {
        video.muted = !video.muted;
        try { await video.play(); } catch { video.muted = true; }
        sound.setAttribute("aria-pressed", String(!video.muted));
        sound.title = video.muted ? "Enable sound" : "Mute sound";
        sound.setAttribute("aria-label", sound.title);
    };
    video.addEventListener("error", playback);
    new MutationObserver(playback).observe(hero, {attributeFilter:["class","data-art"]});
    document.querySelector("#play-demo").onclick = () => {
        demo.showModal();
        updateMotion();
    };
    demo.addEventListener("close", updateMotion);
    function startIntro() {
        if (intro.open || demo.open || !intro.showModal) return;
        root.classList.remove("arrived");
        intro.showModal();
        root.classList.add("opening");
        playback();
        introTimer = setTimeout(end, paused || reduced.matches ? 1300 : 2850);
    }
    intro.querySelector("button").onclick = end;
    intro.oncancel = end;
    replay.hidden = !intro.showModal;
    replay.onclick = startIntro;
    reduced.addEventListener("change", () => {
        if (intro.open) end();
        else playback();
    });
    window.addEventListener("pagehide", () => {
        if (intro.open) end();
        video.pause();
    });
    window.addEventListener("pageshow", playback);

    // Play on a fresh home visit or refresh. Keep links to sections and Back instant.
    const navigation = performance.getEntriesByType("navigation")[0]?.type;
    if (!location.hash && !reduced.matches && navigation !== "back_forward") startIntro();
    else playback();
})();
