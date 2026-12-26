// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 kept contributors
//
// The kept website's only script. It copies commands, plays the terminal, flips the
// graveyard cards on touch and turns the API examples into tabs. It sends nothing anywhere.
// Without it the page still works: every command, card face and example is in the HTML.
"use strict";

document.documentElement.classList.add("js");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

document.addEventListener("DOMContentLoaded", () => {
  // Copy buttons beside commands.
  for (const button of document.querySelectorAll(".cmd .copy")) {
    if (!navigator.clipboard) continue;
    button.hidden = false;
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.previousElementSibling.textContent.trim());
        button.textContent = "Copied";
        button.classList.add("done");
      } catch {
        button.textContent = "Press Ctrl+C";
      }
      setTimeout(() => { button.textContent = "Copy"; button.classList.remove("done"); }, 1800);
    });
  }

  // The terminal types itself out, line by line, then starts again after a pause.
  const term = document.querySelector(".term");
  if (term && !calm) {
    const lines = [...term.querySelectorAll(".l")];
    let timer = 0, playing = false;
    const play = () => {
      if (playing) return;
      playing = true;
      term.classList.add("typing");
      lines.forEach((l) => l.classList.remove("on"));
      let i = 0;
      const next = () => {
        if (i >= lines.length) {
          timer = setTimeout(() => { playing = false; play(); }, 5200);
          return;
        }
        const line = lines[i++];
        line.classList.add("on");
        const typed = line.querySelector(".hl");
        timer = setTimeout(next, typed ? 900 : line.classList.contains("dim") ? 380 : 160);
      };
      next();
    };
    const stop = () => { clearTimeout(timer); playing = false; term.classList.remove("typing"); };
    new IntersectionObserver((entries) => {
      for (const e of entries) (e.isIntersecting ? play : stop)();
    }, { threshold: 0.25 }).observe(term);
  }

  // Graveyard cards: a tap flips one on touch screens; hover and keyboard focus flip by CSS.
  for (const tomb of document.querySelectorAll(".tomb")) {
    tomb.addEventListener("click", (event) => {
      if (event.target.closest("a")) return;
      tomb.classList.toggle("flipped");
    });
  }
  if (matchMedia("(hover: none)").matches) {
    for (const hint of document.querySelectorAll(".rip .hint")) hint.textContent = "tap to revive ↻";
  }

  // API examples become tabs.
  const list = document.querySelector(".tabs");
  const panels = [...document.querySelectorAll(".panels .panel")];
  if (list && panels.length) {
    const tabs = panels.map((panel, i) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.id = `tab-${panel.dataset.name}`;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", panel.id);
      tab.innerHTML = `<span></span><small></small>`;
      tab.firstChild.textContent = panel.dataset.name;
      tab.lastChild.textContent = panel.dataset.sub || "";
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      panel.tabIndex = 0;
      list.append(tab);
      tab.addEventListener("click", () => select(i));
      return tab;
    });
    const select = (n, focus) => {
      tabs.forEach((tab, i) => {
        const on = i === n;
        tab.setAttribute("aria-selected", String(on));
        tab.tabIndex = on ? 0 : -1;
        panels[i].hidden = !on;
      });
      if (focus) tabs[n].focus();
    };
    list.addEventListener("keydown", (event) => {
      const at = tabs.indexOf(document.activeElement);
      if (at < 0) return;
      const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
      if (event.key in keys) {
        event.preventDefault();
        select((at + keys[event.key] + tabs.length) % tabs.length, true);
      } else if (event.key === "Home") {
        event.preventDefault(); select(0, true);
      } else if (event.key === "End") {
        event.preventDefault(); select(tabs.length - 1, true);
      }
    });
    list.classList.add("ready");
    select(0);
  }
});
