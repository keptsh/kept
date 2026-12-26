// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 kept contributors

package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

// fakeService answers /healthz as `name` and echoes every other request.
func fakeService(t *testing.T, name string) *httptest.Server {
	t.Helper()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/healthz" {
			writeJSON(w, 200, map[string]any{"ok": true, "service": name, "version": "0.1.0"})
			return
		}
		body, _ := io.ReadAll(r.Body)
		writeJSON(w, 200, map[string]any{
			"service": name, "method": r.Method, "path": r.URL.Path, "query": r.URL.RawQuery,
			"auth": r.Header.Get("Authorization"), "prefix": r.Header.Get("X-Forwarded-Prefix"),
			"body": string(body),
		})
	}))
	t.Cleanup(ts.Close)
	return ts
}

func mustURL(t *testing.T, s string) *url.URL {
	t.Helper()
	u, err := parseServiceURL(s)
	if err != nil {
		t.Fatal(err)
	}
	return u
}

func call(t *testing.T, h http.Handler, method, path, auth, body string) (*http.Response, map[string]any, string) {
	t.Helper()
	ts := httptest.NewServer(h)
	defer ts.Close()
	req, _ := http.NewRequest(method, ts.URL+path, strings.NewReader(body))
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	var m map[string]any
	_ = json.Unmarshal(raw, &m)
	return resp, m, string(raw)
}

func TestHealthz(t *testing.T) {
	g := newGateway(config{APIKey: "k", Services: map[string]*url.URL{}})
	resp, m, _ := call(t, g, "GET", "/healthz", "", "")
	if resp.StatusCode != 200 || m["ok"] != true || m["service"] != "kept" || m["version"] != "0.1.0" {
		t.Fatalf("healthz = %d %v", resp.StatusCode, m)
	}
}

func TestProxyStripsPrefixAndForwards(t *testing.T) {
	tc := fakeService(t, "transcode")
	g := newGateway(config{Services: map[string]*url.URL{"transcode": mustURL(t, tc.URL)}})

	resp, m, _ := call(t, g, "POST", "/transcode/2012-09-25/jobs?x=1", "", `{"a":1}`)
	if resp.StatusCode != 200 {
		t.Fatalf("status %d", resp.StatusCode)
	}
	if m["path"] != "/2012-09-25/jobs" || m["query"] != "x=1" || m["method"] != "POST" || m["body"] != `{"a":1}` || m["prefix"] != "/transcode" {
		t.Fatalf("upstream saw %v", m)
	}

	resp, m, _ = call(t, g, "GET", "/transcode/", "", "")
	if resp.StatusCode != 200 || m["path"] != "/" {
		t.Fatalf("root: %d %v", resp.StatusCode, m)
	}
	resp, _, _ = call(t, g, "GET", "/transcode?y=2", "", "")
	if resp.StatusCode != http.StatusPermanentRedirect || resp.Header.Get("Location") != "/transcode/?y=2" {
		t.Fatalf("bare service path: %d %q", resp.StatusCode, resp.Header.Get("Location"))
	}
}

func TestProxyWithBasePath(t *testing.T) {
	tc := fakeService(t, "flags")
	g := newGateway(config{Services: map[string]*url.URL{"flags": mustURL(t, tc.URL+"/base/")}})
	_, m, _ := call(t, g, "GET", "/flags/flags", "", "")
	if m["path"] != "/base/flags" {
		t.Fatalf("upstream path = %v", m["path"])
	}
}

func TestUnknownAndUnconfiguredServices(t *testing.T) {
	g := newGateway(config{Services: map[string]*url.URL{}})
	resp, m, _ := call(t, g, "GET", "/nope/x", "", "")
	if resp.StatusCode != 404 || m["error"] == nil {
		t.Fatalf("unknown: %d %v", resp.StatusCode, m)
	}
	resp, m, _ = call(t, g, "GET", "/watch/metrics", "", "")
	if resp.StatusCode != 503 || !strings.Contains(m["error"].(string), "KEPT_WATCH_URL") {
		t.Fatalf("unconfigured: %d %v", resp.StatusCode, m)
	}
}

func TestUnreachableServiceIs502(t *testing.T) {
	dead := httptest.NewServer(http.NotFoundHandler())
	u := mustURL(t, dead.URL)
	dead.Close()
	g := newGateway(config{Services: map[string]*url.URL{"rules": u}})
	resp, m, _ := call(t, g, "GET", "/rules/detectors", "", "")
	if resp.StatusCode != 502 || m["error"] != "rules is unreachable" {
		t.Fatalf("got %d %v", resp.StatusCode, m)
	}
}

func TestAPIKey(t *testing.T) {
	btn := fakeService(t, "button")
	send := fakeService(t, "send")
	g := newGateway(config{APIKey: "s3cret", Services: map[string]*url.URL{
		"button": mustURL(t, btn.URL), "send": mustURL(t, send.URL),
	}})

	for _, path := range []string{"/", "/api/services", "/button/buttons", "/send/campaigns", "/button/press/../buttons", "/nope"} {
		for _, auth := range []string{"", "Bearer nope", "s3cret"} {
			resp, m, _ := call(t, g, "GET", path, auth, "")
			if resp.StatusCode != 401 || m["error"] == nil {
				t.Fatalf("GET %s with %q: %d, want 401", path, auth, resp.StatusCode)
			}
		}
	}

	resp, m, _ := call(t, g, "GET", "/button/buttons", "Bearer s3cret", "")
	if resp.StatusCode != 200 || m["auth"] != "Bearer s3cret" {
		t.Fatalf("authorized proxy: %d %v (key must pass through)", resp.StatusCode, m)
	}
	resp, _, _ = call(t, g, "GET", "/", "Bearer s3cret", "")
	if resp.StatusCode != 200 {
		t.Fatalf("authorized dashboard: %d", resp.StatusCode)
	}

	// Links handed to other people stay public, as do health checks.
	for _, path := range []string{"/healthz", "/button/healthz", "/button/press/abc123", "/send/unsubscribe/tok"} {
		resp, _, _ := call(t, g, "GET", path, "", "")
		if resp.StatusCode != 200 {
			t.Fatalf("public %s: %d", path, resp.StatusCode)
		}
	}
}

func TestDashboardAndStatusAPI(t *testing.T) {
	tc := fakeService(t, "transcode")
	wrong := fakeService(t, "flags") // configured as "watch": answers with the wrong name
	dead := httptest.NewServer(http.NotFoundHandler())
	deadURL := mustURL(t, dead.URL)
	dead.Close()
	g := newGateway(config{Services: map[string]*url.URL{
		"transcode": mustURL(t, tc.URL), "watch": mustURL(t, wrong.URL), "rules": deadURL,
	}})

	_, m, _ := call(t, g, "GET", "/api/services", "", "")
	list := m["services"].([]any)
	if len(list) != len(catalog) {
		t.Fatalf("want %d services, got %d", len(catalog), len(list))
	}
	byName := map[string]map[string]any{}
	for _, s := range list {
		byName[s.(map[string]any)["name"].(string)] = s.(map[string]any)
	}
	if s := byName["transcode"]; s["up"] != true || s["version"] != "0.1.0" || s["configured"] != true {
		t.Fatalf("transcode = %v", s)
	}
	if s := byName["watch"]; s["up"] != false || s["error"] != "answered as flags" {
		t.Fatalf("watch = %v", s)
	}
	if s := byName["rules"]; s["up"] != false || s["error"] != "unreachable" {
		t.Fatalf("rules = %v", s)
	}
	if s := byName["send"]; s["configured"] != false || s["up"] != false || s["env"] != "KEPT_SEND_URL" {
		t.Fatalf("send = %v", s)
	}

	resp, _, html := call(t, g, "GET", "/", "", "")
	if resp.StatusCode != 200 || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/html") {
		t.Fatalf("dashboard: %d %s", resp.StatusCode, resp.Header.Get("Content-Type"))
	}
	for _, want := range []string{"1 of 3 configured services up", "transcode", "Amazon Elastic Transcoder", "not configured", "KEPT_SEND_URL", "answered as flags"} {
		if !strings.Contains(html, want) {
			t.Errorf("dashboard missing %q", want)
		}
	}
}

func TestConfigFromEnv(t *testing.T) {
	t.Setenv("KEPT_TRANSCODE_URL", "http://transcode:8081/")
	t.Setenv("KEPT_SEND_URL", "")
	t.Setenv("PORT", "")
	cfg, err := configFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != "8080" || len(cfg.Services) != 1 || cfg.Services["transcode"].String() != "http://transcode:8081" {
		t.Fatalf("cfg = %+v", cfg)
	}
	t.Setenv("KEPT_WATCH_URL", "watch:8082")
	if _, err := configFromEnv(); err == nil || !strings.Contains(err.Error(), "KEPT_WATCH_URL") {
		t.Fatalf("bad URL error = %v", err)
	}
}
