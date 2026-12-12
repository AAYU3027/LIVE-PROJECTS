const form = document.querySelector("#review-form");
let submission = crypto.randomUUID();
let generation = 0;
async function loadReviews() {
    const attempt = ++generation;
    const state = document.querySelector("#review-state");
    try {
        const response = await fetch("/api/reviews", {cache:"no-store"});
        if (!response.ok) throw Error();
        const {reviews} = await response.json();
        if (generation !== attempt) return;
        const entries = reviews.map(review => {
            const li = document.createElement("li"), stars = document.createElement("strong"), comment = document.createElement("p");
            stars.textContent = "★".repeat(review.rating) + "☆".repeat(5-review.rating);
            stars.setAttribute("aria-label", review.rating + " out of 5 stars");
            comment.textContent = review.comment;
            const author = document.createElement("span");
            author.className = "review-author";
            author.textContent = review.name || "Anonymous";
            li.append(author, stars, comment);
            return li;
        });
        document.querySelector("#review-list").replaceChildren(...entries);
        state.textContent = entries.length ? "Recent reviews" : "Be the first to review ANiSHARE.";
    } catch { if (generation === attempt) state.textContent = "Reviews could not be loaded."; }
}
form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = form.querySelector("button"), feedback = document.querySelector("#review-feedback");
    if (button.disabled) return;
    button.disabled = true;
    feedback.textContent = "Publishing…";
    try {
        const response = await fetch("/api/reviews", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
            name:form.elements.displayName.value.trim(),rating:Number(new FormData(form).get("rating")),comment:document.querySelector("#review-comment").value.trim(),id:submission
        })});
        const result = await response.json();
        if (!response.ok || !result.saved) throw Error(result.error || "Please try again.");
        form.reset(); submission = crypto.randomUUID();
        feedback.textContent = "Your review was published. Thank you!";
        await loadReviews();
    } catch (err) { feedback.textContent = err.message || "Your review could not be published."; }
    finally { button.disabled = false; }
});
if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) { observer.disconnect(); void loadReviews(); }
    }, {rootMargin:"200px"});
    observer.observe(form);
} else void loadReviews();
