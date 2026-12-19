package main

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/jackc/pgx/v5/pgxpool"
	"log"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"time"
)

var requests atomic.Uint64

func main() {
	if os.Getenv("APP_MODE") == "renderer" {
		runRenderer()
		return
	}
	ctx := context.Background()
	var pool *pgxpool.Pool
	var err error
	for i := 0; i < 120; i++ {
		pool, err = pgxpool.New(ctx, os.Getenv("DATABASE_URL"))
		if err == nil {
			err = pool.Ping(ctx)
		}
		if err == nil {
			break
		}
		if pool != nil {
			pool.Close()
		}
		time.Sleep(time.Second)
	}
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()
	_, err = pool.Exec(ctx, `CREATE TABLE IF NOT EXISTS messages (id BIGSERIAL PRIMARY KEY, body TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`)
	if err != nil {
		log.Fatal(err)
	}
	base := os.Getenv("BASE_PATH")
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Browser-Node", os.Getenv("NODE_NAME"))
		w.Header().Set("X-Browser-Pod", os.Getenv("POD_NAME"))
		w.Header().Set("Cache-Control", "no-store")
		requests.Add(1)
		path := strings.TrimPrefix(r.URL.Path, base)
		if path != "/healthz" && path != "/metrics" {
			log.Printf("request method=%s path=%q", r.Method, path)
		}
		switch path {
		case "/healthz":
			if err := pool.Ping(r.Context()); err != nil {
				http.Error(w, "Database unavailable", 503)
				return
			}
			fmt.Fprint(w, "ok")
		case "/metrics":
			w.Header().Set("Content-Type", "text/plain; version=0.0.4")
			fmt.Fprintf(w, "# HELP demo_requests_total HTTP requests served by the sample app.\n# TYPE demo_requests_total counter\ndemo_requests_total %d\n", requests.Load())
		case "/api/messages":
			w.Header().Set("Content-Type", "application/json")
			if r.Method == "POST" {
				var input struct {
					Body string `json:"body"`
				}
				r.Body = http.MaxBytesReader(w, r.Body, 4096)
				if json.NewDecoder(r.Body).Decode(&input) != nil || len(strings.TrimSpace(input.Body)) == 0 || len(input.Body) > 280 {
					http.Error(w, "Enter a message of 1 to 280 characters", 400)
					return
				}
				if _, err := pool.Exec(r.Context(), "INSERT INTO messages(body) VALUES($1)", input.Body); err != nil {
					http.Error(w, "Database write failed", 500)
					return
				}
			} else if r.Method != "GET" {
				w.WriteHeader(405)
				return
			}
			rows, err := pool.Query(r.Context(), "SELECT id,body,created_at FROM messages ORDER BY id DESC LIMIT 50")
			if err != nil {
				http.Error(w, "Database read failed", 500)
				return
			}
			defer rows.Close()
			type Message struct {
				ID      int64     `json:"id"`
				Body    string    `json:"body"`
				Created time.Time `json:"created"`
			}
			messages := []Message{}
			for rows.Next() {
				var m Message
				if err := rows.Scan(&m.ID, &m.Body, &m.Created); err != nil {
					http.Error(w, "Database read failed", 500)
					return
				}
				messages = append(messages, m)
			}
			if rows.Err() != nil {
				http.Error(w, "Database read failed", 500)
				return
			}
			json.NewEncoder(w).Encode(messages)
		default:
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprint(w, page)
		}
	})
	port := os.Getenv("HTTP_PORT")
	if port == "" {
		port = "8080"
	}
	log.Printf("Guestbook ready on :%s; connected to PostgreSQL", port)
	log.Fatal(http.ListenAndServe(":"+port, nil))
}

const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cluster guestbook</title><style>body{font:17px system-ui;background:#edf3fa;color:#16324c;margin:0;padding:8vw}main{max-width:700px;margin:auto}h1{font-size:48px;letter-spacing:-2px}input,button{font:inherit;padding:12px;border:1px solid #b6c8db;border-radius:7px}input{flex:1;min-width:0}button{background:#1760b0;color:white}form{display:flex;gap:8px}article{margin-top:12px;padding:18px;background:white;border-radius:8px}p{line-height:1.6}small{color:#516a82}#error{color:#a22222}</style><main><small>Running inside your browser's Kubernetes cluster</small><h1>Leave a message.</h1><p>This page runs in a real Kubernetes pod. Every message is written to PostgreSQL in another pod. Reload the page to read it again.</p><form><input aria-label="Message" placeholder="Hello from my cluster" maxlength="280" required><button>Post message</button></form><p id="served" role="status"></p><button id="refresh" type="button">Refresh messages</button><p id="error" role="alert"></p><section aria-label="Messages"></section><p><small>The cluster is ephemeral. Resetting it deletes these messages.</small></p></main><script>const form=document.querySelector('form'),input=document.querySelector('input'),list=document.querySelector('section'),error=document.querySelector('#error');async function load(body){error.textContent='';try{const r=await fetch('api/messages',body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({body})}:{});if(!r.ok)throw new Error(await r.text());const data=await r.json();document.querySelector('#served').textContent='Served by '+(r.headers.get('x-browser-node')||'this node')+' · '+(r.headers.get('x-browser-pod')||'guestbook');list.replaceChildren(...data.map(m=>{const el=document.createElement('article');el.textContent=m.body;return el}));input.value=''}catch(e){error.textContent=e.message}}document.querySelector('#refresh').onclick=()=>load();form.onsubmit=async e=>{e.preventDefault();await load(input.value)};load();</script></html>`
