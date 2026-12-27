// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 kept contributors

package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"embed"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"net/http"
	"net/url"
	"strings"
)

// The kept app: a static, dependency-free web app that manages every service
// through the gateway. Its files hold no data, so they are served without the
// API key; everything it shows comes from the API, which does need it.
//
//go:embed app
var appFS embed.FS

const appCSP = "default-src 'self'; img-src 'self' blob: data:; object-src 'none'; " +
	"base-uri 'none'; form-action 'self'; frame-ancestors 'none'"

// appHandler serves the app at / and its files under /app/.
func appHandler() http.Handler {
	files, err := fs.Sub(appFS, "app")
	if err != nil {
		panic(err) // the directory is embedded, so this cannot happen
	}
	// Embedded files have no modification time. One tag over all of them lets
	// browsers revalidate cheaply and never run a stale app after an upgrade.
	sum := sha256.New()
	_ = fs.WalkDir(files, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := fs.ReadFile(files, p)
		sum.Write([]byte(p))
		sum.Write(b)
		return err
	})
	tag := `"` + hex.EncodeToString(sum.Sum(nil))[:16] + `"`
	static := http.StripPrefix("/app/", http.FileServerFS(files))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", appCSP)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cache-Control", "no-cache")
		h.Set("ETag", tag)
		if r.URL.Path == "/" {
			http.ServeFileFS(w, r, files, "index.html")
			return
		}
		if strings.HasSuffix(r.URL.Path, ".webmanifest") {
			h.Set("Content-Type", "application/manifest+json")
		}
		static.ServeHTTP(w, r)
	})
}

// ---- sign-in ----

// Browsers cannot attach a Bearer header to a page load or an image, so the
// app trades the API key for a cookie. The cookie is derived from the key: it
// needs no storage, survives restarts, and dies when the key changes. Scripts
// cannot read it, and other sites cannot send it.
const sessionCookie = "kept_session"

func sessionValue(apiKey string) string {
	m := hmac.New(sha256.New, []byte(apiKey))
	m.Write([]byte("kept app session v1"))
	return hex.EncodeToString(m.Sum(nil))
}

func (g *gateway) hasSession(r *http.Request) bool {
	c, err := r.Cookie(sessionCookie)
	return err == nil && g.cfg.APIKey != "" &&
		subtle.ConstantTimeCompare([]byte(c.Value), []byte(sessionValue(g.cfg.APIKey))) == 1
}

func (g *gateway) getSession(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{
		"key_required": g.cfg.APIKey != "",
		"signed_in":    g.cfg.APIKey == "" || g.hasSession(r) || g.authorized(r),
		"version":      version,
	})
}

func (g *gateway) signIn(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Key string `json:"key"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if g.cfg.APIKey != "" {
		if subtle.ConstantTimeCompare([]byte(in.Key), []byte(g.cfg.APIKey)) != 1 {
			writeError(w, http.StatusUnauthorized, "that key does not match KEPT_API_KEY")
			return
		}
		http.SetCookie(w, g.cookie(r, sessionValue(g.cfg.APIKey), 30*24*60*60))
	}
	writeJSON(w, http.StatusOK, map[string]any{"signed_in": true})
}

func (g *gateway) signOut(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, g.cookie(r, "", -1))
	writeJSON(w, http.StatusOK, map[string]any{"signed_in": false})
}

func (g *gateway) cookie(r *http.Request, value string, maxAge int) *http.Cookie {
	return &http.Cookie{
		Name: sessionCookie, Value: value, Path: "/", MaxAge: maxAge,
		HttpOnly: true, SameSite: http.SameSiteStrictMode,
		Secure: r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https"),
	}
}

// crossSite reports whether another website's page made this browser send the
// request. Without a key (or with a session) nothing else would stop a page on
// the internet from changing things on someone's localhost.
func crossSite(r *http.Request) bool {
	switch r.Method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return false
	}
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" {
		return site != "same-origin" && site != "none"
	}
	origin := r.Header.Get("Origin")
	if origin == "" {
		return false // not a browser
	}
	u, err := url.Parse(origin)
	return err != nil || !strings.EqualFold(u.Host, r.Host)
}
