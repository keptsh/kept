// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 kept contributors

package main

import (
	"context"
	"encoding/json"
	"html/template"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Status is what the dashboard knows about one service right now.
type Status struct {
	Service
	Path       string `json:"path"`
	EnvVar     string `json:"env"`
	Configured bool   `json:"configured"`
	Up         bool   `json:"up"`
	Version    string `json:"version,omitempty"`
	LatencyMS  int64  `json:"latency_ms,omitempty"`
	Error      string `json:"error,omitempty"`
}

// statuses checks every configured service's /healthz at the same time.
func (g *gateway) statuses(ctx context.Context) []Status {
	out := make([]Status, len(catalog))
	var wg sync.WaitGroup
	for i, s := range catalog {
		out[i] = Status{Service: s, Path: "/" + s.Name + "/", EnvVar: "KEPT_" + strings.ToUpper(s.Name) + "_URL"}
		u, ok := g.cfg.Services[s.Name]
		if !ok {
			continue
		}
		out[i].Configured = true
		wg.Add(1)
		go func(st *Status, base string) {
			defer wg.Done()
			g.check(ctx, st, base)
		}(&out[i], u.String())
	}
	wg.Wait()
	return out
}

func (g *gateway) check(ctx context.Context, st *Status, base string) {
	start := time.Now()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/healthz", nil)
	if err != nil {
		st.Error = err.Error()
		return
	}
	resp, err := g.client.Do(req)
	if err != nil {
		st.Error = "unreachable"
		return
	}
	defer resp.Body.Close()
	st.LatencyMS = time.Since(start).Milliseconds()
	var h struct {
		OK      bool   `json:"ok"`
		Service string `json:"service"`
		Version string `json:"version"`
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	switch {
	case resp.StatusCode != http.StatusOK:
		st.Error = "healthz returned " + resp.Status
	case json.Unmarshal(body, &h) != nil:
		st.Error = "healthz did not return JSON"
	case !h.OK:
		st.Error = "healthz reported ok=false"
	case h.Service != st.Name:
		st.Error = "answered as " + h.Service
	default:
		st.Up, st.Version = true, h.Version
	}
}

func (g *gateway) dashboard(w http.ResponseWriter, r *http.Request) {
	sts := g.statuses(r.Context())
	up, configured := 0, 0
	for _, s := range sts {
		if s.Configured {
			configured++
		}
		if s.Up {
			up++
		}
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_ = dashboardTmpl.Execute(w, map[string]any{
		"Services": sts, "Up": up, "Configured": configured, "Version": version,
		"Checked": time.Now().UTC().Format("2006-01-02 15:04:05 UTC"),
	})
}

var dashboardTmpl = template.Must(template.New("dash").Parse(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="15">
<title>kept · {{.Up}}/{{.Configured}} up</title>
<style>
  :root { color-scheme: light dark; --ok:#1a7f37; --bad:#cf222e; --off:#8c959f; }
  body { font: 15px/1.5 system-ui, -apple-system, Segoe UI, sans-serif; max-width: 880px; margin: 2rem auto; padding: 0 1rem; }
  h1 { margin: 0; font-size: 1.6rem; }
  .motto { margin: .2rem 0 1.5rem; opacity: .7; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: .55rem .5rem; border-bottom: 1px solid rgba(127,127,127,.25); }
  th { font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; opacity: .7; }
  .dot { display: inline-block; width: .6rem; height: .6rem; border-radius: 50%; margin-right: .4rem; }
  .up .dot { background: var(--ok); } .down .dot { background: var(--bad); } .off .dot { background: var(--off); }
  .down .state { color: var(--bad); } .off { opacity: .6; }
  code { font-size: .9em; }
  footer { margin-top: 1.5rem; font-size: .85rem; opacity: .7; }
</style>
</head>
<body>
<h1>kept</h1>
<p class="motto">Open source that doesn't get shut down. {{.Up}} of {{.Configured}} configured services up.</p>
<table>
<thead><tr><th>Service</th><th>Status</th><th>Replaces</th><th>Path</th></tr></thead>
<tbody>
{{range .Services}}
<tr class="{{if .Up}}up{{else if .Configured}}down{{else}}off{{end}}">
  <td><span class="dot"></span><strong>{{.Name}}</strong></td>
  <td class="state">{{if .Up}}up · v{{.Version}} · {{.LatencyMS}} ms{{else if .Configured}}down · {{.Error}}{{else}}not configured{{end}}</td>
  <td>{{.Replaces}} <small>(retired {{.Retired}})</small></td>
  <td>{{if .Configured}}<code>{{.Path}}</code>{{else}}set <code>{{.EnvVar}}</code>{{end}}</td>
</tr>
{{end}}
</tbody>
</table>
<footer>gateway v{{.Version}} · checked {{.Checked}} · refreshes every 15s · JSON at <code>/api/services</code> · AGPL-3.0</footer>
</body>
</html>
`))
