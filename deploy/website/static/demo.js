// With no script, all four stages remain readable as a single walkthrough.
const tour = document.querySelector(".workspace");
const panels = [...tour.querySelectorAll("[data-panel]")];
const team = [...tour.querySelectorAll(".team li")];
const slots = [...tour.querySelectorAll('[name="slot"]')];
const checked = tour.querySelector('[name="verified"]');
const submit = panels[1].querySelector("[data-next]");
const reset = tour.querySelector("[data-reset]");

function show(index, focus = true) {
  panels.forEach((panel, i) => { panel.hidden = i !== index; });
  team.forEach((person, i) => {
    if (i === Math.min(index, team.length - 1)) person.setAttribute("aria-current", "step");
    else person.removeAttribute("aria-current");
  });
  tour.querySelectorAll("[data-time]").forEach(item => {
    item.textContent = slots.find(slot => slot.checked).value;
  });
  submit.disabled = !checked.checked;
  if (focus) {
    panels[index].querySelector("h2").focus({preventScroll: true});
    if (tour.getBoundingClientRect().top < 0) tour.scrollIntoView({block: "start", behavior: "instant"});
  }
  if (index === panels.length - 1) window.runoryTrack?.("demo_complete");
}

panels.forEach((panel, i) => {
  panel.querySelector("[data-next]")?.addEventListener("click", () => show(i + 1));
  panel.querySelector("[data-back]")?.addEventListener("click", () => show(i - 1));
});
checked.addEventListener("change", () => { submit.disabled = !checked.checked; });
slots.forEach(slot => slot.addEventListener("change", () => { checked.checked = false; }));
reset.addEventListener("click", () => {
  slots[0].checked = true;
  checked.checked = false;
  show(0);
});
tour.querySelectorAll("[hidden]").forEach(node => { node.hidden = false; });
tour.classList.add("active");
show(0, false);
