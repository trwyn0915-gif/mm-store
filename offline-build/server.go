package main

import (
	"log"
	"net/http"
	"time"
)

func main() {
	files := http.FileServer(http.Dir("."))
	mux := http.NewServeMux()
	mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		files.ServeHTTP(w, r)
	}))
	server := &http.Server{
		Addr:              "127.0.0.1:8765",
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}
	log.Println("MM WORLD offline server: http://127.0.0.1:8765/")
	log.Fatal(server.ListenAndServe())
}
