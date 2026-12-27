// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 kept contributors
//
// Small helpers for the kept app: DOM building, API calls, dialogs, tables.

// h builds an element. Children that are strings become text, never markup,
// so nothing a service returns can inject HTML.
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith("on")) el.addEventListener(name.slice(2), value);
    else if (name === "value") el.value = value;
    else el.setAttribute(name, value === true ? "" : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// api calls the gateway. Objects are sent as JSON, files as they are.
export async function api(method, path, body) {
  const init = { method, headers: {} };
  if (body instanceof Blob) {
    init.body = body;
    init.headers["Content-Type"] = body.type || "application/octet-stream";
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers["Content-Type"] = "application/json";
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError("The gateway is not answering.", 0);
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON: fall through to the status check.
  }
  if (!res.ok) {
    if (res.status === 401 && path !== "/api/session") dispatchEvent(new Event("kept:signed-out"));
    throw new ApiError(data?.error || `Request failed (${res.status}).`, res.status);
  }
  return data;
}

export const get = (path) => api("GET", path);
export const enc = encodeURIComponent;

let toastTimer;
export function toast(message, bad) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.className = bad ? "show bad" : "show";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ""; }, bad ? 6000 : 3000);
}

// button runs an async action, blocks double clicks and reports failures.
export function button(label, action, cls, props) {
  const el = h("button", { type: "button", class: "btn " + (cls || ""), ...props }, label);
  el.addEventListener("click", async () => {
    el.disabled = true;
    try {
      await action(el);
    } catch (err) {
      toast(err.message, true);
    } finally {
      el.disabled = false;
    }
  });
  return el;
}

let fieldCount = 0;

function buildField(f) {
  const id = "f" + ++fieldCount;
  const common = { id, name: f.name, required: f.required, placeholder: f.placeholder, "aria-describedby": f.hint ? id + "h" : null };
  let input;
  if (f.type === "select") {
    input = h("select", common, f.options.map(([value, label]) => h("option", { value }, label)));
    if (f.value !== undefined) input.value = f.value;
  } else if (f.type === "textarea") {
    input = h("textarea", { ...common, rows: f.rows || 5, class: f.code ? "code" : null, spellcheck: f.code ? "false" : null });
    input.value = f.value ?? "";
  } else if (f.type === "checkbox") {
    input = h("input", { id, name: f.name, type: "checkbox", checked: f.value });
    return h("div", { class: "field check" }, input, h("label", { for: id }, f.label));
  } else {
    input = h("input", { ...common, type: f.type || "text", step: f.type === "number" ? "any" : null, min: f.min, max: f.max, accept: f.accept, multiple: f.multiple, autocomplete: "off" });
    if (f.type !== "file") input.value = f.value ?? "";
  }
  return h("div", { class: "field" },
    h("label", { for: id }, f.label, !f.required && f.type !== "select" && h("span", { class: "opt" }, " optional")),
    input, f.hint && h("p", { class: "hint", id: id + "h" }, f.hint));
}

// form opens a dialog and resolves with what submit returned, or undefined
// if it was closed. submit gets the values; if it throws, the dialog stays
// open and shows why.
export function form({ title, intro, fields = [], action = "Save", danger, submit }) {
  return new Promise((resolve) => {
    let result;
    const error = h("p", { class: "form-error", role: "alert", hidden: true });
    const go = h("button", { class: "btn " + (danger ? "danger" : "primary") }, action);
    const el = h("form", { method: "dialog", novalidate: false },
      h("h2", { id: "dialog-title" }, title), intro && h("p", { class: "muted" }, intro),
      fields.map(buildField), error,
      h("div", { class: "actions" }, h("button", { type: "button", class: "btn", onclick: () => dialog.close() }, "Cancel"), go));
    const dialog = h("dialog", { "aria-labelledby": "dialog-title" }, el);
    el.addEventListener("submit", async (event) => {
      event.preventDefault();
      const values = {};
      for (const f of fields) {
        const input = el.elements[f.name];
        if (f.type === "checkbox") values[f.name] = input.checked;
        else if (f.type === "file") values[f.name] = [...input.files];
        else if (f.type === "number") values[f.name] = input.value === "" ? undefined : Number(input.value);
        else values[f.name] = f.type === "textarea" ? input.value : input.value.trim();
      }
      go.disabled = true;
      error.hidden = true;
      try {
        result = (await submit(values)) ?? true;
        dialog.close();
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
      } finally {
        go.disabled = false;
      }
    });
    dialog.addEventListener("close", () => { dialog.remove(); resolve(result); });
    document.body.append(dialog);
    dialog.showModal();
    if (!fields.length) go.focus();
  });
}

export const confirmDelete = (what, consequence, submit) =>
  form({ title: `Delete ${what}?`, intro: consequence, action: "Delete", danger: true, submit });

// info opens a dialog that only shows something.
export function info(title, ...content) {
  const dialog = h("dialog", { class: "wide", "aria-labelledby": "dialog-title" },
    h("h2", { id: "dialog-title" }, title), content,
    h("div", { class: "actions" }, h("button", { type: "button", class: "btn", onclick: () => dialog.close() }, "Close")));
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

// table renders rows of cells. The last column is for actions when its
// heading is empty. On phones each row becomes a labelled block.
export function table(heads, rows) {
  return h("div", { class: "table" }, h("table", null,
    h("thead", null, h("tr", null, heads.map((t) => h("th", { scope: "col" }, t || h("span", { class: "sr-only" }, "Actions"))))),
    h("tbody", null, rows.map((cells) => h("tr", null, cells.map((c, i) =>
      h("td", { "data-label": heads[i], class: heads[i] ? null : "act" }, heads[i] ? h("div", null, c) : c)))))));
}

export function section(title, actions, ...body) {
  return h("section", null, h("div", { class: "head" }, h("h2", null, title), h("div", { class: "acts" }, actions)), body);
}

export const empty = (text, ...actions) => h("div", { class: "empty" }, h("p", null, text), actions);

export const badge = (text, kind) => h("span", { class: "badge " + (kind || "") }, text);

export function num(n) {
  if (n === null || n === undefined) return "–";
  const abs = Math.abs(n);
  if (abs !== 0 && (abs >= 1e9 || abs < 1e-3)) return n.toExponential(2);
  return n.toLocaleString(undefined, { maximumFractionDigits: abs < 10 ? 3 : 1 });
}

export const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many || one + "s"}`;

const units = [["day", 86400], ["hour", 3600], ["minute", 60]];
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
export function when(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime()) || date.getFullYear() < 1980) return "never";
  const seconds = (date - Date.now()) / 1000;
  const [unit, size] = units.find(([, s]) => Math.abs(seconds) >= s) || [];
  const text = !unit ? "just now" : Math.abs(seconds) > 30 * 86400 ? date.toLocaleDateString() : relative.format(Math.round(seconds / size), unit);
  return h("time", { datetime: date.toISOString(), title: date.toLocaleString() }, text);
}

export async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied");
  } catch {
    // Clipboard access needs https or localhost: show the text to copy by hand.
    info("Copy this", h("p", { class: "copyable" }, text));
  }
}

export const lines = (text) => text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
