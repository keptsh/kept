// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 kept contributors
//
// One page per kept service. Each has load(args), which fetches, and
// render(data, ctx), which returns what to show.
import { h, api, get, enc, button, form, confirmDelete, info, table, section, empty, badge, num, plural, when, copy, lines, toast } from "./lib.js";

// act calls the API from a dialog or button, then redraws.
const saved = (ctx, message) => () => { toast(message); ctx.refresh(); };
const del = (ctx, what, path, consequence) => button("Delete", async () => {
  if (await confirmDelete(what, consequence, () => api("DELETE", path))) saved(ctx, "Deleted")();
}, "small quiet", { "aria-label": `Delete ${what}` });

// ---- transcode ----

const T = "/transcode/2012-09-25";
const jobKind = { Complete: "good", Error: "bad", Progressing: "busy", Submitted: "busy" };

export const transcode = {
  title: "transcode",
  about: "Video and audio transcoding.",
  async load() {
    const [jobs, pipelines, presets] = await Promise.all([get(T + "/jobs"), get(T + "/pipelines"), get(T + "/presets")]);
    return { jobs: jobs.Jobs, pipelines: pipelines.Pipelines, presets: presets.Presets };
  },
  render({ jobs, pipelines, presets }, ctx) {
    const pipelineName = Object.fromEntries(pipelines.map((p) => [p.Id, p.Name]));
    const active = pipelines.filter((p) => p.Status !== "Paused");
    const newPipeline = (p) => form({
      title: p ? `Edit ${p.Name}` : "New pipeline",
      intro: "A pipeline reads files from one folder and writes to another. Relative folders live in transcode's data volume.",
      fields: [
        { name: "Name", label: "Name", required: true, value: p?.Name },
        { name: "InputBucket", label: "Input folder", required: true, value: p?.InputBucket ?? "in" },
        { name: "OutputBucket", label: "Output folder", required: true, value: p?.OutputBucket ?? "out" },
        { name: "Status", label: "Status", type: "select", value: p?.Status || "Active", options: [["Active", "Active"], ["Paused", "Paused: takes no new jobs"]] },
      ],
      submit: (v) => api(p ? "PUT" : "POST", T + "/pipelines" + (p ? "/" + enc(p.Id) : ""), v),
    }).then((ok) => ok && saved(ctx, "Pipeline saved")());
    const newJob = () => form({
      title: "New job", action: "Start job",
      fields: [
        { name: "pipeline", label: "Pipeline", type: "select", options: active.map((p) => [p.Id, p.Name]) },
        { name: "input", label: "Input file", required: true, placeholder: "movie.mov", hint: "Its path inside the pipeline's input folder. Put the file there first." },
        { name: "preset", label: "Preset", type: "select", options: presets.map((p) => [p.Id, p.Name.replace("System preset: ", "")]) },
        { name: "output", label: "Output file", required: true, placeholder: "movie-720p.mp4" },
      ],
      submit: (v) => api("POST", T + "/jobs", { PipelineId: v.pipeline, Input: { Key: v.input }, Outputs: [{ Key: v.output, PresetId: v.preset }] }),
    }).then((ok) => ok && saved(ctx, "Job started")());
    return [
      section("Jobs", active.length > 0 && button("New job", newJob, "primary"), jobs.length
        ? table(["Input", "Outputs", "Status", "Started", ""], jobs.slice(0, 100).map((j) => [
          h("b", null, j.Input.Key), j.Outputs.map((o) => h("div", null, (j.OutputKeyPrefix || "") + o.Key)),
          [badge(j.Status, jobKind[j.Status]), j.Status === "Error" && button("Why?", () => info(`${j.Input.Key} failed`, h("pre", null, j.StatusDetail)), "small quiet")],
          when(j.Timing.SubmitTimeMillis),
          jobKind[j.Status] === "busy" && button("Cancel", async () => { await api("DELETE", `${T}/jobs/${enc(j.Id)}`); saved(ctx, "Job canceled")(); }, "small quiet")]))
        : empty(active.length ? "No jobs yet. Put a file in a pipeline's input folder and start one." : "Create a pipeline first, then start jobs in it.")),
      section("Pipelines", button("New pipeline", () => newPipeline(), pipelines.length ? "" : "primary"), pipelines.length > 0 &&
        table(["Name", "Reads from", "Writes to", "Status", ""], pipelines.map((p) => [
          h("b", null, p.Name), h("code", null, p.InputBucket), h("code", null, p.OutputBucket), badge(p.Status, p.Status === "Active" ? "good" : ""),
          [button("Edit", () => newPipeline(p), "small quiet"), del(ctx, p.Name, `${T}/pipelines/${enc(p.Id)}`, "Its files and finished jobs stay.")]]))),
      section("Presets", null, table(["Name", "Container", "Video", "Audio"], presets.map((p) => [
        h("b", null, p.Name.replace("System preset: ", "")), p.Container,
        p.Video ? `${p.Video.MaxWidth || "auto"}×${p.Video.MaxHeight || "auto"}, ${p.Video.BitRate || "auto"} kbps` : "–",
        p.Audio ? `${p.Audio.Codec}, ${p.Audio.BitRate || "auto"} kbps` : "–"]))),
    ];
  },
};

// ---- watch ----

export const watch = {
  title: "watch",
  about: "Anomaly detection for metrics.",
  async load() {
    const [m, a] = await Promise.all([get("/watch/metrics"), get("/watch/anomalies?limit=50")]);
    return { metrics: m.metrics, anomalies: a.anomalies };
  },
  render({ metrics, anomalies }, ctx) {
    const addPoint = (name) => form({
      title: name ? `Add a point to ${name}` : "Add a point", action: "Add point",
      intro: "Your apps normally post these. Adding one by hand is useful for trying things out.",
      fields: [
        { name: "name", label: "Metric", required: true, value: name, placeholder: "checkout.latency" },
        { name: "value", label: "Value", type: "number", required: true },
      ],
      submit: (v) => api("POST", `/watch/metrics/${enc(v.name)}/points`, { value: v.value }),
    }).then((r) => {
      if (!r) return;
      toast(r.anomalies ? "That value is an anomaly" : r.results[0].z === null ? "Added. watch is still learning what is normal" : "Added. That value looks normal");
      ctx.refresh();
    });
    const settings = (m) => form({
      title: `Alerts for ${m.name}`,
      fields: [
        { name: "threshold", label: "Threshold", type: "number", value: m.threshold, hint: "How many standard deviations from the average count as an anomaly. Empty uses the default." },
        { name: "webhook_url", label: "Webhook URL", type: "url", value: m.webhook_url, hint: "A Discord or Slack webhook works as it is. Empty uses the default." },
      ],
      submit: (v) => api("PUT", `/watch/metrics/${enc(m.name)}`, v),
    }).then((ok) => ok && saved(ctx, "Alerts saved")());
    return [
      section("Metrics", button("Add a point", () => addPoint(), "primary"), metrics.length
        ? table(["Metric", "Last value", "Average", "Std dev", "Points", "Updated", ""], metrics.map((m) => [
          h("b", null, m.name), num(m.last_value), num(m.stats.mean), num(m.stddev), num(m.stats.count), when(m.last_at),
          [button("Add point", () => addPoint(m.name), "small quiet"), button("Alerts", () => settings(m), "small quiet"),
            del(ctx, m.name, `/watch/metrics/${enc(m.name)}`, "This removes its history and anomalies.")]]))
        : empty("No metrics yet. Post a value to create one:", h("pre", null, `curl ${location.origin}/watch/metrics/cpu/points -d '{"value": 41.5}'`))),
      section("Anomalies", null, anomalies.length
        ? table(["Metric", "Value", "Usually", "How far off", "When"], anomalies.map((a) => [
          h("b", null, a.metric), num(a.value), num(a.mean), Math.abs(a.z) >= 1e6 ? "first change ever seen" : `${num(Math.abs(a.z))} std devs`, when(a.timestamp)]))
        : empty("Nothing unusual so far.")),
    ];
  },
};

// ---- flags ----

const parseValue = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return text; // a plain word is a string
  }
};

function flagForm(ctx, f) {
  const weight = Object.fromEntries((f?.splits || []).map((s) => [s.variation, s.weight]));
  const row = (v) => `${v.name} = ${JSON.stringify(v.value)}${weight[v.name] === undefined ? "" : ` @ ${weight[v.name]}%`}`;
  return form({
    title: f ? `Edit ${f.name}` : "New flag",
    fields: [
      !f && { name: "name", label: "Name", required: true, placeholder: "new-checkout" },
      { name: "description", label: "Description", value: f?.description },
      { name: "variations", label: "Variations", type: "textarea", code: true, required: true, rows: 4,
        value: f ? f.variations.map(row).join("\n") : "off = false @ 90%\non = true @ 10%",
        hint: "One per line: name = value @ share. Shares add up to 100%. Leave them all out to give everyone the default." },
      { name: "default_variation", label: "Default", value: f?.default_variation, hint: "Used when the flag is off. Empty means the first variation." },
      { name: "overrides", label: "Overrides", type: "textarea", code: true, rows: 3, value: Object.entries(f?.overrides || {}).map(([k, v]) => `${k} = ${v}`).join("\n"),
        hint: "One per line: user id = variation." },
    ].filter(Boolean),
    submit: (v) => {
      const variations = [];
      const splits = [];
      for (const line of v.variations.split("\n").filter((l) => l.trim())) {
        const m = line.match(/^\s*([^=\s]+)\s*=\s*(.*?)\s*(?:@\s*([\d.]+)\s*%?)?\s*$/);
        if (!m) throw new Error(`Can't read "${line.trim()}". Write it as: name = value @ share`);
        variations.push({ name: m[1], value: parseValue(m[2]) });
        if (m[3] !== undefined) splits.push({ variation: m[1], weight: Number(m[3]) });
      }
      const overrides = {};
      for (const line of v.overrides.split("\n").filter((l) => l.trim())) {
        const at = line.lastIndexOf("=");
        if (at < 1) throw new Error(`Can't read "${line.trim()}". Write it as: user id = variation`);
        overrides[line.slice(0, at).trim()] = line.slice(at + 1).trim();
      }
      const body = { name: f?.name ?? v.name, description: v.description, enabled: f?.enabled ?? true, variations, splits, overrides, default_variation: v.default_variation };
      return f ? api("PUT", `/flags/flags/${enc(f.name)}`, body) : api("POST", "/flags/flags", body);
    },
  }).then((ok) => ok && saved(ctx, "Flag saved")());
}

export const flags = {
  title: "flags",
  about: "Feature flags and experiments.",
  async load() {
    const [f, e] = await Promise.all([get("/flags/flags"), get("/flags/experiments")]);
    const results = await Promise.all(e.experiments.map((x) => get(`/flags/experiments/${enc(x.name)}/results`)));
    return { flags: f.flags, experiments: results };
  },
  render({ flags: list, experiments }, ctx) {
    const toggle = (f) => {
      const input = h("input", { type: "checkbox", role: "switch", class: "switch", "aria-label": `${f.name} is on`, checked: f.enabled });
      input.addEventListener("change", async () => {
        try {
          await api("PUT", `/flags/flags/${enc(f.name)}`, { ...f, enabled: input.checked });
          toast(`${f.name} is ${input.checked ? "on" : "off"}`);
        } catch (err) {
          input.checked = !input.checked;
          toast(err.message, true);
        }
        ctx.refresh();
      });
      return input;
    };
    const split = (f) => !f.enabled || !f.splits?.length ? `Everyone gets ${f.default_variation}` : [
      h("div", { class: "split", "aria-hidden": "true" }, f.splits.map((s) => {
        const part = h("span");
        part.style.flexGrow = s.weight;
        return s.weight > 0 && part;
      })), f.splits.map((s) => `${s.variation} ${s.weight}%`).join(", ")];
    const test = (f) => form({
      title: `Try ${f.name}`, action: "Check", intro: "See what one user gets. This counts as an evaluation in running experiments.",
      fields: [{ name: "entity_id", label: "User id", required: true, placeholder: "user-42" }],
      submit: (v) => api("POST", "/flags/evaluate", { flag: f.name, entity_id: v.entity_id }),
    }).then((r) => r && info(`${r.entity_id} gets ${r.variation}`, h("p", null, "Value: ", h("code", null, JSON.stringify(r.value))),
      h("p", { class: "muted" }, { override: "There is an override for this user.", split: "This is where the user falls in the split.", default: "The flag has no split, so everyone gets the default.", disabled: "The flag is off, so everyone gets the default." }[r.reason])));
    const newExperiment = () => form({
      title: "New experiment", action: "Start experiment",
      intro: "Counts what each variation leads to. Send outcomes to it from your app.",
      fields: [
        { name: "name", label: "Name", required: true, placeholder: "checkout-test" },
        { name: "flag", label: "Flag", type: "select", options: list.map((f) => [f.name, f.name]) },
        { name: "description", label: "Description" },
      ],
      submit: (v) => api("POST", "/flags/experiments", v),
    }).then((ok) => ok && saved(ctx, "Experiment started")());
    return [
      section("Flags", button("New flag", () => flagForm(ctx), "primary"), list.length
        ? table(["Flag", "On", "Who gets what", "Updated", ""], list.map((f) => [
          [h("b", null, f.name), f.description && h("div", { class: "muted" }, f.description)], toggle(f), split(f), when(f.updated_at),
          [button("Try", () => test(f), "small quiet"), button("Edit", () => flagForm(ctx, f), "small quiet"),
            del(ctx, f.name, `/flags/flags/${enc(f.name)}`, "Apps that ask for this flag will get an error.")]]))
        : empty("No flags yet.")),
      section("Experiments", list.length > 0 && button("New experiment", newExperiment), experiments.length
        ? experiments.map((e) => h("div", { class: "block" },
          h("div", { class: "head" }, h("h3", null, e.experiment, " ", badge(e.status, e.status === "running" ? "good" : "")), h("div", { class: "acts" },
            button(e.status === "running" ? "Stop" : "Start", async () => {
              await api("POST", `/flags/experiments/${enc(e.experiment)}/${e.status === "running" ? "stop" : "start"}`);
              ctx.refresh();
            }, "small"), del(ctx, e.experiment, `/flags/experiments/${enc(e.experiment)}`, "This deletes its results."))),
          table(["Variation of " + e.flag, "Evaluations", "Outcomes"], e.variations.map((v) => [h("b", null, v.variation), num(v.evaluations),
            Object.keys(v.events).length === 0 ? "none yet" : Object.entries(v.events).map(([k, x]) => h("div", null, `${k}: ${num(x.count)}, average ${num(x.mean)}`))]))))
        : empty("No experiments yet.")),
    ];
  },
};

// ---- rules ----

function modelForm(ctx, m) {
  if (m) {
    const { created_at, updated_at, ...body } = m;
    return form({
      title: `Edit ${m.name}`,
      fields: [{ name: "json", label: "Detector model", type: "textarea", code: true, rows: 18, required: true, value: JSON.stringify(body, null, 2) }],
      submit: (v) => {
        let parsed;
        try {
          parsed = JSON.parse(v.json);
        } catch (err) {
          throw new Error("That isn't valid JSON: " + err.message);
        }
        return api("PUT", `/rules/detector-models/${enc(m.name)}`, parsed);
      },
    }).then((ok) => ok && saved(ctx, "Model saved")());
  }
  return form({
    title: "New detector model",
    intro: "Starts with two states, normal and alarm. Edit it afterwards to add more.",
    fields: [
      { name: "name", label: "Name", required: true, placeholder: "overheat" },
      { name: "input", label: "Input", required: true, placeholder: "telemetry", hint: "Your devices post JSON to /rules/inputs/ followed by this name." },
      { name: "key", label: "Device field", placeholder: "device.id", hint: "Tracks each value of this field separately, such as one state per device." },
      { name: "on", label: "Alarm when", required: true, placeholder: "temp > 80" },
      { name: "off", label: "Back to normal when", required: true, placeholder: "temp < 60" },
      { name: "hook", label: "Webhook URL", type: "url", hint: "Called when the alarm starts." },
    ],
    submit: (v) => api("POST", "/rules/detector-models", {
      name: v.name, input: v.input, key: v.key, initial_state: "normal",
      states: [
        { name: "normal", transitions: [{ condition: v.on, next_state: "alarm", actions: v.hook ? [{ type: "webhook", url: v.hook }] : [] }] },
        { name: "alarm", transitions: [{ condition: v.off, next_state: "normal" }] },
      ],
    }),
  }).then((ok) => ok && saved(ctx, "Model created")());
}

export const rules = {
  title: "rules",
  about: "State machines for devices.",
  async load() {
    const { detector_models: models } = await get("/rules/detector-models");
    const detectors = await Promise.all(models.map((m) => get(`/rules/detector-models/${enc(m.name)}/detectors`)));
    return models.map((m, i) => ({ model: m, detectors: detectors[i].detectors }));
  },
  render(list, ctx) {
    const sendInput = (input) => form({
      title: `Send an input to ${input}`, action: "Send", intro: "This is a real input: it can change states and call webhooks.",
      fields: [{ name: "json", label: "JSON", type: "textarea", code: true, rows: 6, required: true, value: '{"device": {"id": "pump-1"}, "temp": 91}' }],
      submit: (v) => {
        try {
          JSON.parse(v.json);
        } catch (err) {
          throw new Error("That isn't valid JSON: " + err.message);
        }
        return api("POST", `/rules/inputs/${enc(input)}`, JSON.parse(v.json));
      },
    }).then((r) => {
      if (!r) return;
      toast(r.results.map((o) => o.skipped ? `${o.detector_model}: ${o.skipped}` : o.transitioned ? `${o.key}: ${o.from} to ${o.to}` : `${o.key} stays ${o.to}`).join(". "));
      ctx.refresh();
    });
    return section("Detector models", button("New model", () => modelForm(ctx), "primary"), list.length
      ? list.map(({ model: m, detectors }) => h("div", { class: "block" },
        h("div", { class: "head" }, h("h3", null, m.name), h("div", { class: "acts" },
          button("Send input", () => sendInput(m.input), "small"), button("Edit", () => modelForm(ctx, m), "small"),
          del(ctx, m.name, `/rules/detector-models/${enc(m.name)}`, "This also deletes the state of every device it tracks."))),
        h("ul", { class: "flow" }, m.states.flatMap((s) => (s.transitions || []).map((t) =>
          h("li", null, badge(s.name), " to ", badge(t.next_state), " when ", h("code", null, t.condition))))),
        detectors.length
          ? table([m.key || "Detector", "State", "Updated", ""], detectors.map((d) => [h("b", null, d.key), badge(d.state, d.state === m.initial_state ? "good" : "bad"), when(d.updated_at),
            button("Reset", async () => { await api("DELETE", `/rules/detector-models/${enc(m.name)}/detectors/${enc(d.key)}`); saved(ctx, `${d.key} was reset`)(); }, "small quiet")]))
          : h("p", { class: "muted" }, "No inputs yet. Post JSON to ", h("code", null, `/rules/inputs/${m.input}`), ".")))
      : empty("No detector models yet."));
  },
};

// ---- button ----

const buttonPage = {
  title: "button",
  about: "Buttons that call webhooks.",
  async load([id]) {
    const { buttons } = await get("/button/buttons");
    const found = buttons.find((b) => b.id === id);
    return { buttons, open: found, presses: found ? (await get(`/button/buttons/${enc(id)}/presses`)).presses : [] };
  },
  render({ buttons, open, presses }, ctx) {
    const edit = (b) => form({
      title: b ? `Edit ${b.name}` : "New button",
      fields: [
        { name: "name", label: "Name", required: true, value: b?.name, placeholder: "Doorbell" },
        { name: "webhooks", label: "Webhook URLs", type: "textarea", rows: 4, value: b?.webhooks.join("\n"), hint: "One per line. Discord and Slack webhooks work as they are." },
      ],
      submit: (v) => api(b ? "PUT" : "POST", "/button/buttons" + (b ? "/" + enc(b.id) : ""), { name: v.name, webhooks: v.webhooks.split("\n").map((s) => s.trim()).filter(Boolean) }),
    }).then((ok) => ok && saved(ctx, "Button saved")());
    const press = (b, type, label) => button(label, async () => {
      const p = await api("POST", `/button/press/${enc(b.token)}?type=${type}`);
      const failed = p.deliveries.filter((d) => d.error).length;
      toast(failed ? `Pressed, but ${plural(failed, "webhook")} failed. See the history` : p.deliveries.length ? `Pressed. ${plural(p.deliveries.length, "webhook")} called` : "Pressed. This button has no webhooks", failed > 0);
      ctx.refresh();
    }, "small", { "aria-label": `${label} press ${b.name}` });
    if (open) {
      return [h("p", null, h("a", { href: "#/button" }, "All buttons")),
        section(`${open.name} history`, null, presses.length
          ? table(["Press", "When", "Webhooks"], presses.map((p) => [p.click_type.toLowerCase(), when(p.at), (p.deliveries || []).length
            ? p.deliveries.map((d) => h("div", { class: "delivery" }, badge(d.status || "failed", d.error ? "bad" : "good"), " ", h("span", null, d.error || d.url)))
            : "none"]))
          : empty("Not pressed yet."))];
    }
    return section("Buttons", button("New button", () => edit(), "primary"), buttons.length
      ? h("ul", { class: "tiles" }, buttons.map((b) => h("li", null,
        h("h3", null, b.name), h("p", { class: "muted" }, plural(b.webhooks.length, "webhook")),
        h("div", { class: "press" }, press(b, "single", "Single"), press(b, "double", "Double"), press(b, "long", "Long")),
        h("div", { class: "acts" }, button("Copy link", () => copy(b.press_url), "small quiet"),
          h("a", { class: "btn small quiet", href: "#/button/" + enc(b.id) }, "History"), button("Edit", () => edit(b), "small quiet"),
          button("New link", async () => {
            if (await form({ title: `Replace the link for ${b.name}?`, intro: "The old press link stops working straight away.", action: "Replace link", danger: true, submit: () => api("POST", `/button/buttons/${enc(b.id)}/rotate`) })) saved(ctx, "The button has a new link")();
          }, "small quiet"),
          del(ctx, b.name, `/button/buttons/${enc(b.id)}`, "Its press link stops working and its history is deleted.")))))
      : empty("No buttons yet. Create one, then open its link from a phone, a script or a device."));
  },
};
export { buttonPage as button };

// ---- inspect ----

export const inspect = {
  title: "inspect",
  about: "Visual inspection.",
  async load([name]) {
    const { projects } = await get("/inspect/projects");
    const open = projects.find((p) => p.name === name);
    const images = open ? (await get(`/inspect/projects/${enc(name)}/images`)).images.map(({ features, ...image }) => image) : [];
    return { projects, open, images };
  },
  render({ projects, open, images }, ctx) {
    const base = open && `/inspect/projects/${enc(open.name)}`;
    if (!open) {
      const create = () => form({
        title: "New project", intro: "One project per thing you inspect: same camera, same framing.",
        fields: [{ name: "name", label: "Name", required: true, placeholder: "bolts", hint: "Letters, digits, - and _." }],
        submit: (v) => api("POST", "/inspect/projects", v),
      }).then((p) => { if (p) location.hash = "#/inspect/" + enc(p.name); });
      return section("Projects", button("New project", create, "primary"), projects.length
        ? table(["Project", "Good examples", "Bad examples", "Threshold", ""], projects.map((p) => [
          h("a", { href: "#/inspect/" + enc(p.name) }, h("b", null, p.name)), num(p.normal_images), num(p.anomaly_images), num(p.threshold),
          del(ctx, p.name, `/inspect/projects/${enc(p.name)}`, "This deletes all of its images.")]))
        : empty("No projects yet."));
    }
    const upload = () => form({
      title: "Add examples", action: "Upload",
      fields: [
        { name: "files", label: "Images", type: "file", multiple: true, required: true, accept: "image/png,image/jpeg,image/gif", hint: "PNG, JPEG or GIF, up to 20 MB each." },
        { name: "label", label: "They show", type: "select", options: [["normal", "Good items"], ["anomaly", "Defects"]] },
      ],
      submit: async (v) => {
        for (const file of v.files) {
          try {
            await api("POST", `${base}/images?label=${v.label}`, file);
          } catch (err) {
            throw new Error(`${file.name}: ${err.message}`);
          }
        }
      },
    }).then((ok) => ok && saved(ctx, "Images added")());
    const check = async () => {
      let file;
      const d = await form({
        title: "Check an image", action: "Check",
        fields: [{ name: "file", label: "Image", type: "file", required: true, accept: "image/png,image/jpeg,image/gif" }],
        submit: (v) => { file = v.file[0]; return api("POST", `${base}/detect`, file); },
      });
      if (!d) return;
      const url = URL.createObjectURL(file);
      info(d.is_anomalous ? "This looks wrong" : "This looks good",
        h("div", { class: "compare" },
          h("figure", null, h("img", { src: url, alt: "The image you checked", onload: () => URL.revokeObjectURL(url) }), h("figcaption", null, "Yours")),
          h("figure", null, h("img", { src: `${base}/images/${enc(d.nearest_normal.image_id)}`, alt: "The closest good example" }), h("figcaption", null, "Closest good example"))),
        h("p", null, badge(d.is_anomalous ? "anomaly" : "normal", d.is_anomalous ? "bad" : "good"), ` Score ${num(d.anomaly_score)}, threshold ${num(d.threshold)}: ${d.reason}.`),
        d.model && h("p", { class: "muted" }, `${d.model.model}: ${d.model.error || d.model.reason}`));
    };
    const threshold = () => form({
      title: "Threshold", intro: "Images that score above this are anomalies. Lower is stricter.",
      fields: [{ name: "threshold", label: "Threshold, between 0 and 1", type: "number", required: true, min: 0, max: 1, value: open.threshold }],
      submit: (v) => api("PUT", base, v),
    }).then((ok) => ok && saved(ctx, "Threshold saved")());
    return [h("p", null, h("a", { href: "#/inspect" }, "All projects")),
      section(open.name, [open.normal_images > 0 && button("Check an image", check, "primary"), button("Add examples", upload, open.normal_images ? "" : "primary"), button(`Threshold ${num(open.threshold)}`, threshold)],
        images.length
          ? h("ul", { class: "images" }, images.map((im) => h("li", null, h("img", { src: `${base}/images/${enc(im.id)}`, alt: im.label === "normal" ? "Good example" : "Defect example", loading: "lazy" }),
            h("div", null, badge(im.label === "normal" ? "good" : "defect", im.label === "normal" ? "good" : "bad"), del(ctx, "this image", `${base}/images/${enc(im.id)}`)))))
          : empty("Add a few images of good items. New images are compared with them."))];
  },
};

// ---- send ----

const campaignKind = { sent: "good", sending: "busy", interrupted: "bad" };

export const send = {
  title: "send",
  about: "Email campaigns.",
  async load([tab]) {
    const [campaigns, contacts, segments, templates, log] = await Promise.all([get("/send/campaigns"), get("/send/contacts"), get("/send/segments"), get("/send/templates"),
      tab === "log" ? get("/send/log?limit=200") : { log: [] }]);
    return { campaigns: campaigns.campaigns, contacts: contacts.contacts, segments: segments.segments, templates: templates.templates, log: log.log };
  },
  render(data, ctx) {
    const tabs = { campaigns: campaignsTab, contacts: contactsTab, segments: segmentsTab, templates: templatesTab, log: logTab };
    const tab = tabs[ctx.args[0]] ? ctx.args[0] : "campaigns";
    return [h("nav", { class: "tabs", "aria-label": "send" }, Object.keys(tabs).map((t) =>
      h("a", { href: "#/send/" + t, "aria-current": t === tab ? "page" : null }, t[0].toUpperCase() + t.slice(1)))), tabs[tab](data, ctx)];
  },
};

function campaignsTab({ campaigns, contacts, segments, templates }, ctx) {
  const templateName = Object.fromEntries(templates.map((t) => [t.id, t.name]));
  const segment = Object.fromEntries(segments.map((s) => [s.id, s]));
  const subscribed = contacts.filter((c) => !c.unsubscribed).length;
  const create = () => form({
    title: "New campaign", action: "Create draft", intro: "Nothing is sent until you press Send.",
    fields: [
      { name: "name", label: "Name", required: true, placeholder: "December news" },
      { name: "template_id", label: "Template", type: "select", options: templates.map((t) => [t.id, t.name]) },
      { name: "segment_id", label: "Send to", type: "select", options: [["", `Everyone subscribed (${subscribed})`], ...segments.map((s) => [s.id, `${s.name} (${s.contacts})`])] },
      { name: "from", label: "From", placeholder: "News <news@example.com>", hint: "Empty uses KEPT_SMTP_FROM." },
    ],
    submit: (v) => api("POST", "/send/campaigns", v),
  }).then((ok) => ok && saved(ctx, "Draft created")());
  const launch = (c) => {
    const n = c.segment_id ? segment[c.segment_id]?.contacts ?? 0 : subscribed;
    return form({ title: `Send ${c.name}?`, intro: `This emails ${plural(n, "person", "people")} now and can't be undone.`, action: `Send to ${n}`, submit: () => api("POST", `/send/campaigns/${enc(c.id)}/send`) })
      .then((ok) => ok && saved(ctx, "Sending")());
  };
  return section("Campaigns", templates.length > 0 && button("New campaign", create, "primary"), campaigns.length
    ? table(["Campaign", "Template", "To", "Status", "Result", ""], campaigns.map((c) => [h("b", null, c.name), templateName[c.template_id] || "deleted",
      c.segment_id ? segment[c.segment_id]?.name || "deleted" : "Everyone", badge(c.status, campaignKind[c.status]),
      c.status === "draft" ? "–" : `${c.sent} of ${c.total} sent${c.failed ? `, ${c.failed} failed` : ""}${c.skipped ? `, ${c.skipped} skipped` : ""}`,
      c.status === "draft" && button("Send", () => launch(c), "small primary")]))
    : empty(templates.length ? "No campaigns yet." : "Create a template first. A campaign sends one template to a group of contacts."));
}

function contactsTab({ contacts }, ctx) {
  const edit = (c) => form({
    title: c ? `Edit ${c.email}` : "New contact",
    fields: [
      { name: "email", label: "Email", type: "email", required: true, value: c?.email },
      { name: "name", label: "Name", value: c?.name },
      { name: "tags", label: "Tags", value: c?.tags.join(", "), hint: "Separated by commas. Segments pick contacts by tag." },
      { name: "attributes", label: "Attributes", type: "textarea", code: true, rows: 3, value: Object.entries(c?.attributes || {}).map(([k, v]) => `${k} = ${v}`).join("\n"), hint: "One per line, such as city = Hobart. Templates can use them." },
      { name: "unsubscribed", label: "Unsubscribed", type: "checkbox", value: c?.unsubscribed },
    ],
    submit: (v) => {
      const attributes = {};
      for (const line of v.attributes.split("\n").filter((l) => l.trim())) {
        const at = line.indexOf("=");
        if (at < 1) throw new Error(`Can't read "${line.trim()}". Write it as: name = value`);
        attributes[line.slice(0, at).trim()] = line.slice(at + 1).trim();
      }
      return api(c ? "PUT" : "POST", "/send/contacts" + (c ? "/" + enc(c.id) : ""), { ...v, tags: lines(v.tags), attributes });
    },
  }).then((ok) => ok && saved(ctx, "Contact saved")());
  return section("Contacts", button("New contact", () => edit(), "primary"), contacts.length
    ? [table(["Email", "Name", "Tags", "Status", ""], contacts.slice(0, 500).map((c) => [h("b", null, c.email), c.name || "–", c.tags.map((t) => [badge(t), " "]),
      badge(c.unsubscribed ? "unsubscribed" : "subscribed", c.unsubscribed ? "" : "good"),
      [button("Edit", () => edit(c), "small quiet"), del(ctx, c.email, `/send/contacts/${enc(c.id)}`)]])),
    contacts.length > 500 && h("p", { class: "muted" }, `Showing 500 of ${contacts.length.toLocaleString()}. Use the API for the rest.`)]
    : empty("No contacts yet."));
}

function segmentsTab({ segments }, ctx) {
  const edit = (s) => form({
    title: s ? `Edit ${s.name}` : "New segment",
    fields: [
      { name: "name", label: "Name", required: true, value: s?.name, placeholder: "Newsletter" },
      { name: "tags", label: "Tags", value: s?.tags.join(", "), hint: "Separated by commas. Empty means every subscribed contact." },
      { name: "match", label: "Contacts need", type: "select", value: s?.match || "any", options: [["any", "Any of the tags"], ["all", "All of the tags"]] },
    ],
    submit: (v) => api(s ? "PUT" : "POST", "/send/segments" + (s ? "/" + enc(s.id) : ""), { ...v, tags: lines(v.tags) }),
  }).then((ok) => ok && saved(ctx, "Segment saved")());
  return section("Segments", button("New segment", () => edit(), "primary"), segments.length
    ? table(["Segment", "Tags", "Contacts", ""], segments.map((s) => [h("b", null, s.name),
      s.tags.length ? [s.tags.length > 1 && (s.match === "all" ? "All of " : "Any of "), s.tags.map((t) => [badge(t), " "])] : "Everyone", num(s.contacts),
      [button("Edit", () => edit(s), "small quiet"), del(ctx, s.name, `/send/segments/${enc(s.id)}`, "Its contacts stay. Drafts that use it can't be sent.")]]))
    : empty("No segments yet. A segment is a group of contacts that share tags."));
}

function templatesTab({ templates }, ctx) {
  const edit = (t) => form({
    title: t ? `Edit ${t.name}` : "New template",
    intro: "Use {{name}}, {{email}}, {{unsubscribe_url}} or any contact attribute.",
    fields: [
      { name: "name", label: "Name", required: true, value: t?.name },
      { name: "subject", label: "Subject", required: true, value: t?.subject, placeholder: "News for {{name}}" },
      { name: "text", label: "Plain text", type: "textarea", rows: 6, value: t ? t.text : "Hi {{name}},\n\n\nUnsubscribe: {{unsubscribe_url}}" },
      { name: "html", label: "HTML", type: "textarea", code: true, rows: 6, value: t?.html },
    ],
    submit: (v) => api(t ? "PUT" : "POST", "/send/templates" + (t ? "/" + enc(t.id) : ""), v),
  }).then((ok) => ok && saved(ctx, "Template saved")());
  const preview = async (t) => {
    const p = await api("POST", `/send/templates/${enc(t.id)}/preview`, { vars: { name: "Ada", email: "ada@example.com", unsubscribe_url: "https://example.com/unsubscribe" } });
    // The sandbox has no permissions: the email's HTML cannot run scripts or reach the app.
    info(p.subject, p.html && h("iframe", { sandbox: "", srcdoc: p.html, title: "HTML version" }), p.text && h("pre", null, p.text));
  };
  return section("Templates", button("New template", () => edit(), "primary"), templates.length
    ? table(["Template", "Subject", ""], templates.map((t) => [h("b", null, t.name), t.subject,
      [button("Preview", () => preview(t), "small quiet"), button("Edit", () => edit(t), "small quiet"), del(ctx, t.name, `/send/templates/${enc(t.id)}`, "Drafts that use it can't be sent.")]]))
    : empty("No templates yet."));
}

function logTab({ log, campaigns }) {
  const name = Object.fromEntries(campaigns.map((c) => [c.id, c.name]));
  return section("Send log", null, log.length
    ? table(["Email", "Campaign", "Status", "When"], log.map((l) => [h("b", null, l.email), name[l.campaign_id] || "–",
      [badge(l.status, { sent: "good", failed: "bad" }[l.status]), l.error && h("div", { class: "muted" }, l.error)], when(l.at)]))
    : empty("Nothing has been sent yet."));
}
