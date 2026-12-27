// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 kept contributors

package main

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

// serve runs one request against g with extra headers, given in pairs.
func serve(g http.Handler, method, target, body string, hdr ...string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, target, strings.NewReader(body))
	for i := 0; i+1 < len(hdr); i += 2 {
		r.Header.Set(hdr[i], hdr[i+1])
	}
	w := httptest.NewRecorder()
	g.ServeHTTP(w, r)
	return w
}

func TestAppFiles(t *testing.T) {
	g := newGateway(config{})
	for path, ctype := range map[string]string{
		"/": "text/html", "/app/app.js": "text/javascript", "/app/app.css": "text/css",
		"/app/manifest.webmanifest": "application/manifest+json", "/app/kept.svg": "image/svg+xml",
	} {
		w := serve(g, "GET", path, "")
		if w.Code != 200 || !strings.HasPrefix(w.Header().Get("Content-Type"), ctype) {
			t.Errorf("%s: %d %s", path, w.Code, w.Header().Get("Content-Type"))
		}
		if !strings.Contains(w.Header().Get("Content-Security-Policy"), "frame-ancestors 'none'") {
			t.Errorf("%s has no content security policy", path)
		}
		if again := serve(g, "GET", path, "", "If-None-Match", w.Header().Get("ETag")); again.Code != 304 {
			t.Errorf("%s revalidated: %d, want 304", path, again.Code)
		}
	}
}

func TestSignIn(t *testing.T) {
	btn := fakeService(t, "button")
	g := newGateway(config{APIKey: "s3cret", Services: map[string]*url.URL{"button": mustURL(t, btn.URL)}})

	if w := serve(g, "GET", "/api/session", ""); !strings.Contains(w.Body.String(), `"signed_in":false`) {
		t.Fatalf("before: %s", w.Body)
	}
	if w := serve(g, "POST", "/api/session", `{"key":"wrong"}`); w.Code != 401 || w.Header().Get("Set-Cookie") != "" {
		t.Fatalf("wrong key: %d %q", w.Code, w.Header().Get("Set-Cookie"))
	}
	w := serve(g, "POST", "/api/session", `{"key":"s3cret"}`, "X-Forwarded-Proto", "https")
	set := w.Header().Get("Set-Cookie")
	if w.Code != 200 || strings.Contains(set, "s3cret") {
		t.Fatalf("sign in: %d %q", w.Code, set)
	}
	for _, want := range []string{"HttpOnly", "SameSite=Strict", "Secure"} {
		if !strings.Contains(set, want) {
			t.Errorf("cookie %q is missing %s", set, want)
		}
	}
	cookie, _, _ := strings.Cut(set, ";")

	// The session opens the API, and the service receives the key, not the cookie.
	w = serve(g, "GET", "/button/buttons", "", "Cookie", cookie)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"auth":"Bearer s3cret"`) {
		t.Fatalf("with session: %d %s", w.Code, w.Body)
	}
	if w := serve(g, "GET", "/button/buttons", "", "Cookie", cookie+"0"); w.Code != 401 {
		t.Fatalf("forged session: %d", w.Code)
	}
	// Changing the key signs everyone out.
	other := newGateway(config{APIKey: "new", Services: g.cfg.Services})
	if w := serve(other, "GET", "/button/buttons", "", "Cookie", cookie); w.Code != 401 {
		t.Fatalf("old session after a key change: %d", w.Code)
	}
}

func TestServicesNeverSeeTheSession(t *testing.T) {
	var got string
	ts := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { got = r.Header.Get("Cookie") }))
	defer ts.Close()
	g := newGateway(config{Services: map[string]*url.URL{"flags": mustURL(t, ts.URL)}})
	serve(g, "GET", "/flags/flags", "", "Cookie", "a=1; "+sessionCookie+"=x; b=2")
	if got != "a=1; b=2" {
		t.Fatalf("service saw cookies %q", got)
	}
}

func TestCrossSiteWritesAreRefused(t *testing.T) {
	fl := fakeService(t, "flags")
	btn := fakeService(t, "button")
	open := newGateway(config{Services: map[string]*url.URL{"flags": mustURL(t, fl.URL), "button": mustURL(t, btn.URL)}})
	keyed := newGateway(config{APIKey: "k", Services: open.cfg.Services})
	for _, c := range []struct {
		name string
		g    *gateway
		path string
		hdr  []string
		want int
	}{
		{"another site", open, "/flags/flags", []string{"Sec-Fetch-Site", "cross-site"}, 403},
		{"another site, old browser", open, "/flags/flags", []string{"Origin", "https://evil.example"}, 403},
		{"made-up header", open, "/flags/flags", []string{"Sec-Fetch-Site", "cross-site", "Authorization", "Bearer "}, 403},
		{"the app", open, "/flags/flags", []string{"Sec-Fetch-Site", "same-origin", "Origin", "http://example.com"}, 200},
		{"the app, old browser", open, "/flags/flags", []string{"Origin", "http://example.com"}, 200},
		{"curl", open, "/flags/flags", nil, 200},
		{"press link from a web page", open, "/button/press/abc", []string{"Sec-Fetch-Site", "cross-site"}, 200},
		{"own web page with the key", keyed, "/flags/flags", []string{"Sec-Fetch-Site", "cross-site", "Authorization", "Bearer k"}, 200},
		{"sign-in from another site", keyed, "/api/session", []string{"Sec-Fetch-Site", "cross-site"}, 403},
	} {
		if w := serve(c.g, "POST", c.path, `{"key":"k"}`, c.hdr...); w.Code != c.want {
			t.Errorf("%s: %d, want %d", c.name, w.Code, c.want)
		}
	}
}
