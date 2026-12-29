// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 kept contributors
//
// The kept app: one place to run every kept service. It only talks to the
// gateway that served it.
import { h, api, get, button, empty, toast, badge, plural, when, num, section, table } from "./lib.js";
import * as services from "./services.js";

const root = document.getElementById("app");
const views = { overview: { title: "Overview", load: loadOverview, render: renderOverview }, ...services };
const names = ["transcode", "watch", "flags", "rules", "button", "inspect", "send"];

let session;
let shell; // { main, dots } once signed in
let current = 0; // counts navigations, so a slow old load cannot replace a newer page
let shown = ""; // the data on screen, to skip redrawing when a poll changes nothing
let status = {};

// ---- sign-in ----

function signIn(message) {
  shell = null;
  document.title = "Sign in · kept";
  const error = h("p", { class: "form-error", role: "alert", hidden: !message }, message || "");
  const key = h("input", { id: "key", type: "password", required: true, autocomplete: "current-password" });
  root.replaceChildren(h("main", { class: "sign-in" },
    h("img", { src: "/app/kept.svg", alt: "", width: 72, height: 72 }),
    h("h1", null, "Sign in to kept"),
    h("form", {
      onsubmit: async (event) => {
        event.preventDefault();
        try {
          await api("POST", "/api/session", { key: key.value });
          start();
        } catch (err) {
          error.textContent = err.status === 401 ? "That key doesn't match. Use the value of KEPT_API_KEY from your .env file, or from your host's environment settings." : err.message;
          error.hidden = false;
          key.select();
        }
      },
    },
      h("div", { class: "field" }, h("label", { for: "key" }, "API key"), key,
        h("p", { class: "hint" }, "The value of KEPT_API_KEY on your server.")),
      error, h("button", { class: "btn primary" }, "Sign in"))));
  key.focus();
}

// ---- shell ----

function drawShell() {
  const dots = {};
  const link = (name) => {
    dots[name] = h("span", { class: "dot", "aria-hidden": "true" });
    return h("a", { href: "#/" + name, "data-view": name }, name === "overview" ? null : dots[name], name === "overview" ? "Overview" : name);
  };
  const main = h("main", { id: "main", tabindex: "-1" });
  root.replaceChildren(
    h("header", { class: "side" },
      h("a", { class: "brand", href: "#/overview" }, h("img", { src: "/app/kept.svg", alt: "", width: 30, height: 30 }), "kept"),
      h("nav", { "aria-label": "Services" }, link("overview"), names.map(link)),
      h("div", { class: "side-foot" },
        h("a", { href: "https://github.com/keptsh", target: "_blank", rel: "noopener" }, "Docs"),
        session.key_required && h("button", { type: "button", onclick: async () => { await api("DELETE", "/api/session"); signIn(); } }, "Sign out"))),
    main);
  shell = { main, dots };
}

function drawStatus() {
  for (const name of names) {
    const s = status[name];
    shell.dots[name].className = "dot " + (s?.up ? "up" : s?.configured ? "down" : "off");
    shell.dots[name].title = s?.up ? "up" : s?.configured ? "down" : "not configured";
  }
}

async function loadStatus() {
  const { services: list } = await get("/api/services");
  status = Object.fromEntries(list.map((s) => [s.name, s]));
  if (shell) drawStatus();
}

function route() {
  const [name, ...rest] = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  return views[name] ? { name, view: views[name], args: rest } : { name: "overview", view: views.overview, args: [] };
}

function unavailable(name) {
  const s = status[name];
  if (s?.configured) {
    return empty(`${name} is not answering (${s.error || "no details"}).`,
      h("p", { class: "muted" }, "Look at its log on your server:"), h("pre", null, `docker compose logs ${name}`));
  }
  return empty(`${name} is not set up on this gateway.`,
    h("p", { class: "muted" }, "Start the service, then give the gateway its address and restart it:"),
    h("pre", null, `KEPT_${name.toUpperCase()}_URL=http://${name}:${s?.port || ""}`));
}

// show loads and draws the current page. quiet is for polling: it leaves the
// page alone if nothing changed or the load failed.
async function show(quiet) {
  if (!shell) return;
  const { name, view, args } = route();
  const turn = quiet ? current : ++current;
  const { main } = shell;
  if (!quiet) {
    document.title = `${view.title} · kept`;
    for (const a of root.querySelectorAll("[data-view]")) {
      if (a.dataset.view === name) {
        a.setAttribute("aria-current", "page");
        a.scrollIntoView({ block: "nearest", inline: "center" });
      } else a.removeAttribute("aria-current");
    }
  }
  let content;
  let key;
  try {
    await loadStatus();
    if (name !== "overview" && !status[name]?.up) {
      key = name + JSON.stringify([status[name]?.configured, status[name]?.error]);
      content = () => unavailable(name);
    } else {
      const data = await view.load(args);
      key = location.hash + JSON.stringify(data);
      content = () => view.render(data, { args, refresh, replaces: status[name]?.replaces });
    }
  } catch (err) {
    if (err.status === 401 || quiet) return;
    key = "error" + err.message;
    content = () => empty(err.message, button("Try again", () => show(), "primary"));
  }
  if (turn !== current || !shell || (quiet && (key === shown || document.querySelector("dialog[open]")))) return;
  // A poll that redraws must not throw away the keyboard position.
  const stops = () => [...main.querySelectorAll("a, button, input, select")];
  const at = quiet ? stops().indexOf(document.activeElement) : -1;
  shown = key;
  main.replaceChildren(
    h("div", { class: "title" }, h("h1", null, view.title), status[name] && h("p", { class: "muted" }, `${view.about} Replaces ${status[name].replaces}.`)),
    h("div", { class: "page" }, content()));
  if (at >= 0) stops()[at]?.focus({ preventScroll: true });
  if (!quiet) scrollTo(0, 0);
}

const refresh = () => show();

// ---- overview ----

async function loadOverview() {
  const up = (name) => status[name]?.up;
  const list = async (name, path, key) => {
    if (!up(name)) return [];
    try {
      return (await get(path))[key] || [];
    } catch (err) {
      if (err.status === 401) throw err;
      return [];
    }
  };
  const [jobs, anomalies, metrics, flags, models, buttons, projects, campaigns] = await Promise.all([
    list("transcode", "/transcode/2012-09-25/jobs", "Jobs"), list("watch", "/watch/anomalies?limit=5", "anomalies"),
    list("watch", "/watch/metrics", "metrics"), list("flags", "/flags/flags", "flags"),
    list("rules", "/rules/detector-models", "detector_models"), list("button", "/button/buttons", "buttons"),
    list("inspect", "/inspect/projects", "projects"), list("send", "/send/campaigns", "campaigns")]);
  return {
    services: Object.values(status).map(({ latency_ms, ...s }) => s), // latency changes every time
    counts: {
      transcode: plural(jobs.length, "job"), watch: plural(metrics.length, "metric"), flags: plural(flags.length, "flag"),
      rules: plural(models.length, "model"), button: plural(buttons.length, "button"),
      inspect: plural(projects.length, "project"), send: plural(campaigns.length, "campaign"),
    },
    anomalies,
    failed: jobs.filter((j) => j.Status === "Error").slice(0, 5),
  };
}

function renderOverview({ services: list, counts, anomalies, failed }) {
  const configured = list.filter((s) => s.configured);
  const up = list.filter((s) => s.up).length;
  const good = up === configured.length && up > 0;
  return [
    h("div", { class: "hero " + (good ? "" : "warn") },
      h("p", null, good ? "Everything is running." : configured.length ? `${plural(configured.length - up, "service")} not answering.` : "No services are set up yet."),
      h("span", null, `${up} of ${configured.length} up`)),
    h("ul", { class: "cards" }, list.map((s) => h("li", null, h("a", { href: "#/" + s.name },
      h("span", { class: "dot " + (s.up ? "up" : s.configured ? "down" : "off"), "aria-hidden": "true" }),
      h("b", null, s.name), h("span", { class: "muted" }, views[s.name].about),
      h("span", { class: "count" }, s.up ? counts[s.name] : s.configured ? "down" : "not set up"))))),
    section("Needs a look", null, anomalies.length || failed.length
      ? table(["What", "Where", "When"], [
        ...anomalies.map((a) => [`${a.metric} was ${num(a.value)}, usually about ${num(a.mean)}`, h("a", { href: "#/watch" }, "watch"), when(a.timestamp)]),
        ...failed.map((j) => [`${j.Input.Key} failed to transcode`, h("a", { href: "#/transcode" }, "transcode"), when(j.Timing.FinishTimeMillis)])])
      : empty("No anomalies or failed jobs.")),
    h("p", { class: "muted" }, "starter, the project scaffolding tool, runs in your terminal. ",
      h("a", { href: "https://github.com/keptsh/starter", target: "_blank", rel: "noopener" }, "Get starter")),
  ];
}

// ---- start ----

async function start() {
  try {
    session = await get("/api/session");
  } catch (err) {
    root.replaceChildren(h("main", { class: "sign-in" }, empty(err.message, button("Try again", start, "primary"))));
    return;
  }
  if (!session.signed_in) return signIn();
  drawShell();
  show();
}

addEventListener("hashchange", () => show());
addEventListener("kept:signed-out", () => { if (shell) signIn("You've been signed out. Sign in again."); });
setInterval(() => { if (!document.hidden) show(true); }, 5000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) show(true); });
start();
