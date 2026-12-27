// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 kept contributors

// Command kept is the kept gateway: one address in front of every kept
// service. It reverse-proxies /<service>/... to each service and serves an
// app at / that shows whether each one is up and manages them all.
package main

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

const (
	serviceName = "kept"
	version     = "0.1.0"
)

// Service is one kept service the gateway knows about.
type Service struct {
	Name     string `json:"name"`
	Replaces string `json:"replaces"`
	Retired  string `json:"retired"`
	Port     int    `json:"port"`
	// Public lists path prefixes (inside the service) that stay reachable
	// without the API key, because they are links handed to other people.
	Public []string `json:"-"`
}

// catalog is every HTTP service in the kept family, in dashboard order.
var catalog = []Service{
	{Name: "transcode", Replaces: "Amazon Elastic Transcoder", Retired: "2025-11-13", Port: 8081},
	{Name: "watch", Replaces: "Amazon Lookout for Metrics", Retired: "2025-10-10", Port: 8082},
	{Name: "flags", Replaces: "Amazon CloudWatch Evidently", Retired: "2025-10-17", Port: 8083},
	{Name: "rules", Replaces: "AWS IoT Events", Retired: "2026-05-20", Port: 8084},
	{Name: "button", Replaces: "AWS IoT 1-Click", Retired: "2025-01-29", Port: 8085, Public: []string{"/press/"}},
	{Name: "inspect", Replaces: "Amazon Lookout for Vision", Retired: "2025-10-31", Port: 8086},
	{Name: "send", Replaces: "Amazon Pinpoint (email)", Retired: "2026-10-30", Port: 8087, Public: []string{"/unsubscribe/"}},
}

type config struct {
	APIKey   string
	Port     string
	Services map[string]*url.URL // name -> base URL, only configured ones
}

// configFromEnv reads KEPT_<NAME>_URL for every service in the catalog.
func configFromEnv() (config, error) {
	cfg := config{APIKey: os.Getenv("KEPT_API_KEY"), Port: os.Getenv("PORT"), Services: map[string]*url.URL{}}
	if cfg.Port == "" {
		cfg.Port = "8080"
	}
	for _, s := range catalog {
		key := "KEPT_" + strings.ToUpper(s.Name) + "_URL"
		raw := strings.TrimSpace(os.Getenv(key))
		if raw == "" {
			continue
		}
		u, err := parseServiceURL(raw)
		if err != nil {
			return cfg, fmt.Errorf("%s: %w", key, err)
		}
		cfg.Services[s.Name] = u
	}
	return cfg, nil
}

func parseServiceURL(raw string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimRight(raw, "/"))
	if err != nil {
		return nil, err
	}
	if (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, errBadURL
	}
	return u, nil
}

var errBadURL = errors.New("must be an absolute http(s) URL such as http://transcode:8081")

func main() {
	cfg, err := configFromEnv()
	if err != nil {
		log.Fatalf("kept: %v", err)
	}
	g := newGateway(cfg)
	for _, s := range catalog {
		if u, ok := cfg.Services[s.Name]; ok {
			log.Printf("/%s/ -> %s", s.Name, u)
		}
	}
	addr := ":" + cfg.Port
	log.Printf("kept gateway %s listening on %s", version, addr)
	hs := &http.Server{Addr: addr, Handler: g, ReadHeaderTimeout: 10 * time.Second}
	log.Fatal(hs.ListenAndServe())
}

type gateway struct {
	cfg     config
	mux     *http.ServeMux
	proxies map[string]http.Handler
	client  *http.Client
}

func newGateway(cfg config) *gateway {
	g := &gateway{
		cfg:     cfg,
		mux:     http.NewServeMux(),
		proxies: map[string]http.Handler{},
		client:  &http.Client{Timeout: 3 * time.Second},
	}
	for name, u := range cfg.Services {
		g.proxies[name] = newProxy(name, u)
	}
	g.mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "service": serviceName, "version": version})
	})
	g.mux.HandleFunc("GET /api/services", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"services": g.statuses(r.Context())})
	})
	g.mux.HandleFunc("GET /api/session", g.getSession)
	g.mux.HandleFunc("POST /api/session", g.signIn)
	g.mux.HandleFunc("DELETE /api/session", g.signOut)
	app := appHandler()
	g.mux.Handle("GET /{$}", app)
	g.mux.Handle("GET /app/", app)
	g.mux.HandleFunc("/", g.route)
	return g
}

func (g *gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	public, bearer := g.isPublic(r.URL.Path), g.authorized(r)
	if !bearer && (!public || r.URL.Path == "/api/session") && crossSite(r) {
		writeError(w, http.StatusForbidden, "cross-site request refused")
		return
	}
	if g.cfg.APIKey != "" && !public && !bearer {
		if !g.hasSession(r) {
			w.Header().Set("WWW-Authenticate", "Bearer")
			writeError(w, http.StatusUnauthorized, "missing or invalid API key")
			return
		}
		// The services know the key, not the app's cookie.
		r.Header.Set("Authorization", "Bearer "+g.cfg.APIKey)
	}
	g.mux.ServeHTTP(w, r)
}

func (g *gateway) authorized(r *http.Request) bool {
	if g.cfg.APIKey == "" {
		return false // a header proves nothing when there is no key
	}
	got, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	return ok && subtle.ConstantTimeCompare([]byte(got), []byte(g.cfg.APIKey)) == 1
}

// isPublic reports whether a path is reachable without the API key: the
// app's own files and sign-in, every /healthz, and the links a service hands
// to other people (button presses, unsubscribe links).
func (g *gateway) isPublic(path string) bool {
	switch path {
	case "/", "/healthz", "/api/session":
		return true
	}
	if strings.HasPrefix(path, "/app/") && !strings.Contains(path, "..") {
		return true
	}
	name, rest := splitService(path)
	for _, s := range catalog {
		if s.Name != name {
			continue
		}
		if rest == "/healthz" {
			return true
		}
		for _, p := range s.Public {
			if strings.HasPrefix(rest, p) && !strings.Contains(rest, "..") {
				return true
			}
		}
	}
	return false
}

// splitService turns "/transcode/2012-09-25/jobs" into ("transcode", "/2012-09-25/jobs").
func splitService(path string) (name, rest string) {
	trimmed := strings.TrimPrefix(path, "/")
	name, rest, found := strings.Cut(trimmed, "/")
	if !found {
		return name, "/"
	}
	return name, "/" + rest
}

// route sends /<service>/... to that service's proxy.
func (g *gateway) route(w http.ResponseWriter, r *http.Request) {
	name, _ := splitService(r.URL.Path)
	p, ok := g.proxies[name]
	if !ok {
		for _, s := range catalog {
			if s.Name == name {
				writeError(w, http.StatusServiceUnavailable, name+" is not configured: set KEPT_"+strings.ToUpper(name)+"_URL")
				return
			}
		}
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	if r.URL.Path == "/"+name {
		dest := "/" + name + "/"
		if r.URL.RawQuery != "" {
			dest += "?" + r.URL.RawQuery
		}
		http.Redirect(w, r, dest, http.StatusPermanentRedirect)
		return
	}
	p.ServeHTTP(w, r)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
