// Tailscale внутри приложения: порты 127.0.0.1 телефона ведут на ПК
package ktunnel

import (
	"context"
	"io"
	"net"
	"os"
	"strconv"
	"strings"
	"sync"

	"tailscale.com/net/netmon"
	"tailscale.com/tsnet"
)

var (
	mu     sync.Mutex
	server *tsnet.Server
	status string
	host   string
)

func set(v string) { mu.Lock(); status = v; mu.Unlock() }

// Status: "", "login https://…", "ready" или "error …"
func Status() string { mu.Lock(); defer mu.Unlock(); return status }

func target(port string) string { mu.Lock(); defer mu.Unlock(); return net.JoinHostPort(host, port) }

// строки "имя|номер|mtu|loopback|адрес/маска,…": Android не даёт Go читать сеть самому
func interfaces(text string) []netmon.Interface {
	var out []netmon.Interface
	for _, line := range strings.Split(text, "\n") {
		p := strings.Split(line, "|")
		if len(p) != 5 {
			continue
		}
		index, _ := strconv.Atoi(p[1])
		mtu, _ := strconv.Atoi(p[2])
		flags := net.FlagUp
		if p[3] == "1" {
			flags |= net.FlagLoopback
		} else {
			netmon.UpdateLastKnownDefaultRouteInterface(p[0])
		}
		var addrs []net.Addr
		for _, a := range strings.Split(p[4], ",") {
			if ip, n, err := net.ParseCIDR(a); err == nil {
				addrs = append(addrs, &net.IPNet{IP: ip, Mask: n.Mask})
			}
		}
		out = append(out, netmon.Interface{Interface: &net.Interface{Index: index, MTU: mtu, Name: p[0], Flags: flags}, AltAddrs: addrs})
	}
	return out
}

func Start(dir, network, pc string) {
	mu.Lock()
	host = pc
	// после ошибки сервер закрываем и пробуем заново
	if server != nil && strings.HasPrefix(status, "error") {
		server.Close()
		server, status = nil, ""
	}
	started := server != nil
	mu.Unlock()
	if started {
		return
	}
	os.Setenv("HOME", dir)
	os.Setenv("TS_LOGS_DIR", dir)
	list := interfaces(network)
	netmon.RegisterInterfaceGetter(func() ([]netmon.Interface, error) { return list, nil })
	s := &tsnet.Server{Dir: dir, Hostname: "kohan-phone"}
	s.UserLogf = func(f string, a ...any) {
		for _, a := range a {
			if u, ok := a.(string); ok && strings.HasPrefix(u, "https://") {
				set("login " + u)
			}
		}
	}
	mu.Lock()
	server = s
	mu.Unlock()
	go func() {
		if _, err := s.Up(context.Background()); err != nil {
			set("error " + err.Error())
			return
		}
		for _, port := range []string{"47984", "47989", "48010"} {
			tcp(s, port)
		}
		for _, port := range []string{"47998", "47999", "48000", "48002", "48010"} {
			udp(s, port)
		}
		// камера телефона доступна ПК того же аккаунта
		if ln, err := s.Listen("tcp", ":8777"); err == nil {
			go relay(ln, func() (net.Conn, error) { return net.Dial("tcp", "127.0.0.1:8777") })
		}
		set("ready")
	}()
}

func tcp(s *tsnet.Server, port string) {
	ln, err := net.Listen("tcp", "127.0.0.1:"+port)
	if err != nil {
		return
	}
	go func() {
		for {
			in, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				defer in.Close()
				out, err := s.Dial(context.Background(), "tcp", target(port))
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

func udp(s *tsnet.Server, port string) {
	pc, err := net.ListenPacket("udp", "127.0.0.1:"+port)
	if err != nil {
		return
	}
	go func() {
		clients := map[string]net.Conn{}
		buf := make([]byte, 65535)
		for {
			n, from, err := pc.ReadFrom(buf)
			if err != nil {
				return
			}
			out := clients[from.String()]
			if out == nil {
				if out, err = s.Dial(context.Background(), "udp", target(port)); err != nil {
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
	}()
}

func relay(ln net.Listener, dial func() (net.Conn, error)) {
	for {
		in, err := ln.Accept()
		if err != nil {
			return
		}
		go func() {
			defer in.Close()
			out, err := dial()
			if err != nil {
				return
			}
			defer out.Close()
			go io.Copy(out, in)
			io.Copy(in, out)
		}()
	}
}
