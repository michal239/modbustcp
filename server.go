package main

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os/exec"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

//go:embed web
var webFS embed.FS

const (
	holdingTimeout = 5 * time.Second
	maxBodyBytes   = 64 << 10
)

type holdingRegisterJSON struct {
	Name        string       `json:"name"`
	Description string       `json:"description"`
	Unit        string       `json:"unit"`
	Type        RegisterType `json:"type"`
	Min         *float64     `json:"min"`
	Max         *float64     `json:"max"`
	Value       *float64     `json:"value"`
}

type holdingResponseJSON struct {
	Device    string                `json:"device"`
	Host      string                `json:"host"`
	Registers []holdingRegisterJSON `json:"registers,omitempty"`
	Error     string                `json:"error,omitempty"`
}

type holdingWriteJSON struct {
	Values map[string]float64 `json:"values"`
}

type registerMetaJSON struct {
	Name        string       `json:"name"`
	Kind        RegisterKind `json:"kind"`
	Type        RegisterType `json:"type"`
	Unit        string       `json:"unit"`
	Description string       `json:"description"`
	Group       string       `json:"group"`
	Label       string       `json:"label"`
	Overview    bool         `json:"overview"`
	Min         *float64     `json:"min"`
	Max         *float64     `json:"max"`
}

type metaJSON struct {
	Title          string             `json:"title"`
	GrafanaURL     string             `json:"grafana_url"`
	GrafanaAllURL  string             `json:"grafana_all_url"`
	TempWarn       float64            `json:"temp_warn"`
	PollIntervalMs int                `json:"poll_interval_ms"`
	Registers      []registerMetaJSON `json:"registers"`
	StatusRegister string             `json:"status_register"`
	States         []StatusState      `json:"states"`
	AlarmRegister  string             `json:"alarm_register"`
	AlarmBits      []AlarmBit         `json:"alarm_bits"`
	Commands       []CommandConfig    `json:"commands"`
}

type deviceStateJSON struct {
	Name        string             `json:"name"`
	Host        string             `json:"host"`
	Description string             `json:"description"`
	Connected   bool               `json:"connected"`
	Since       time.Time          `json:"since"`
	Updated     *time.Time         `json:"updated"`
	Error       string             `json:"error,omitempty"`
	Values      map[string]float64 `json:"values"`
	Alarms      *eventCounts       `json:"alarms"`
}

type stateJSON struct {
	Time    time.Time         `json:"time"`
	DBOK    bool              `json:"db_ok"`
	Devices []deviceStateJSON `json:"devices"`
}

type server struct {
	cfg     *Config
	c       *collector
	devices []*device
	byName  map[string]*device
	regs    []*Register // holding registers
	meta    metaJSON
}

func newServer(cfg *Config, c *collector, devices []*device) *server {
	s := &server{cfg: cfg, c: c, devices: devices, byName: make(map[string]*device)}
	for _, d := range devices {
		s.byName[d.cfg.Name] = d
	}
	h := &cfg.HMI
	s.meta = metaJSON{
		Title:          h.Title,
		GrafanaURL:     h.GrafanaURL,
		GrafanaAllURL:  h.GrafanaAllURL,
		TempWarn:       h.TempWarn,
		PollIntervalMs: cfg.PollingIntervalMs,
		Registers:      []registerMetaJSON{},
		StatusRegister: h.Status.Register,
		States:         h.Status.States,
		AlarmRegister:  h.Alarms.Register,
		AlarmBits:      h.Alarms.Bits,
		Commands:       h.Commands,
	}
	for i := range cfg.Registers {
		r := &cfg.Registers[i]
		if r.Kind == KindHolding {
			s.regs = append(s.regs, r)
		}
		s.meta.Registers = append(s.meta.Registers, registerMetaJSON{
			Name: r.Name, Kind: r.Kind, Type: r.Type, Unit: r.Unit, Description: r.Description,
			Group: r.Group, Label: r.Label, Overview: r.Overview, Min: r.Min, Max: r.Max,
		})
	}
	return s
}

func startServer(cfg *Config, c *collector, devices []*device) (*http.Server, string, error) {
	ln, err := net.Listen("tcp", cfg.HTTPListen)
	if err != nil {
		return nil, "", err
	}
	srv := &http.Server{Handler: newServer(cfg, c, devices).handler()}
	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("http server: %v", err)
		}
	}()
	return srv, localURL(ln.Addr()), nil
}

func localURL(addr net.Addr) string {
	host := "localhost"
	port := ""
	if tcp, ok := addr.(*net.TCPAddr); ok {
		port = strconv.Itoa(tcp.Port)
		if !tcp.IP.IsUnspecified() {
			host = tcp.IP.String()
		}
	}
	return "http://" + net.JoinHostPort(host, port) + "/"
}

func openBrowser(url string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", url)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}

func (s *server) handler() http.Handler {
	static, err := fs.Sub(webFS, "web")
	if err != nil {
		panic(err)
	}
	mux := http.NewServeMux()
	mux.Handle("GET /", http.FileServerFS(static))
	mux.HandleFunc("GET /api/meta", s.getMeta)
	mux.HandleFunc("GET /api/state", s.getState)
	mux.HandleFunc("GET /api/export.csv", s.getExport)
	mux.HandleFunc("GET /api/devices/{device}/holding", s.withDevice(s.getHolding))
	mux.HandleFunc("POST /api/devices/{device}/holding", s.withDevice(s.postHolding))
	mux.HandleFunc("POST /api/devices/{device}/command", s.withDevice(s.postCommand))
	mux.HandleFunc("PUT /api/devices/{device}/description", s.withDevice(s.putDescription))
	mux.HandleFunc("GET /api/devices/{device}/events", s.withDevice(s.getEvents))
	mux.HandleFunc("POST /api/devices/{device}/events/ack", s.withDevice(s.postAck))
	return mux
}

func (s *server) withDevice(h func(http.ResponseWriter, *http.Request, *device)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		d := s.byName[r.PathValue("device")]
		if d == nil {
			writeError(w, http.StatusNotFound, fmt.Sprintf("unknown device %q", r.PathValue("device")))
			return
		}
		h(w, r, d)
	}
}

func (s *server) getMeta(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.meta)
}

func (s *server) getState(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), dbTimeout)
	defer cancel()
	counts, err := s.c.events.counts(ctx)
	if err != nil {
		log.Printf("event counts: %v", err)
	}
	descs, err := s.c.events.descriptions(ctx)
	if err != nil {
		log.Printf("device descriptions: %v", err)
	}

	out := stateJSON{Time: time.Now(), DBOK: s.c.dbOK.Load(), Devices: make([]deviceStateJSON, 0, len(s.devices))}
	for _, d := range s.devices {
		snap := d.snap.Load()
		ds := deviceStateJSON{
			Name:        d.cfg.Name,
			Host:        d.cfg.Address(),
			Description: descs[d.cfg.Name],
			Connected:   snap.Connected,
			Since:       snap.Since,
			Error:       snap.Error,
			Values:      snap.Values,
			Alarms:      counts[d.cfg.Name],
		}
		if !snap.Updated.IsZero() {
			ds.Updated = &snap.Updated
		}
		if ds.Alarms == nil {
			ds.Alarms = &eventCounts{Active: []eventJSON{}}
		}
		out.Devices = append(out.Devices, ds)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) getHolding(w http.ResponseWriter, r *http.Request, d *device) {
	resp, err := s.do(r.Context(), d, nil)
	s.reply(w, d, resp, err)
}

func (s *server) postHolding(w http.ResponseWriter, r *http.Request, d *device) {
	var body holdingWriteJSON
	if !decodeBody(w, r, &body) {
		return
	}
	if len(body.Values) == 0 {
		s.fail(w, d, http.StatusBadRequest, "no values to write")
		return
	}

	known := make(map[string]bool, len(s.regs))
	for _, reg := range s.regs {
		known[reg.Name] = true
	}
	for name := range body.Values {
		if !known[name] {
			s.fail(w, d, http.StatusBadRequest, fmt.Sprintf("unknown holding register %q", name))
			return
		}
	}

	var writes []holdingWrite
	for _, reg := range s.regs {
		v, ok := body.Values[reg.Name]
		if !ok {
			continue
		}
		if err := reg.checkValue(v); err != nil {
			s.fail(w, d, http.StatusBadRequest, fmt.Sprintf("%s: %v", reg.Name, err))
			return
		}
		writes = append(writes, holdingWrite{reg: reg, value: v})
	}

	resp, err := s.do(r.Context(), d, writes)
	if err == nil {
		for _, wr := range writes[:resp.written] {
			s.c.events.add(d.cfg.Name, eventSetting, sourcePanel, fmt.Sprintf("%s: %s → %s",
				wr.reg.Name, formatValue(resp.before[wr.reg.Name], wr.reg.Unit), formatValue(wr.value, wr.reg.Unit)))
		}
	}
	s.reply(w, d, resp, err)
}

type commandJSON struct {
	Command string `json:"command"`
}

func (s *server) postCommand(w http.ResponseWriter, r *http.Request, d *device) {
	var body commandJSON
	if !decodeBody(w, r, &body) {
		return
	}
	var cmd *CommandConfig
	for i := range s.cfg.HMI.Commands {
		if s.cfg.HMI.Commands[i].Key == body.Command {
			cmd = &s.cfg.HMI.Commands[i]
		}
	}
	if cmd == nil {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("unknown command %q", body.Command))
		return
	}
	if len(cmd.From) > 0 {
		key := s.statusKey(d.snap.Load())
		if !slices.Contains(cmd.From, key) {
			writeError(w, http.StatusConflict, fmt.Sprintf("command %s is not allowed in the current state", cmd.Label))
			return
		}
	}

	resp, err := s.do(r.Context(), d, []holdingWrite{{reg: s.cfg.register(cmd.Register), value: cmd.Value}})
	if err == nil && resp.written == 1 {
		s.c.events.add(d.cfg.Name, eventCommand, sourcePanel, cmd.Label)
	}
	s.reply(w, d, resp, err)
}

// statusKey maps the status register value to a configured state key ("" if unknown).
func (s *server) statusKey(snap *snapshot) string {
	st := &s.cfg.HMI.Status
	v, ok := snap.Values[st.Register]
	if !snap.Connected || !ok {
		return ""
	}
	for _, state := range st.States {
		if float64(state.Value) == v {
			return state.Key
		}
	}
	return ""
}

const maxDescription = 80

type descriptionJSON struct {
	Description string `json:"description"`
}

func (s *server) putDescription(w http.ResponseWriter, r *http.Request, d *device) {
	var body descriptionJSON
	if !decodeBody(w, r, &body) {
		return
	}
	desc := strings.TrimSpace(body.Description)
	if utf8.RuneCountInString(desc) > maxDescription {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("description is longer than %d characters", maxDescription))
		return
	}
	if err := s.c.events.setDescription(r.Context(), d.cfg.Name, desc); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, descriptionJSON{Description: desc})
}

const (
	defaultEventLimit = 200
	maxEventLimit     = 1000
)

func (s *server) getEvents(w http.ResponseWriter, r *http.Request, d *device) {
	limit := defaultEventLimit
	if v := r.URL.Query().Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > maxEventLimit {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("limit must be 1..%d", maxEventLimit))
			return
		}
		limit = n
	}
	list, err := s.c.events.list(r.Context(), d.cfg.Name, r.URL.Query().Get("filter"), limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"events": list})
}

type ackJSON struct {
	IDs []int64 `json:"ids"`
}

func (s *server) postAck(w http.ResponseWriter, r *http.Request, d *device) {
	var body ackJSON
	if !decodeBody(w, r, &body) {
		return
	}
	n, err := s.c.events.ack(r.Context(), d.cfg.Name, body.IDs)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"acked": n})
}

func (s *server) do(ctx context.Context, d *device, writes []holdingWrite) (holdingResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, holdingTimeout)
	defer cancel()

	req := holdingRequest{writes: writes, reply: make(chan holdingResponse, 1)}
	select {
	case d.requests <- req:
	case <-ctx.Done():
		return holdingResponse{}, errors.New("collector is busy, request not sent")
	}
	select {
	case resp := <-req.reply:
		return resp, nil
	case <-ctx.Done():
		return holdingResponse{}, errors.New("timeout waiting for the device, result unknown")
	}
}

func (s *server) reply(w http.ResponseWriter, d *device, resp holdingResponse, err error) {
	if err != nil {
		s.fail(w, d, http.StatusGatewayTimeout, err.Error())
		return
	}
	out := holdingResponseJSON{Device: d.cfg.Name, Host: d.cfg.Address(), Registers: make([]holdingRegisterJSON, 0, len(s.regs))}
	for _, reg := range s.regs {
		item := holdingRegisterJSON{
			Name:        reg.Name,
			Description: reg.Description,
			Unit:        reg.Unit,
			Type:        reg.Type,
			Min:         reg.Min,
			Max:         reg.Max,
		}
		if v, ok := resp.values[reg.Name]; ok {
			item.Value = &v
		}
		out.Registers = append(out.Registers, item)
	}
	status := http.StatusOK
	if resp.err != nil {
		out.Error = resp.err.Error()
		status = http.StatusBadGateway
	}
	writeJSON(w, status, out)
}

func (s *server) fail(w http.ResponseWriter, d *device, status int, msg string) {
	writeJSON(w, status, holdingResponseJSON{Device: d.cfg.Name, Host: d.cfg.Address(), Error: msg})
}

func decodeBody(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request: "+err.Error())
		return false
	}
	return true
}

// formatValue formats a register value for the event log (decimal comma, unit).
func formatValue(v float64, unit string) string {
	s := strings.Replace(strconv.FormatFloat(v, 'f', -1, 64), ".", ",", 1)
	if unit != "" {
		s += " " + unit
	}
	return s
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
