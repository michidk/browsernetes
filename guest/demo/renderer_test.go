package main

import (
	"bytes"
	"image/png"
	"net/http/httptest"
	"testing"
)

func TestRendererReturnsIndependentTilesAndIdentity(t *testing.T) {
	handler := rendererHandler("worker-2", "renderer-abc")
	var first []byte
	for _, seed := range []string{"7", "8", "7"} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest("GET", "/api/tile?seed="+seed+"&work=64", nil))
		if response.Code != 200 {
			t.Fatal(response.Code, response.Body.String())
		}
		config, err := png.DecodeConfig(bytes.NewReader(response.Body.Bytes()))
		if err != nil || config.Width != 96 || config.Height != 64 {
			t.Fatal(config, err)
		}
		if response.Header().Get("X-Render-Node") != "worker-2" || response.Header().Get("X-Render-Pod") != "renderer-abc" {
			t.Fatal(response.Header())
		}
		if first == nil {
			first = bytes.Clone(response.Body.Bytes())
		} else if seed == "7" && !bytes.Equal(first, response.Body.Bytes()) {
			t.Fatal("same input changed between replicas")
		} else if seed == "8" && bytes.Equal(first, response.Body.Bytes()) {
			t.Fatal("different tile inputs produced the same result")
		}
	}
	metrics := httptest.NewRecorder()
	handler.ServeHTTP(metrics, httptest.NewRequest("GET", "/metrics", nil))
	if !bytes.Contains(metrics.Body.Bytes(), []byte("render_tiles_total 3")) {
		t.Fatal(metrics.Body.String())
	}
}
func TestRendererRejectsUnboundedWork(t *testing.T) {
	handler := rendererHandler("worker-1", "test")
	for _, path := range []string{"/api/tile?seed=-1", "/api/tile?seed=x", "/api/tile?seed=1000001", "/api/tile?seed=1&work=999999", "/api/tile?seed=1&work=0"} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest("GET", path, nil))
		if response.Code != 400 {
			t.Fatal(path, response.Code)
		}
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest("POST", "/api/tile?seed=1", nil))
	if response.Code != 405 {
		t.Fatal(response.Code)
	}
}
