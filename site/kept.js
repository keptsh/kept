// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 kept contributors
//
// The kept website's only script: Copy buttons on code blocks. It sends nothing anywhere.
// Without it the page works the same, minus the buttons.
"use strict";

document.addEventListener("DOMContentLoaded", () => {
  if (!navigator.clipboard) return;
  for (const button of document.querySelectorAll(".code .copy")) {
    const code = button.closest(".code").querySelector("pre");
    button.hidden = false;
    button.addEventListener("click", async () => {
      // Copy the commands only: leave out "# comments" on their own lines.
      const text = code.innerText
        .split("\n")
        .filter((line) => !/^\s*#/.test(line))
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
});
