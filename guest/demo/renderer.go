package main

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"log"
	"math"
	"net/http"
	"os"
	"strconv"
	"sync/atomic"
	"time"
)

func rendererHandler(node, pod string) http.Handler {
	var completed atomic.Uint64
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "ok") })
	mux.HandleFunc("/metrics", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; version=0.0.4")
		fmt.Fprintf(w, "# TYPE render_tiles_total counter\nrender_tiles_total %d\n", completed.Load())
	})
	mux.HandleFunc("/api/tile", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		seed, err := strconv.Atoi(r.URL.Query().Get("seed"))
		if err != nil || seed < 0 || seed > 1000000 {
			http.Error(w, "seed must be 0 to 1000000", 400)
			return
		}
		work := 128
		if value := r.URL.Query().Get("work"); value != "" {
			work, err = strconv.Atoi(value)
			if err != nil || work < 16 || work > 512 {
				http.Error(w, "work must be 16 to 512", 400)
				return
			}
		}
		start := time.Now()
		tile := image.NewRGBA(image.Rect(0, 0, 96, 64))
		zoom := 1 + float64(seed%12)/4
		offset := math.Sin(float64(seed)*0.3) * 0.3
		for y := 0; y < 64; y++ {
			if r.Context().Err() != nil {
				return
			}
			for x := 0; x < 96; x++ {
				cr := (float64(x)/96*3-2)/zoom + offset
				ci := (float64(y)/64*2 - 1) / zoom
				zr, zi, n := 0.0, 0.0, 0
				for n < work && zr*zr+zi*zi < 4 {
					zr, zi = zr*zr-zi*zi+cr, 2*zr*zi+ci
					n++
				}
				c := color.RGBA{uint8(n * 13), uint8(n*7 + seed%255), uint8(n*3 + 80), 255}
				if n == work {
					c = color.RGBA{20, 38, 58, 255}
				}
				tile.SetRGBA(x, y, c)
			}
		}
		var encoded bytes.Buffer
		if err := png.Encode(&encoded, tile); err != nil {
			http.Error(w, "encoding failed", 500)
			return
		}
		completed.Add(1)
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Render-Node", node)
		w.Header().Set("X-Render-Pod", pod)
		w.Header().Set("X-Render-Ms", strconv.FormatInt(time.Since(start).Milliseconds(), 10))
		w.Write(encoded.Bytes())
	})
	return mux
}

func runRenderer() {
	server := &http.Server{Addr: ":8081", Handler: rendererHandler(os.Getenv("NODE_NAME"), os.Getenv("POD_NAME")), ReadHeaderTimeout: 10 * time.Second}
	log.Fatal(server.ListenAndServe())
}
