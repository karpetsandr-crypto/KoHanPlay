// Доступ из интернета: Tailscale Funnel -> локальный порт KoHanPlay
package main

import (
	"fmt"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"

	"tailscale.com/tsnet"
)

func main() {
	s := &tsnet.Server{Dir: os.Args[1], Hostname: "kohanplay"}
	s.UserLogf = func(f string, a ...any) { fmt.Printf(f+"\n", a...) }
	ln, err := s.ListenFunnel("tcp", ":443")
	if err != nil {
		fmt.Println("ERROR", err)
		os.Exit(1)
	}
	fmt.Println("READY https://" + s.CertDomains()[0])
	target, _ := url.Parse("http://127.0.0.1:8766")
	fmt.Println("ERROR", http.Serve(ln, httputil.NewSingleHostReverseProxy(target)))
}
