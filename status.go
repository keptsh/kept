// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 kept contributors

package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Status is what the gateway knows about one service right now.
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
