// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 kept contributors
//
// The kept website's only script: Copy buttons, the service tabs, the small-screen menu and
// sending old links such as /#compare to the page that section is on now.
// It sends nothing anywhere. Without it every service is listed in full and the menu still opens.
"use strict";

function copyButtons() {
  if (!navigator.clipboard) return;
  for (const button of document.querySelectorAll(".code .copy")) {
    // The commands are the first <pre> after the button's own heading.
    const code = button.closest(".code-head").nextElementSibling;
    button.hidden = false;
    button.addEventListener("click", async () => {
      // Copy the commands only: leave out "# comments" on their own lines, but keep "#!".
      const text = code.textContent
        .split("\n")
        .filter((line) => !/^\s*#(?!!)/.test(line))
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = "Copied";
      } catch {
        button.textContent = "Press Ctrl+C";
      }
      setTimeout(() => { button.textContent = "Copy"; }, 1800);
    });
  }
}

function serviceTabs() {
  const list = document.querySelector(".tabs");
  if (!list) return;
  const tabs = [...list.querySelectorAll("a")];
  const panels = tabs.map((tab) => document.querySelector(tab.hash));

  const select = (index, focus) => {
    tabs.forEach((tab, i) => {
      const on = i === index;
      tab.classList.toggle("on", on);
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      panels[i].classList.toggle("on", on);
    });
    const tab = tabs[index];
    if (focus) tab.focus({ preventScroll: true });
    // On small screens the tabs are a sideways strip: keep the chosen one in view.
    list.scrollLeft = tab.offsetLeft - (list.clientWidth - tab.offsetWidth) / 2;
  };

  list.setAttribute("role", "tablist");
  const wide = matchMedia("(min-width: 1001px)");
  const orient = () => list.setAttribute("aria-orientation", wide.matches ? "vertical" : "horizontal");
  orient();
  wide.addEventListener("change", orient);
  tabs.forEach((tab, i) => {
    tab.id = "tab-" + panels[i].id;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", panels[i].id);
    panels[i].setAttribute("role", "tabpanel");
    panels[i].setAttribute("aria-labelledby", tab.id);
    tab.addEventListener("click", (event) => {
      event.preventDefault();
      select(i);
    });
    tab.addEventListener("keydown", (event) => {
      const last = tabs.length - 1;
      const to = {
        ArrowDown: i === last ? 0 : i + 1, ArrowRight: i === last ? 0 : i + 1,
        ArrowUp: i === 0 ? last : i - 1, ArrowLeft: i === 0 ? last : i - 1,
        Home: 0, End: last,
      }[event.key];
      if (event.key === " ") { event.preventDefault(); select(i); }
      if (to === undefined) return;
      event.preventDefault();
      select(to, true);
    });
  });

  // Links to a service, such as the bars on the homepage, open its tab.
  const show = (hash) => {
    const index = panels.findIndex((panel) => "#" + panel.id === hash);
    if (index < 0) return false;
    select(index);
    document.querySelector(".explorer").scrollIntoView();
    return true;
  };
  addEventListener("hashchange", () => show(location.hash));
  select(0);
  show(location.hash);
}

function menu() {
  const details = document.querySelector(".menu");
  if (!details) return;
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".menu") || event.target.closest(".menu a")) details.open = false;
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !details.open) return;
    details.open = false;
    details.querySelector("summary").focus();
  });
}

// The homepage used to hold every section.
function oldLinks() {
  if (location.pathname !== "/") return;
  const id = location.hash.slice(1);
  const page = {
    services: "services", gateway: "app", compare: "compare", "open-source": "open-source", faq: "help",
    "get-started": "start", how: "start", install: "start",
  }[id] || (/^svc-[a-z]+$/.test(id) && "services#" + id);
  if (page) location.replace("/" + page);
}

document.addEventListener("DOMContentLoaded", () => {
  oldLinks();
  copyButtons();
  serviceTabs();
  menu();
});
