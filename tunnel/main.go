// Доступ из интернета: Tailscale Funnel -> локальный порт KoHanPlay
package main

import (
	"context"
	"fmt"
	"io"
	"net"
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
	go forward(s)
	go camera(s)
	fmt.Println("READY https://" + s.CertDomains()[0])
	target, _ := url.Parse("http://127.0.0.1:8766")
	fmt.Println("ERROR", http.Serve(ln, httputil.NewSingleHostReverseProxy(target)))
}

// камера телефона из чужой сети: локальный порт ведёт на телефон
func camera(s *tsnet.Server) {
	ln, err := net.Listen("tcp", "127.0.0.1:8778")
	if err != nil {
		return
	}
	for {
		in, err := ln.Accept()
		if err != nil {
			return
		}
		go func() {
			defer in.Close()
			out, err := s.Dial(context.Background(), "tcp", "kohan-phone:8777")
			if err != nil {
				return
			}
			defer out.Close()
			go io.Copy(out, in)
			io.Copy(in, out)
		}()
	}
}

// трансляция Sunshine для своих устройств из того же аккаунта Tailscale
func forward(s *tsnet.Server) {
	for _, port := range []string{"47984", "47989", "48010"} {
		if ln, err := s.Listen("tcp", ":"+port); err == nil {
			go func() {
				for {
					in, err := ln.Accept()
					if err != nil {
						return
					}
					go func() {
						defer in.Close()
						out, err := net.Dial("tcp", "127.0.0.1:"+port)
						if err != nil {
							return
						}
						defer out.Close()
						go io.Copy(out, in)
						io.Copy(in, out)
					}()
				}
			}()
		}
	}
	ip, _ := s.TailscaleIPs()
	for _, port := range []string{"47998", "47999", "48000", "48002", "48010"} {
		if pc, err := s.ListenPacket("udp", net.JoinHostPort(ip.String(), port)); err == nil {
			go udp(pc, "127.0.0.1:"+port)
		}
	}
}

func udp(pc net.PacketConn, target string) {
	clients := map[string]net.Conn{}
	buf := make([]byte, 65535)
	for {
		n, from, err := pc.ReadFrom(buf)
		if err != nil {
			return
		}
		out := clients[from.String()]
		if out == nil {
			if out, err = net.Dial("udp", target); err != nil {
				continue
			}
			clients[from.String()] = out
			go func(out net.Conn, to net.Addr) {
				reply := make([]byte, 65535)
				for {
					m, err := out.Read(reply)
					if err != nil {
						return
					}
					pc.WriteTo(reply[:m], to)
				}
			}(out, from)
		}
		out.Write(buf[:n])
	}
}
