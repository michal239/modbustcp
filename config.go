package main

import (
	"errors"
	"fmt"
	"math"
	"net"
	"os"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/simonvetter/modbus"
	"gopkg.in/yaml.v3"
)

const (
	defaultModbusPort = "502"
	defaultDBURL      = "postgres://postgres:postgres@localhost:5432/app?sslmode=disable"
	defaultHTTPListen = ":8080"
	defaultGrafanaURL = "http://localhost:3000"
	defaultUnitID     = 1
)

type Config struct {
	// Single device shorthand: Modbus TCP address ("host" or "host:port", port
	// defaults to 502) and the name stored with every reading. Use either these or Devices.
	Host   string `yaml:"host"`
	Device string `yaml:"device"`
	// Devices polled in parallel, all with the same register map.
	Devices []DeviceConfig `yaml:"devices"`
	// Polling interval in milliseconds.
	PollingIntervalMs int `yaml:"polling_interval_ms"`
	// TimescaleDB connection string (optional).
	DBURL string `yaml:"db_url"`
	// Registers to poll.
	Registers []Register `yaml:"registers"`

	HTTPListen string `yaml:"http_listen"`

	HMI HMIConfig `yaml:"hmi"`
}

type DeviceConfig struct {
	// Name stored with every reading.
	Name string `yaml:"name"`
	// Modbus TCP address, "host" or "host:port" (port defaults to 502).
	Host string `yaml:"host"`
	// Modbus unit id (default 1).
	UnitID uint8 `yaml:"unit_id"`
}

// HMIConfig describes how the panel interprets the device's status, alarm and
// command registers. Everything is optional: without it the panel shows raw values.
type HMIConfig struct {
	// Subtitle in the panel header, e.g. "Stanowisko laboratoryjne".
	Title string `yaml:"title"`
	// Grafana link for one device; {device} is replaced with the device name.
	GrafanaURL string `yaml:"grafana_url"`
	// Grafana link for all devices (optional, defaults to GrafanaURL).
	GrafanaAllURL string `yaml:"grafana_all_url"`
	// Temperatures at or above this value are highlighted (°C, 0 = off).
	TempWarn float64 `yaml:"temp_warn"`

	Status   StatusConfig    `yaml:"status"`
	Alarms   AlarmsConfig    `yaml:"alarms"`
	Commands []CommandConfig `yaml:"commands"`
}

type StatusConfig struct {
	// Register holding the operating state.
	Register string `yaml:"register"`
	// Known values of the register.
	States []StatusState `yaml:"states"`
}

type StatusState struct {
	Value uint32 `yaml:"value" json:"value"`
	// Identifier used by commands' from.
	Key   string `yaml:"key" json:"key"`
	Label string `yaml:"label" json:"label"`
	// Badge colour, #RRGGBB (optional, grey by default).
	Color string `yaml:"color" json:"color,omitempty"`
	// run: the converter transfers power (flow animation, "W pracy");
	// fault: shows the alarm bar (optional).
	Role string `yaml:"role" json:"role,omitempty"`
}

type AlarmsConfig struct {
	// Register with alarm bits.
	Register string `yaml:"register"`
	// Named bits; each one raises and clears an alarm event. Other bits are ignored.
	Bits []AlarmBit `yaml:"bits"`
}

type AlarmBit struct {
	Bit  uint   `yaml:"bit" json:"bit"`
	Name string `yaml:"name" json:"name"`
	// Longer text shown on hover in the panel (optional).
	Description string `yaml:"description" json:"description,omitempty"`
}

// CommandConfig is a button that writes Value to a holding register.
type CommandConfig struct {
	Key   string `yaml:"key" json:"key"`
	Label string `yaml:"label" json:"label"`
	// Short description under the label.
	Sub string `yaml:"sub" json:"sub"`
	// Status state keys in which the command is allowed (empty = always).
	From     []string `yaml:"from" json:"from"`
	Register string   `yaml:"register" json:"register"`
	Value    float64  `yaml:"value" json:"value"`
}

type RegisterType string

const (
	TypeFloat32 RegisterType = "float32"
	TypeUint32  RegisterType = "uint32"
)

// RegisterKind is the Modbus register table.
type RegisterKind string

const (
	KindInput   RegisterKind = "input"   // 3xxxx, function 0x04
	KindHolding RegisterKind = "holding" // 4xxxx, function 0x03
)

func (k RegisterKind) modbusType() modbus.RegType {
	if k == KindHolding {
		return modbus.HOLDING_REGISTER
	}
	return modbus.INPUT_REGISTER
}

type Register struct {
	Name string `yaml:"name"`
	// Register table (default input).
	Kind RegisterKind `yaml:"kind"`
	// Offset within the table (30000/40000 + Address in device docs).
	Address uint16       `yaml:"address"`
	Type    RegisterType `yaml:"type"`
	// Store every Nth poll (default 1).
	Every int `yaml:"every"`
	// Optional, informational.
	Unit        string `yaml:"unit"`
	Description string `yaml:"description"`
	// Optional, for the panel: section heading, short label, shown on the overview.
	Group    string `yaml:"group"`
	Label    string `yaml:"label"`
	Overview bool   `yaml:"overview"`

	Min *float64 `yaml:"min"`
	Max *float64 `yaml:"max"`
}

// Size returns the number of 16-bit registers the value occupies.
func (r *Register) Size() int {
	return 2 // float32 and uint32 both span two registers
}

func (r *Register) validateRange() error {
	if r.Min == nil && r.Max == nil {
		return nil
	}
	if r.Kind != KindHolding {
		return errors.New("min/max are allowed only for holding registers")
	}
	for _, b := range []*float64{r.Min, r.Max} {
		if b != nil {
			if err := r.checkType(*b); err != nil {
				return fmt.Errorf("min/max: %w", err)
			}
		}
	}
	if r.Min != nil && r.Max != nil && *r.Min > *r.Max {
		return fmt.Errorf("min %g is greater than max %g", *r.Min, *r.Max)
	}
	return nil
}

func (r *Register) checkType(v float64) error {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return errors.New("value must be a finite number")
	}
	if r.Type == TypeUint32 {
		if v != math.Trunc(v) || v < 0 || v > math.MaxUint32 {
			return fmt.Errorf("%g is not a valid uint32", v)
		}
		return nil
	}
	if math.Abs(v) > math.MaxFloat32 {
		return fmt.Errorf("%g is out of float32 range", v)
	}
	return nil
}

func (r *Register) checkValue(v float64) error {
	if err := r.checkType(v); err != nil {
		return err
	}
	if r.Min != nil && v < *r.Min {
		return fmt.Errorf("%g is below min %g", v, *r.Min)
	}
	if r.Max != nil && v > *r.Max {
		return fmt.Errorf("%g is above max %g", v, *r.Max)
	}
	return nil
}

// compareRegisters orders registers by kind, then address.
func compareRegisters(a, b Register) int {
	if c := strings.Compare(string(a.Kind), string(b.Kind)); c != 0 {
		return c
	}
	return int(a.Address) - int(b.Address)
}

func validateRegisters(regs []Register) error {
	if len(regs) == 0 {
		return errors.New("at least one register is required")
	}

	names := make(map[string]bool, len(regs))
	for i := range regs {
		r := &regs[i]
		if r.Name == "" {
			return fmt.Errorf("register #%d: name is required", i+1)
		}
		if names[r.Name] {
			return fmt.Errorf("register %q: duplicate name", r.Name)
		}
		names[r.Name] = true

		if r.Kind == "" {
			r.Kind = KindInput
		}
		if r.Kind != KindInput && r.Kind != KindHolding {
			return fmt.Errorf("register %q: kind must be %s or %s", r.Name, KindInput, KindHolding)
		}
		if r.Type != TypeFloat32 && r.Type != TypeUint32 {
			return fmt.Errorf("register %q: type must be %s or %s", r.Name, TypeFloat32, TypeUint32)
		}
		if int(r.Address)+r.Size() > 1<<16 {
			return fmt.Errorf("register %q: address %d out of range", r.Name, r.Address)
		}
		if r.Every == 0 {
			r.Every = 1
		}
		if r.Every < 0 {
			return fmt.Errorf("register %q: every must be >= 1", r.Name)
		}
		if err := r.validateRange(); err != nil {
			return fmt.Errorf("register %q: %w", r.Name, err)
		}
	}

	sorted := slices.Clone(regs)
	slices.SortFunc(sorted, compareRegisters)
	for i := 1; i < len(sorted); i++ {
		prev, cur := sorted[i-1], sorted[i]
		if prev.Kind == cur.Kind && int(prev.Address)+prev.Size() > int(cur.Address) {
			return fmt.Errorf("registers %q and %q overlap", prev.Name, cur.Name)
		}
	}
	return nil
}

// loadConfig reads the YAML config from the path given in the CONFIG env variable.
func loadConfig() (*Config, error) {
	path := os.Getenv("CONFIG")
	if path == "" {
		return nil, errors.New("CONFIG env variable is not set")
	}

	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read %s: %w", path, err)
	}

	var cfg Config
	if err := yaml.Unmarshal(data, &cfg); err != nil {
		return nil, fmt.Errorf("parse %s: %w", path, err)
	}

	if err := cfg.validateDevices(); err != nil {
		return nil, err
	}
	if cfg.PollingIntervalMs <= 0 {
		return nil, errors.New("polling_interval_ms must be > 0")
	}
	if cfg.DBURL == "" {
		cfg.DBURL = defaultDBURL
	}
	if cfg.HTTPListen == "" {
		cfg.HTTPListen = defaultHTTPListen
	}
	if err := validateRegisters(cfg.Registers); err != nil {
		return nil, err
	}
	if err := cfg.validateHMI(); err != nil {
		return nil, fmt.Errorf("hmi: %w", err)
	}
	return &cfg, nil
}

// validateDevices turns the host/device shorthand into Devices and checks the list.
func (c *Config) validateDevices() error {
	if len(c.Devices) == 0 {
		if c.Host == "" {
			return errors.New("host (or devices) is required")
		}
		if c.Device == "" {
			return errors.New("device is required")
		}
		c.Devices = []DeviceConfig{{Name: c.Device, Host: c.Host}}
	} else if c.Host != "" || c.Device != "" {
		return errors.New("use either host/device or devices, not both")
	}

	names := make(map[string]bool, len(c.Devices))
	for i := range c.Devices {
		d := &c.Devices[i]
		if d.Name == "" {
			return fmt.Errorf("device #%d: name is required", i+1)
		}
		if names[d.Name] {
			return fmt.Errorf("device %q: duplicate name", d.Name)
		}
		names[d.Name] = true
		if d.Host == "" {
			return fmt.Errorf("device %q: host is required", d.Name)
		}
		if d.UnitID == 0 {
			d.UnitID = defaultUnitID
		}
	}
	return nil
}

var colorRE = regexp.MustCompile(`^#[0-9A-Fa-f]{6}$`)

func (c *Config) validateHMI() error {
	h := &c.HMI
	if h.GrafanaURL == "" {
		h.GrafanaURL = defaultGrafanaURL
	}
	if h.GrafanaAllURL == "" {
		h.GrafanaAllURL = h.GrafanaURL
	}

	if h.Status.Register != "" {
		if c.register(h.Status.Register) == nil {
			return fmt.Errorf("status: unknown register %q", h.Status.Register)
		}
	}
	stateKeys := make(map[string]bool)
	values := make(map[uint32]bool)
	for _, st := range h.Status.States {
		if st.Key == "" || stateKeys[st.Key] || values[st.Value] {
			return fmt.Errorf("status %d: key is empty or key/value duplicated", st.Value)
		}
		stateKeys[st.Key], values[st.Value] = true, true
		if st.Color != "" && !colorRE.MatchString(st.Color) {
			return fmt.Errorf("status %q: color must be #RRGGBB", st.Key)
		}
		if st.Role != "" && st.Role != "run" && st.Role != "fault" {
			return fmt.Errorf("status %q: role must be run or fault", st.Key)
		}
	}

	if h.Alarms.Register != "" && c.register(h.Alarms.Register) == nil {
		return fmt.Errorf("alarms: unknown register %q", h.Alarms.Register)
	}
	bits := make(map[uint]bool)
	for _, b := range h.Alarms.Bits {
		if b.Bit > 31 || bits[b.Bit] {
			return fmt.Errorf("alarms: bit %d is out of range or duplicated", b.Bit)
		}
		bits[b.Bit] = true
	}

	keys := make(map[string]bool)
	for _, cmd := range h.Commands {
		if cmd.Key == "" || keys[cmd.Key] {
			return fmt.Errorf("command %q: key is empty or duplicated", cmd.Key)
		}
		keys[cmd.Key] = true
		r := c.register(cmd.Register)
		if r == nil || r.Kind != KindHolding {
			return fmt.Errorf("command %q: %q is not a holding register", cmd.Key, cmd.Register)
		}
		if err := r.checkValue(cmd.Value); err != nil {
			return fmt.Errorf("command %q: %w", cmd.Key, err)
		}
		for _, k := range cmd.From {
			if !stateKeys[k] {
				return fmt.Errorf("command %q: from: unknown status key %q", cmd.Key, k)
			}
		}
	}
	return nil
}

func (c *Config) register(name string) *Register {
	for i := range c.Registers {
		if c.Registers[i].Name == name {
			return &c.Registers[i]
		}
	}
	return nil
}

func (c *Config) PollInterval() time.Duration {
	return time.Duration(c.PollingIntervalMs) * time.Millisecond
}

// Address returns host:port, adding the default Modbus port when missing.
func (d *DeviceConfig) Address() string {
	if _, _, err := net.SplitHostPort(d.Host); err == nil {
		return d.Host
	}
	return net.JoinHostPort(d.Host, defaultModbusPort)
}

func (d *DeviceConfig) ModbusURL() string {
	return "tcp://" + d.Address()
}
