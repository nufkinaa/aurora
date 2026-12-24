// A stand-in for Caddy on a machine that has Go but no Caddy (GitHub's), for line.js: the parts of
// Go's own library Caddy itself sends with. TLS 1.3 and HTTP/2 (crypto/tls, net/http) and a reverse
// proxy with 32 KB buffers that flushes at once (Caddy's is a copy of this one). No HTTP/3 and none
// of Caddy's own handlers.
package main

import (
	"flag"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"sync"
	"time"
)

type pool struct{ p sync.Pool }

func (b *pool) Get() []byte  { return *(b.p.Get().(*[]byte)) }
func (b *pool) Put(x []byte) { b.p.Put(&x) }

func main() {
	listen := flag.String("listen", "", "")
	to := flag.String("to", "", "")
	cert := flag.String("cert", "", "")
	key := flag.String("key", "", "")
	flag.Parse()
	target, _ := url.Parse("http://" + *to)
	rp := &httputil.ReverseProxy{
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(target)
			r.Out.Host = r.In.Host
			r.SetXForwarded()
		},
		FlushInterval: -1,
		BufferPool:    &pool{sync.Pool{New: func() any { b := make([]byte, 32*1024); return &b }}},
		Transport:     &http.Transport{MaxIdleConnsPerHost: 32, IdleConnTimeout: 60 * time.Second, DisableCompression: true},
	}
	srv := &http.Server{Addr: *listen, Handler: rp, IdleTimeout: 5 * time.Minute, ReadHeaderTimeout: time.Minute}
	log.Fatal(srv.ListenAndServeTLS(*cert, *key))
}
