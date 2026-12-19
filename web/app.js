'use strict';

// ---------------------------------------------------------------------------
// Helpers

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (typeof v === 'boolean') el[k] = v;
    else el.setAttribute(k, v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

// Static, trusted markup only.
function svg(markup, size = 20, attrs = {}) {
  const el = document.createElementNS(SVG_NS, 'svg');
  el.setAttribute('width', size);
  el.setAttribute('height', size);
  el.setAttribute('viewBox', '0 0 24 24');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('fill', 'none');
  el.setAttribute('stroke', 'currentColor');
  el.setAttribute('stroke-width', '2');
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.innerHTML = markup;
  return el;
}

const ICON = {
  home: '<rect x="3" y="4" width="18" height="6" rx="1"/><rect x="3" y="14" width="18" height="6" rx="1"/><path d="M7 7h.01M7 17h.01" stroke-linecap="round"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
  chart: '<path d="M3 20h18"/><path d="M5 16l4-5 4 3 6-8"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M4 20h16"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L4 17v3h3l5.3-5.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z" stroke-linejoin="round"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5" stroke-linecap="round"/>',
};

const BADGE = {
  alarm: '<rect x="3" y="3" width="18" height="18" rx="2" fill="#B3261E" stroke="none"/><path d="M12 7v6M12 16.5v.5" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round"/>',
  off: '<rect x="4" y="4" width="16" height="16" rx="2" fill="#FFFFFF" stroke="#B3261E"/><path d="M8.5 12l2.5 2.5 4.5-5" stroke="#B3261E" stroke-linecap="round" stroke-linejoin="round"/>',
  command: '<circle cx="12" cy="12" r="9" fill="#0B5CAD" stroke="none"/><path d="M9 8l6 4-6 4z" fill="#FFFFFF" stroke="none"/>',
  setting: '<circle cx="12" cy="12" r="9" fill="#6B737C" stroke="none"/><path d="M8 9h8M8 15h8" stroke="#FFFFFF" stroke-linecap="round"/><circle cx="14" cy="9" r="1.8" fill="#FFFFFF" stroke="none"/><circle cx="10" cy="15" r="1.8" fill="#FFFFFF" stroke="none"/>',
  info: '<circle cx="12" cy="12" r="9" fill="#0B5CAD" stroke="none"/><path d="M12 11v6M12 7.5v.5" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round"/>',
  event: '<circle cx="12" cy="12" r="9" fill="#6B737C" stroke="none"/><path d="M12 11v6M12 7.5v.5" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round"/>',
};

const UINT32_MAX = 4294967295;
const FLOAT32_MAX = 3.4028234663852886e38;
const NUMBER_RE = /^[+-]?(\d+[.,]?\d*|[.,]\d+)([eE][+-]?\d+)?$/;
const FLOW_MIN_W = 5; // below this |P| the converter is shown as idle
const DIGITS = { W: 0, V: 1, A: 2, '°C': 1, '°': 1 };

function pad(n) {
  return String(n).padStart(2, '0');
}

function fmtNum(v, digits) {
  if (Number(v.toFixed(digits)) === 0) v = 0; // no "-0"
  return v.toLocaleString('pl-PL', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });
}

function withUnit(s, unit) {
  return unit ? `${s} ${unit}` : s;
}

// Raw value as stored on the device (setpoints), decimal comma.
function fmtRaw(v, unit) {
  if (v == null) return '—';
  return withUnit(String(v).replace('.', ','), unit);
}

function fmtTime(d) {
  return d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function fmtDateTime(d) {
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${fmtTime(d)}`;
}

// Time of day, with the date when not today.
function fmtWhen(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return fmtTime(d);
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${fmtTime(d)}`;
}

function fmtLocalInput(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function hex(v) {
  const n = v >>> 0;
  return '0x' + n.toString(16).toUpperCase().padStart(n > 0xffff ? 8 : 4, '0');
}

function plural(n, one, few, many) {
  if (n === 1) return one;
  const d = n % 10, dd = n % 100;
  return d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? few : many;
}

const ERRORS = {
  'not connected to the Modbus device': 'brak połączenia z urządzeniem',
  'collector is busy, request not sent': 'collector jest zajęty, żądanie nie zostało wysłane',
  'timeout waiting for the device, result unknown': 'przekroczono czas oczekiwania na urządzenie, wynik nieznany',
};

function errText(msg) {
  return ERRORS[msg] || msg;
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch('api/' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const e = new Error(errText(data.error || `HTTP ${res.status}`));
    e.data = data;
    throw e;
  }
  return data;
}

function devPath(name, page) {
  return `#/d/${encodeURIComponent(name)}${page ? '/' + page : ''}`;
}

// ---------------------------------------------------------------------------
// App state

const app = {
  meta: null,
  state: null,
  route: null,
  view: null,
  reg: new Map(), // register meta by name
  navKey: '',
  faultKey: '',
};

function device(name) {
  return app.state?.devices.find(d => d.name === name);
}

function fmtReg(name, v) {
  const r = app.reg.get(name);
  if (v == null || !r) return '—';
  if (r.type === 'uint32') return withUnit(String(v), r.unit);
  let digits = r.unit in DIGITS ? DIGITS[r.unit] : 2;
  if (r.unit === 'A' && Math.abs(v) >= 10) digits = 1;
  return withUnit(fmtNum(v, digits), r.unit);
}

function value(d, name) {
  return d && d.connected ? d.values[name] : undefined;
}

const NEUTRAL = '#5B626B';
const NO_LINK = '#8C1D17';

// Operating state from the status register: { key, label, color, role } as in hmi.status.states.
function statusOf(d) {
  if (!d || !d.connected) return { key: '', label: 'Brak połączenia', color: NO_LINK };
  const v = d.values[app.meta.status_register];
  if (v == null) return { key: '', label: 'Brak danych' };
  const st = app.meta.states.find(s => s.value === v);
  if (st) return st;
  return { key: '', label: app.meta.states.length ? `Nieznany (${hex(v)})` : hex(v) };
}

function isLight(color) {
  const n = parseInt(color.slice(1), 16);
  return 0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255) > 160;
}

// Solid badge (big) and tinted tag colours for a state.
function stateStyle(st) {
  const c = st.color || NEUTRAL;
  return {
    big: c,
    bigFg: isLight(c) ? '#1F2328' : '#FFFFFF',
    bg: `color-mix(in srgb, ${c} 18%, white)`,
    fg: `color-mix(in srgb, ${c} 60%, black)`,
  };
}

// fwd (HV → LV), rev, idle or none (no data).
function flowOf(d) {
  if (!d || !d.connected) return 'none';
  const p = d.values.rPHV;
  if (p == null) return 'none';
  if (app.meta.states.length && statusOf(d).role !== 'run') return 'idle';
  if (Math.abs(p) < FLOW_MIN_W) return 'idle';
  return p > 0 ? 'fwd' : 'rev';
}

function efficiency(d, flow) {
  if (flow !== 'fwd' && flow !== 'rev') return '—';
  const phv = d.values.rPHV, plv = d.values.rPLV;
  if (phv == null || plv == null) return '—';
  const eta = flow === 'fwd' ? plv / phv : phv / plv;
  if (!(eta > 0 && eta <= 1.1)) return '—';
  return fmtNum(eta * 100, 1) + ' %';
}

// Only the bits defined in hmi.alarms.bits count; all other bits of the register are ignored.
function alarmInfo(d) {
  const raw = value(d, app.meta.alarm_register);
  if (raw == null) return { code: '—', text: d && d.connected ? 'Brak danych' : 'Brak połączenia', on: false, bits: [] };
  const bits = (app.meta.alarm_bits || []).filter(b => (raw >>> b.bit) & 1);
  const v = bits.reduce((m, b) => (m | (1 << b.bit)) >>> 0, 0);
  if (!bits.length) return { code: hex(v), text: 'Brak aktywnych błędów', on: false, bits };
  return { code: hex(v), text: bits.map(b => b.name).join(', '), on: true, bits };
}

// Hover text for the alarm status: one line per active error, with its description.
function alarmTitle(al) {
  if (!al.bits.length) return al.text;
  return al.bits.map(b => `bit ${b.bit} · ${b.name}${b.description ? ' — ' + b.description : ''}`).join('\n');
}

function isHot(v) {
  return v != null && app.meta.temp_warn > 0 && v >= app.meta.temp_warn;
}

function grafanaURL(name) {
  if (!name) return app.meta.grafana_all_url.replace('{device}', '');
  return app.meta.grafana_url.replace('{device}', encodeURIComponent(name));
}

// Panel groups of registers in config order.
function groups(regs, groupOf) {
  const out = new Map();
  for (const r of regs) {
    const g = groupOf(r);
    if (!out.has(g)) out.set(g, []);
    out.get(g).push(r);
  }
  return [...out].map(([name, list]) => ({ name, regs: list }));
}

// ---------------------------------------------------------------------------
// Chrome: header chip, navigation, fault bar

function renderChip() {
  const chip = document.getElementById('chip');
  const route = app.route;
  if (!route.dev) {
    const n = app.state ? app.state.devices.length : 0;
    const c = app.state ? app.state.devices.filter(d => d.connected).length : 0;
    chip.removeAttribute('title');
    chip.replaceChildren(
      h('span', { style: 'font-weight: 600' }, 'Widok główny'),
      h('span', { class: 'note' }, `${n} ${plural(n, 'urządzenie', 'urządzenia', 'urządzeń')} · ${c} ${plural(c, 'połączone', 'połączone', 'połączonych')}`),
    );
    return;
  }
  const d = device(route.dev);
  chip.title = 'Zmień urządzenie';
  chip.replaceChildren(
    h('span', { class: 'dot' + (d && d.connected ? '' : ' off') }),
    h('span', { style: 'font-weight: 600' }, route.dev),
    h('span', { class: 'host' }, d ? d.host : ''),
    h('span', { class: 'note' }, d && d.connected ? 'Połączono' : 'Brak połączenia'),
    svg(ICON.chevron, 16),
  );
}

function navItem(href, icon, label, current, extra) {
  return h('a', { class: 'nav-item', href, 'aria-current': current ? 'page' : null }, svg(icon), label, extra);
}

function renderNav() {
  const route = app.route;
  const s = app.state;
  const devs = s ? s.devices : [];
  const d = route.dev ? device(route.dev) : null;
  const key = JSON.stringify([
    route,
    devs.map(x => [x.name, x.connected, statusOf(x).label]),
    d ? d.alarms.unacked : 0,
    s ? s.db_ok : null,
  ]);
  if (key === app.navKey) return;
  app.navKey = key;

  const items = [navItem('#/', ICON.home, 'Widok główny', !route.dev)];
  if (route.dev) {
    const unacked = d ? d.alarms.unacked : 0;
    items.push(
      h('div', { class: 'caps nav-head' }, route.dev),
      navItem(devPath(route.dev), ICON.grid, 'Przegląd', route.page === 'przeglad'),
      navItem(devPath(route.dev, 'serwis'), ICON.sliders, 'Panel serwisowy', route.page === 'serwis'),
      navItem(devPath(route.dev, 'zdarzenia'), ICON.bell, 'Log zdarzeń', route.page === 'zdarzenia',
        unacked ? h('span', { class: 'badge', title: 'Niepotwierdzone alarmy' }, unacked) : null),
    );
  } else {
    items.push(h('div', { class: 'caps nav-head' }, 'Przekształtniki'));
    for (const x of devs) {
      items.push(h('a', { class: 'nav-item nav-dev', href: devPath(x.name) },
        h('span', { class: 'dot small' + (x.connected ? '' : ' off') }),
        x.name,
        h('span', { class: 'state' }, statusOf(x).label)));
    }
    items.push(h('div', { style: 'height: 8px' }));
  }
  items.push(
    h('a', { class: 'nav-item', href: grafanaURL(route.dev), target: '_blank', rel: 'noopener' },
      svg(ICON.chart), 'Trendy (Grafana)', svg(ICON.external, 14, { class: 'end' })),
    h('button', { type: 'button', class: 'nav-item', onclick: () => openExport() }, svg(ICON.download), 'Eksport CSV'),
    h('div', { class: 'grow' }),
    h('div', { class: 'side-info' },
      h('div', { class: 'title' }, 'Collector'),
      h('div', {}, `Cykl odczytu: ${app.meta.poll_interval_ms} ms`),
      s && !s.db_ok
        ? h('div', { class: 'bad' }, 'Baza danych: błąd zapisu')
        : h('div', {}, 'Baza danych: połączona')),
  );
  document.getElementById('nav').replaceChildren(...items);
}

function renderFault() {
  const box = document.getElementById('fault');
  const route = app.route;
  const d = route.dev ? device(route.dev) : null;
  const active = d ? d.alarms.active : [];
  const fault = d && statusOf(d).role === 'fault';
  const reset = app.meta.commands.find(c => c.key === 'reset');
  const ev = active[0];
  const key = JSON.stringify([route.dev, fault, ev && ev.id, active.length, reset && commandAllowed(d, reset)]);
  if (key === app.faultKey) return;
  app.faultKey = key;
  if (!d || (!fault && !ev)) {
    box.replaceChildren();
    return;
  }
  box.replaceChildren(h('footer', { class: 'fault-bar', role: 'alert' },
    svg(BADGE.alarm, 22),
    h('span', { class: 'label' }, 'ALARM'),
    ev ? h('span', { class: 'mono', style: 'font-size: 13px' }, fmtWhen(ev.raised_at)) : null,
    ev ? h('span', { class: 'mono', style: 'font-weight: 600' }, ev.message) : null,
    active.length > 1 ? h('span', {}, `+ ${active.length - 1} ${plural(active.length - 1, 'inny', 'inne', 'innych')}`) : null,
    fault ? h('span', {}, '· przekształtnik w stanie błędu') : null,
    h('div', { class: 'spacer' }),
    h('a', { href: devPath(d.name, 'zdarzenia'), style: 'font-weight: 600' }, 'Wszystkie alarmy'),
    reset ? h('button', {
      type: 'button',
      class: 'btn reset',
      disabled: !commandAllowed(d, reset),
      onclick: () => sendCommand(d.name, reset),
    }, `${reset.label.toUpperCase()} · ${reset.sub || 'kasuj błędy'}`) : null,
  ));
}

function commandAllowed(d, cmd) {
  if (!d || !d.connected) return false;
  return !cmd.from || cmd.from.length === 0 || cmd.from.includes(statusOf(d).key);
}

async function sendCommand(name, cmd) {
  try {
    await api(`devices/${encodeURIComponent(name)}/command`, { method: 'POST', body: { command: cmd.key } });
    toast(`Wysłano rozkaz ${cmd.label.toUpperCase()} o ${fmtTime(new Date())}.`, 'ok');
  } catch (e) {
    toast(`Rozkaz ${cmd.label.toUpperCase()} nie został wykonany: ${e.message}`, 'error');
  }
  refreshState();
}

// Short message at the top of the current view.
function toast(text, kind) {
  if (app.view && app.view.toast) app.view.toast(text, kind);
}

// ---------------------------------------------------------------------------
// View: main (all devices)

function mainView() {
  const kpi = {};
  const kpiBox = (id, label) => {
    const v = h('div', { class: 'value' }, '—');
    const box = h('div', { class: 'kpi' }, h('div', { class: 'caps' }, label), v);
    kpi[id] = { box, v };
    return box;
  };
  const cards = new Map();
  const grid = h('div', { class: 'devices' });
  const el = h('div', { style: 'display: contents' },
    h('div', { class: 'page-head' },
      h('h1', {}, 'Widok główny'),
      h('span', { class: 'muted' }, 'Przekształtniki DAB · wspólna mapa rejestrów · moc dodatnia: HV → LV')),
    h('div', { class: 'kpis' },
      kpiBox('conn', 'Połączone'),
      kpiBox('run', 'W pracy'),
      kpiBox('plv', 'Bilans mocy LV'),
      kpiBox('al', 'Niepotwierdzone alarmy')),
    grid);

  function card(name) {
    const r = {};
    r.tag = h('span', { class: 'state-tag' });
    r.p = h('span', { class: 'p' });
    r.dir = h('span', { class: 'dir' });
    r.flow = h('div', { class: 'flowbar', 'aria-hidden': 'true' },
      'HV',
      svg('<path d="M12 0L0 8l12 8z"/>', 10, { viewBox: '0 0 12 16', fill: 'currentColor', stroke: 'none', class: 'arr-rev', style: 'color: var(--accent)' }),
      h('div', { class: 'flow' }),
      svg('<path d="M0 0l12 8-12 8z"/>', 10, { viewBox: '0 0 12 16', fill: 'currentColor', stroke: 'none', class: 'arr-fwd', style: 'color: var(--accent)' }),
      'LV');
    r.vals = {};
    const dv = (id, label) => {
      r.vals[id] = h('span');
      return h('div', {}, h('dt', {}, label), h('dd', {}, r.vals[id]));
    };
    r.host = h('div', { class: 'host' });
    r.desc = h('div', { class: 'desc' });
    r.al = h('span', { class: 'al-tag' });
    r.editing = false;
    r.el = h('article', { class: 'dev-card', 'aria-label': name },
      h('div', { class: 'head' }, h('div', {}, h('h2', {}, name), r.host), r.tag),
      h('div', { style: 'display: flex; flex-direction: column; gap: 8px' },
        h('div', { class: 'power' }, r.p, r.dir), r.flow),
      h('dl', { class: 'dev-vals' }, dv('uhv', 'U HV'), dv('ulv', 'U LV'), dv('eta', 'Sprawność'), dv('t', 'T maks.')),
      r.desc,
      h('div', { class: 'foot' }, r.al, h('span', { style: 'flex: 1 1 auto' }),
        h('a', { class: 'btn outline', href: devPath(name) }, 'Otwórz', svg(ICON.arrow, 16))));
    cards.set(name, r);
    grid.append(r.el);
    return r;
  }

  function renderDesc(r, d) {
    if (r.editing) return;
    const desc = d.description;
    r.descShown = desc;
    r.desc.replaceChildren(
      h('span', { class: 'caps' }, 'Opis'),
      h('div', { class: 'row' },
        h('span', { class: 'text' + (desc ? '' : ' empty') }, desc || 'Brak opisu'),
        h('button', { type: 'button', class: 'btn icon', 'aria-label': `Edytuj opis ${d.name}`, onclick: () => editDesc(r, d) }, svg(ICON.pencil, 18))));
  }

  function editDesc(r, d) {
    r.editing = true;
    const input = h('input', { id: `desc-${d.name}`, maxlength: '80', placeholder: 'np. Stanowisko C · test baterii', value: d.description });
    const err = h('div', { class: 'field-error', hidden: true });
    const done = () => { r.editing = false; renderDesc(r, device(d.name) || d); };
    const save = async () => {
      try {
        await api(`devices/${encodeURIComponent(d.name)}/description`, { method: 'PUT', body: { description: input.value } });
        d.description = input.value.trim();
        done();
        refreshState();
      } catch (e) {
        err.textContent = `Nie zapisano: ${e.message}`;
        err.hidden = false;
      }
    };
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') save();
      if (e.key === 'Escape') done();
    });
    r.desc.replaceChildren(
      h('span', { class: 'caps' }, 'Opis'),
      h('label', { for: input.id, class: 'sr-only' }, `Opis urządzenia ${d.name}`),
      input,
      err,
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: save }, 'Zapisz opis'),
        h('button', { type: 'button', class: 'btn', onclick: done }, 'Anuluj')));
    input.focus();
  }

  function update(s) {
    let conn = 0, run = 0, plv = 0, unacked = 0;
    for (const d of s.devices) {
      const r = cards.get(d.name) || card(d.name);
      const st = statusOf(d);
      const flow = flowOf(d);
      const style = stateStyle(st);
      if (d.connected) {
        conn++;
        plv += d.values.rPLV || 0;
      }
      if (app.meta.states.length ? st.role === 'run' : flow === 'fwd' || flow === 'rev') run++;
      unacked += d.alarms.unacked;

      r.el.classList.toggle('off', !d.connected);
      r.host.textContent = d.host;
      r.tag.textContent = st.label;
      r.tag.style.background = style.bg;
      r.tag.style.color = style.fg;
      const p = value(d, 'rPLV');
      r.p.textContent = p == null ? '—' : (p >= 0.5 ? '+' : '') + fmtReg('rPLV', p);
      r.dir.className = 'dir' + (flow === 'none' ? ' none' : flow === 'idle' ? '' : ' active');
      r.dir.textContent = {
        fwd: 'HV → LV · ładowanie',
        rev: 'LV → HV · oddawanie',
        idle: 'Brak przepływu',
        none: d.connected ? 'Brak danych' : `Brak danych od ${fmtWhen(d.since)}`,
      }[flow];
      r.flow.className = 'flowbar ' + flow;
      r.vals.uhv.textContent = fmtReg('rUHV', value(d, 'rUHV'));
      r.vals.ulv.textContent = fmtReg('rULV', value(d, 'rULV'));
      r.vals.eta.textContent = efficiency(d, flow);
      const t = value(d, 'rTempMax');
      r.vals.t.textContent = fmtReg('rTempMax', t);
      r.vals.t.className = isHot(t) ? 'hot' : '';
      if (r.descShown !== d.description) renderDesc(r, d);

      const n = d.alarms.unacked, a = d.alarms.active.length;
      r.al.textContent = n ? `${n} ${plural(n, 'alarm', 'alarmy', 'alarmów')}`
        : a ? `${a} ${plural(a, 'aktywny alarm', 'aktywne alarmy', 'aktywnych alarmów')}` : 'Brak alarmów';
      r.al.className = 'al-tag' + (d.alarms.active.length ? ' alarm' : n ? ' warn' : '');
    }
    kpi.conn.v.textContent = `${conn} / ${s.devices.length}`;
    kpi.run.v.textContent = run;
    kpi.plv.v.textContent = (plv >= 0.5 ? '+' : '') + fmtReg('rPLV', plv);
    kpi.al.v.textContent = unacked;
    kpi.al.box.classList.toggle('warn', unacked > 0);
  }

  return { el, update, title: 'Widok główny' };
}

// ---------------------------------------------------------------------------
// View: device overview

// Value boxes on the schematic: register, x, y, label, width (default: fits the label).
// P and S are the primary (HV) and secondary (LV) side.
const SCHEME_BOXES = [
  ['rIHV', 90, 12, 'Ip'], ['rUHV', 78, 172, 'Up'], ['rPHV', 78, 226, 'Pp'],
  ['rILV', 790, 12, 'Is'], ['rULV', 822, 172, 'Us'], ['rPLV', 822, 226, 'Ps'],
  ['rTter2', 390, 138, 'Temp. dławika'], ['rTter3', 458, 70, 'Temp. rdzenia trafo'], ['rTter4', 452, 280, 'Temp. uzwojenia trafo'],
  ['rTmos1', 60, 396, 'Temp. tranzystora 1', 160], ['rTmos2', 240, 396, 'Temp. tranzystora 2', 160],
  ['rTter1', 420, 396, 'Temp. radiatora', 160],
  ['rTmos3', 600, 396, 'Temp. tranzystora 3', 160], ['rTmos4', 780, 396, 'Temp. tranzystora 4', 160],
];

const SCHEME_SVG = `
<defs>
  <g id="sw" fill="none" stroke="#1F2328" stroke-width="2">
    <path d="M0 0V12H20M20 58H0V70"/>
    <path d="M20 8V20M20 29V41M20 50V62" stroke-width="3"/>
    <path d="M27 14V56M27 35H38"/>
    <path d="M0 6H-18V28M-18 42V64H0"/>
    <path d="M-26 28H-10"/>
    <path d="M-26 42H-10L-18 28Z" fill="#1F2328"/>
  </g>
</defs>
<g fill="none" stroke="#1F2328" stroke-width="2">
  <path d="M46 60H350M46 380H350M650 60H964M650 380H964"/>
  <path d="M230 60V110M230 180V270M230 340V380"/>
  <path d="M350 60V110M350 180V270M350 340V380"/>
  <path d="M650 60V110M650 180V270M650 340V380"/>
  <path d="M770 60V110M770 180V270M770 340V380"/>
  <path d="M230 205H400M460 205H500M350 255H500"/>
  <path d="M400 205a7.5 7.5 0 0 1 15 0a7.5 7.5 0 0 1 15 0a7.5 7.5 0 0 1 15 0a7.5 7.5 0 0 1 15 0"/>
  <path d="M500 205a6.25 6.25 0 0 1 0 12.5a6.25 6.25 0 0 1 0 12.5a6.25 6.25 0 0 1 0 12.5a6.25 6.25 0 0 1 0 12.5"/>
  <path d="M540 205a6.25 6.25 0 0 0 0 12.5a6.25 6.25 0 0 0 0 12.5a6.25 6.25 0 0 0 0 12.5a6.25 6.25 0 0 0 0 12.5"/>
  <path d="M517 196V264M523 196V264"/>
  <path d="M540 205H650M540 255H770"/>
  <path d="M66 345V106M944 345V106"/>
</g>
<g fill="none" stroke="#8A9098" stroke-width="1.5" stroke-dasharray="3 3">
  <path d="M430 180V194M520 112V192M520 266V280"/>
</g>
<polygon points="66,92 59,108 73,108" fill="#1F2328"/>
<polygon points="944,92 937,108 951,108" fill="#1F2328"/>
<g fill="#1F2328">
  <circle cx="230" cy="60" r="4"/><circle cx="230" cy="380" r="4"/>
  <circle cx="770" cy="60" r="4"/><circle cx="770" cy="380" r="4"/>
  <circle cx="230" cy="205" r="4"/><circle cx="350" cy="255" r="4"/>
  <circle cx="650" cy="205" r="4"/><circle cx="770" cy="255" r="4"/>
  <circle cx="494" cy="198" r="3"/><circle cx="546" cy="198" r="3"/>
</g>
<g fill="#FFFFFF" stroke="#1F2328" stroke-width="2">
  <circle cx="40" cy="60" r="6"/><circle cx="40" cy="380" r="6"/>
  <circle cx="970" cy="60" r="6"/><circle cx="970" cy="380" r="6"/>
</g>
<use href="#sw" x="230" y="110"/><use href="#sw" x="230" y="270"/>
<use href="#sw" x="350" y="110"/><use href="#sw" x="350" y="270"/>
<use href="#sw" x="650" y="110"/><use href="#sw" x="650" y="270"/>
<use href="#sw" x="770" y="110"/><use href="#sw" x="770" y="270"/>
<path class="fl" d="M46 60H350M650 60H964"/>
<path class="fl" d="M350 380H46M964 380H650"/>
<polygon class="arr arr-f" points="-9,-7 9,0 -9,7" transform="translate(212 60)"/>
<polygon class="arr arr-f" points="-9,-7 9,0 -9,7" transform="translate(920 60)"/>
<polygon class="arr arr-r" points="-9,-7 9,0 -9,7" transform="translate(212 60) rotate(180)"/>
<polygon class="arr arr-r" points="-9,-7 9,0 -9,7" transform="translate(920 60) rotate(180)"/>
<text x="34" y="36" font-size="13" font-weight="600" fill="#4B525A">P</text>
<text x="964" y="36" font-size="13" font-weight="600" fill="#4B525A">S</text>
<text x="440" y="192" font-size="12" fill="#4B525A">Lr</text>
${SCHEME_BOXES.map(([reg, x, y, label, w = Math.max(110, Math.ceil(16 + label.length * 6.7))]) => `<g transform="translate(${x} ${y})" data-reg="${reg}"><rect class="box" width="${w}" height="42" rx="4"/><text x="8" y="15" font-size="11" fill="#4B525A">${label}</text><text class="v" x="8" y="34" font-size="16" font-weight="600" fill="#1F2328">—</text></g>`).join('')}
`;

function overviewView(name) {
  const msg = h('p', { class: 'msg', hidden: true });
  const offline = h('p', { class: 'msg error', hidden: true });
  const desc = h('span', { class: 'muted' });

  const status = h('div', { class: 'status-big', role: 'status' });
  const alCode = h('span', { class: 'alcode' });
  const alText = h('span', { style: 'font-weight: 600' });
  const alBlock = h('div', { class: 'block', style: 'min-width: 200px' },
    h('span', { class: 'caps' }, 'Status błędów ', h('span', { class: 'mono' }, app.meta.alarm_register)),
    h('div', { class: 'alrow' }, alCode, alText));
  const cmdBox = h('div', { class: 'cmd-buttons', role: 'group', 'aria-label': 'Rozkazy przekształtnika' });
  const cmdButtons = app.meta.commands.map(c => {
    const kind = ['run', 'stop', 'reset'].includes(c.key) ? ' ' + c.key : '';
    const b = h('button', { type: 'button', class: 'cmd' + kind, onclick: () => send(c, b) },
      h('span', { class: 'l' }, c.label), h('span', { class: 's' }, c.sub));
    cmdBox.append(b);
    return { c, b };
  });
  let busy = false;
  async function send(c, b) {
    busy = true;
    b.disabled = true;
    await sendCommand(name, c);
    busy = false;
    update(app.state);
  }

  const flowText = h('span', { style: 'font-weight: 600' });
  const scheme = h('div', { class: 'scheme idle' });
  const schemeSvg = document.createElementNS(SVG_NS, 'svg');
  schemeSvg.setAttribute('viewBox', '0 0 1000 446');
  schemeSvg.setAttribute('role', 'img');
  schemeSvg.setAttribute('aria-label', 'Schemat przekształtnika DAB z bieżącymi wartościami pomiarów');
  schemeSvg.innerHTML = SCHEME_SVG;
  scheme.append(schemeSvg);

  const sum = {};
  const sumItem = (id, label, reg) => {
    sum[id] = h('span');
    return h('div', {}, h('dt', {}, label, reg ? [' ', h('span', { class: 'mono' }, reg)] : null), h('dd', {}, sum[id]));
  };

  const limits = app.meta.registers.filter(r => r.overview).map(r => {
    const v = h('dd');
    return { r, v, el: h('div', {}, h('dt', {}, h('span', { class: 'name' }, r.name), h('span', { class: 'label' }, r.label || r.description)), v) };
  });

  const log = h('ol', { class: 'log', 'aria-live': 'polite' });

  const el = h('div', { style: 'display: contents' },
    h('div', { class: 'page-head' }, h('h1', {}, `${name} · Przegląd`), desc),
    offline,
    msg,
    h('section', { class: 'card ctl', 'aria-labelledby': 'ctl-title' },
      h('div', { class: 'block' },
        h('h2', { id: 'ctl-title', class: 'caps' }, 'Stan pracy ', h('span', { class: 'mono' }, app.meta.status_register)),
        status),
      alBlock,
      h('div', { class: 'cmds' },
        cmdButtons.length ? cmdBox : h('span', { class: 'hint' },
          'Rozkazy nie są skonfigurowane. Dodaj je w sekcji hmi.commands pliku config.yaml (wartości z dokumentacji przekształtnika).'))),
    h('section', { class: 'card', 'aria-labelledby': 'flow-title' },
      h('div', { class: 'card-head' }, h('h2', { id: 'flow-title' }, 'Schemat przekształtnika DAB'), flowText),
      scheme,
      h('dl', { class: 'sum' },
        sumItem('eta', 'Sprawność'),
        sumItem('t', 'Temperatura maks.', 'rTempMax'),
        sumItem('sps', 'Kąt modulacji SPS', 'rSPS'),
        sumItem('dps', 'Kąt modulacji EPS', 'rDPS'))),
    limits.length ? h('section', { class: 'card', 'aria-labelledby': 'lim-title', style: 'display: flex; flex-direction: column; gap: 14px' },
      h('div', { class: 'card-head', style: 'margin: 0; align-items: center' },
        h('h2', { id: 'lim-title' }, 'Nastawy pracy · wartości chwilowe'),
        h('a', { class: 'btn primary', href: devPath(name, 'serwis') }, svg(ICON.wrench, 18), 'Panel serwisowy')),
      h('dl', { class: 'limits' }, limits.map(l => l.el))) : null,
    h('section', { class: 'card', 'aria-labelledby': 'log-title', style: 'display: flex; flex-direction: column; gap: 12px' },
      h('div', { class: 'card-head', style: 'margin: 0' },
        h('h2', { id: 'log-title' }, 'Log zdarzeń'),
        h('a', { href: devPath(name, 'zdarzenia'), style: 'font-weight: 600' }, 'Pełny log')),
      log));

  function update(s) {
    const d = s && s.devices.find(x => x.name === name);
    if (!d) return;
    desc.textContent = d.description || d.host;
    offline.hidden = d.connected;
    offline.textContent = `Brak połączenia z urządzeniem od ${fmtWhen(d.since)}${d.error ? ` (${errText(d.error)})` : ''}. Wartości nie są aktualne.`;

    const st = statusOf(d);
    status.textContent = st.label;
    const style = stateStyle(st);
    status.style.background = style.big;
    status.style.color = style.bigFg;
    const al = alarmInfo(d);
    alCode.textContent = al.code;
    alCode.classList.toggle('on', al.on);
    alText.textContent = al.text;
    alBlock.title = alarmTitle(al);
    for (const { c, b } of cmdButtons) b.disabled = busy || !commandAllowed(d, c);

    const flow = flowOf(d);
    scheme.className = 'scheme ' + flow;
    flowText.textContent = {
      fwd: 'P → S · ładowanie odbiornika',
      rev: 'S → P · oddawanie energii do obwodu DC',
      idle: 'Brak przepływu energii · przekształtnik nie pracuje',
      none: 'Brak danych',
    }[flow];
    flowText.style.color = flow === 'fwd' || flow === 'rev' ? 'var(--accent-dark)' : 'var(--muted)';
    for (const g of schemeSvg.querySelectorAll('[data-reg]')) {
      const reg = g.dataset.reg;
      const v = value(d, reg);
      g.querySelector('.v').textContent = fmtReg(reg, v);
      g.classList.toggle('hot', app.reg.get(reg)?.unit === '°C' && isHot(v));
    }

    sum.eta.textContent = efficiency(d, flow);
    const t = value(d, 'rTempMax');
    sum.t.textContent = fmtReg('rTempMax', t);
    sum.t.style.background = isHot(t) ? 'var(--hot-bg)' : '';
    sum.sps.textContent = fmtReg('rSPS', value(d, 'rSPS'));
    sum.dps.textContent = fmtReg('rDPS', value(d, 'rDPS'));
    for (const l of limits) l.v.textContent = fmtRaw(value(d, l.r.name), l.r.unit);
  }

  const KIND = { alarm: 'Alarm', off: 'Alarm ustąpił', command: 'Rozkaz', setting: 'Zmiana nastaw', info: 'Informacja' };
  async function loadLog() {
    let list;
    try {
      list = (await api(`devices/${encodeURIComponent(name)}/events?limit=30`)).events;
    } catch (e) {
      log.replaceChildren(h('li', { class: 'empty-row', style: 'display: block' }, `Nie udało się wczytać logu: ${e.message}`));
      return;
    }
    const entries = [];
    for (const ev of list) {
      entries.push({ t: ev.raised_at, k: ev.kind, x: ev.message });
      if (ev.kind === 'alarm' && ev.cleared_at) entries.push({ t: ev.cleared_at, k: 'off', x: ev.message });
    }
    entries.sort((a, b) => new Date(b.t) - new Date(a.t));
    log.replaceChildren(...entries.slice(0, 30).map(e =>
      h('li', { class: e.k === 'alarm' ? 'alarm' : '' },
        h('span', { style: 'display: flex' }, svg(BADGE[e.k], 18)),
        h('span', { class: 't' }, fmtWhen(e.t)),
        h('span', { class: 'kind' }, KIND[e.k]),
        h('span', {}, e.x))));
    if (!entries.length) log.replaceChildren(h('li', { class: 'empty-row', style: 'display: block' }, 'Brak zdarzeń.'));
  }
  loadLog();
  const timer = setInterval(loadLog, 3000);

  function toast(text, kind) {
    msg.textContent = text;
    msg.className = 'msg ' + kind;
    msg.hidden = false;
  }

  return { el, update, toast, title: `${name} · Przegląd`, destroy: () => clearInterval(timer) };
}

// ---------------------------------------------------------------------------
// View: service panel (holding registers)

function parseValue(r, text) {
  const s = text.trim().replace(',', '.');
  if (s === '') return { error: 'Wpisz liczbę' };
  if (!NUMBER_RE.test(text.trim())) return { error: 'Wpisz liczbę' };
  const v = Number(s);
  if (!Number.isFinite(v)) return { error: 'Wpisz liczbę' };
  const unit = r.unit ? ' ' + r.unit : '';
  if (r.type === 'uint32' && (!Number.isInteger(v) || v < 0 || v > UINT32_MAX)) return { error: 'Wymagana liczba całkowita' };
  if (r.type === 'float32' && Math.abs(v) > FLOAT32_MAX) return { error: 'Poza zakresem float32' };
  if (r.min != null && v < r.min) return { error: `Minimum to ${fmtRaw(r.min)}${unit}` };
  if (r.max != null && v > r.max) return { error: `Maksimum to ${fmtRaw(r.max)}${unit}` };
  return { value: v };
}

function serviceView(name) {
  const enc = encodeURIComponent(name);
  let registers = [];
  const rows = new Map(); // name → { r, tr, input, err, tags }
  let pending = {};
  let readAt = null;

  const sub = h('span', { class: 'muted' });
  const msg = h('p', { class: 'msg', hidden: true, role: 'status' });
  const query = h('input', { id: 'filter', type: 'search', placeholder: 'Filtruj rejestry', autocomplete: 'off' });
  const refreshBtn = h('button', { type: 'button', class: 'btn' }, svg(ICON.refresh, 16), 'Odśwież z urządzenia');
  const tbody = h('tbody');
  const noRows = h('tr', { hidden: true }, h('td', { colspan: '4', style: 'padding: 24px 16px; text-align: center', class: 'muted' }, 'Brak rejestrów pasujących do filtra.'));
  const pendingTitle = h('h2', { id: 'pending-title' });
  const pendingList = h('div', { class: 'pending-list' });
  const errorBox = h('div', { class: 'alert', role: 'alert', hidden: true });
  const reviewBtn = h('button', { type: 'button', class: 'btn primary tall', disabled: true }, 'Przejrzyj i zapisz');
  const discardBtn = h('button', { type: 'button', class: 'btn' }, 'Odrzuć zmiany');

  const el = h('div', { style: 'display: contents' },
    h('div', { class: 'page-head center' },
      h('div', { class: 'titles' }, h('h1', {}, 'Panel serwisowy'), sub),
      h('label', { for: 'filter', class: 'search' }, svg(ICON.search, 16, { stroke: '#5B626B' }), h('span', { class: 'sr-only' }, 'Filtruj rejestry'), query),
      refreshBtn),
    msg,
    h('div', { class: 'svc' },
      h('div', { class: 'table-box' },
        h('table', {},
          h('thead', {}, h('tr', {},
            h('th', {}, 'Rejestr'), h('th', { class: 'right' }, 'Na urządzeniu'), h('th', {}, 'Nowa wartość'), h('th', {}, 'Zakres'))),
          tbody)),
      h('aside', { class: 'pending', 'aria-labelledby': 'pending-title' },
        pendingTitle, pendingList, errorBox, reviewBtn, discardBtn)));

  function groupOf(r) {
    return app.reg.get(r.name)?.group || 'Rejestry holding';
  }

  function state(row) {
    const p = parseValue(row.r, row.input.value);
    const changed = p.error ? row.input.value.trim() !== fmtRaw(row.r.value) : p.value !== row.r.value;
    return { ...p, changed };
  }

  function updateRow(row) {
    const s = state(row);
    const invalid = s.changed && !!s.error;
    row.tr.classList.toggle('changed', s.changed && !invalid);
    row.tr.classList.toggle('invalid', invalid);
    row.chg.hidden = !s.changed || invalid;
    row.bad.hidden = !invalid;
    row.err.hidden = !invalid;
    row.err.textContent = invalid ? s.error : '';
    row.input.setAttribute('aria-invalid', invalid ? 'true' : 'false');
  }

  function updateAside() {
    const list = [], errors = [];
    for (const row of rows.values()) {
      const s = state(row);
      if (s.changed && s.error) errors.push(row.r.name);
      else if (s.changed) list.push({ row, value: s.value });
    }
    pendingTitle.textContent = `Zmiany do zapisania (${list.length})`;
    pendingList.replaceChildren(...list.map(({ row, value }) =>
      h('div', { class: 'pending-item' },
        h('span', { class: 'who' }, h('span', { class: 'mono', style: 'font-weight: 600' }, row.r.name), h('span', { class: 'grp' }, groupOf(row.r))),
        h('span', { class: 'vals' }, h('span', { class: 'old' }, fmtRaw(row.r.value, row.r.unit)), ' → ', h('span', { class: 'new' }, fmtRaw(value, row.r.unit))))));
    if (!list.length) pendingList.append(h('span', { class: 'muted', style: 'padding: 10px 0' }, 'Brak zmian.'));
    errorBox.hidden = !errors.length;
    errorBox.replaceChildren(svg(ICON.alert, 18, { stroke: '#B3261E', style: 'flex: none' }),
      h('span', {}, 'Wartości spoza zakresu: ', h('b', {}, errors.join(', ')), '. Popraw je, aby przejrzeć i zapisać zmiany.'));
    reviewBtn.disabled = busy || !list.length || errors.length > 0;
    return list;
  }

  function applyFilter() {
    const q = query.value.trim().toLowerCase();
    let any = false;
    let header = null, headerHas = false;
    const closeGroup = () => { if (header) header.hidden = !headerHas; };
    for (const tr of tbody.children) {
      if (tr === noRows) continue;
      if (tr.dataset.group != null) {
        closeGroup();
        header = tr;
        headerHas = false;
        continue;
      }
      const row = rows.get(tr.dataset.reg);
      const hit = !q || row.r.name.toLowerCase().includes(q) || (row.r.description || '').toLowerCase().includes(q);
      tr.hidden = !hit;
      if (hit) { headerHas = true; any = true; }
    }
    closeGroup();
    noRows.hidden = any || !rows.size;
  }

  function range(r) {
    if (r.min == null && r.max == null) return '—';
    return withUnit(`${r.min == null ? '−∞' : fmtRaw(r.min)} … ${r.max == null ? '∞' : fmtRaw(r.max)}`, r.unit) +
      (r.type === 'uint32' ? ' · całkowita' : '');
  }

  function render(list, reset = new Set()) {
    const kept = new Map();
    for (const row of rows.values()) {
      if (!reset.has(row.r.name) && state(row).changed) kept.set(row.r.name, row.input.value);
    }
    registers = list;
    rows.clear();
    tbody.replaceChildren();
    for (const g of groups(list, groupOf)) {
      tbody.append(h('tr', { 'data-group': g.name }, h('th', { colspan: '4', class: 'group-row' }, g.name)));
      for (const r of g.regs) {
        const input = h('input', {
          id: `reg-${r.name}`, class: 'val-input', autocomplete: 'off', spellcheck: 'false',
          inputmode: r.type === 'uint32' ? 'numeric' : 'decimal', 'aria-describedby': `reg-${r.name}-err`,
          value: kept.get(r.name) ?? (r.value == null ? '' : fmtRaw(r.value)),
        });
        const row = {
          r, input,
          chg: h('span', { class: 'tag chg', hidden: true }, 'ZMIANA'),
          bad: h('span', { class: 'tag err', hidden: true }, 'BŁĄD'),
          err: h('div', { class: 'field-error', id: `reg-${r.name}-err`, hidden: true }),
        };
        row.tr = h('tr', { 'data-reg': r.name },
          h('td', {}, h('label', { for: input.id },
            h('span', { class: 'reg-name' }, r.name, row.chg, row.bad),
            h('span', { class: 'reg-desc' }, r.description))),
          h('td', { class: 'right mono' }, fmtRaw(r.value, r.unit)),
          h('td', {}, input, row.err),
          h('td', { class: 'range' }, range(r)));
        input.addEventListener('input', () => { updateRow(row); updateAside(); });
        rows.set(r.name, row);
        tbody.append(row.tr);
        updateRow(row);
      }
    }
    tbody.append(noRows);
    applyFilter();
    updateAside();
    updateSub();
  }

  function updateSub() {
    const n = registers.length;
    sub.textContent = `Wszystkie rejestry holding (${n})` + (readAt ? ` · odczytano z urządzenia o ${fmtTime(readAt)}` : '');
  }

  function toast(text, kind) {
    msg.textContent = text;
    msg.className = 'msg ' + (kind || 'info');
    msg.hidden = !text;
  }

  let busy = false;
  function setBusy(b) {
    busy = b;
    refreshBtn.disabled = b;
    updateAside();
  }

  async function load() {
    setBusy(true);
    toast('Odczyt z urządzenia…');
    try {
      const data = await api(`devices/${enc}/holding`);
      readAt = new Date();
      render(data.registers);
      toast('');
    } catch (e) {
      if (e.data && e.data.registers) render(e.data.registers);
      toast(`Błąd odczytu: ${e.message}`, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function review() {
    const changes = updateAside();
    if (!changes.length) return;
    setBusy(true);
    toast('Odczyt aktualnych wartości…');
    let fresh;
    try {
      fresh = await api(`devices/${enc}/holding`);
    } catch (e) {
      toast(`Błąd odczytu: ${e.message}`, 'error');
      setBusy(false);
      return;
    }
    readAt = new Date();
    const byName = new Map(fresh.registers.map(r => [r.name, r]));
    pending = {};
    const items = [];
    for (const { row, value } of changes) {
      const current = byName.get(row.r.name)?.value;
      if (current === value) continue;
      pending[row.r.name] = value;
      items.push({ r: row.r, current, value, drift: current !== row.r.value });
    }
    render(fresh.registers);
    setBusy(false);
    if (!items.length) {
      toast('Brak zmian: urządzenie ma już te wartości.', 'ok');
      return;
    }
    toast('');
    showConfirm(items);
  }

  function showConfirm(items) {
    const dlg = document.getElementById('confirm');
    const d = device(name);
    const n = items.length;
    dlg.replaceChildren(
      h('div', { class: 'dlg-head' }, h('div', {},
        h('h2', { id: 'confirm-title' }, 'Potwierdź zmianę nastaw'),
        h('div', { class: 'muted', style: 'margin-top: 4px' }, name, ' · ', h('span', { class: 'mono' }, d ? d.host : '')))),
      h('div', { class: 'dlg-body' },
        h('table', { class: 'diff' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Rejestr'), h('th', { class: 'right' }, 'Na urządzeniu'), h('th'), h('th', { class: 'right' }, 'Nowa'))),
          h('tbody', {}, items.map(it => h('tr', {},
            h('td', {}, h('div', { class: 'mono', style: 'font-weight: 600' }, it.r.name), h('div', { class: 'muted', style: 'font-size: 13px' }, it.r.description)),
            h('td', { class: 'right mono muted' }, fmtRaw(it.current, it.r.unit),
              it.drift ? h('div', { class: 'drift' }, `zmieniono na urządzeniu od wczytania (było ${fmtRaw(it.r.value, it.r.unit)})`) : null),
            h('td', { class: 'muted', style: 'text-align: center; padding: 0 12px' }, '→'),
            h('td', { class: 'right to' }, fmtRaw(it.value, it.r.unit))))))),
      h('div', { class: 'dlg-foot' },
        h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'Anuluj'),
        h('button', { type: 'button', class: 'btn primary', onclick: () => { dlg.close(); save(); } },
          svg(ICON.check, 16), `Zapisz ${n} ${plural(n, 'zmianę', 'zmiany', 'zmian')} na urządzeniu`)));
    dlg.showModal();
  }

  function applyResult(list, written, error) {
    readAt = new Date();
    render(list, new Set(Object.keys(written)));
    if (error) {
      toast(`Błąd zapisu: ${error}`, 'error');
      return;
    }
    const byName = new Map(list.map(r => [r.name, r]));
    const mismatches = [];
    for (const [reg, sent] of Object.entries(written)) {
      const r = byName.get(reg);
      const same = r.type === 'float32' ? Math.fround(r.value) === Math.fround(sent) : r.value === sent;
      if (!same) mismatches.push(`${reg} = ${fmtRaw(r.value, r.unit)} (wysłano ${fmtRaw(sent)})`);
    }
    if (mismatches.length) toast(`Zapisano, ale urządzenie zwraca inne wartości: ${mismatches.join(', ')}`, 'warn');
    else toast(`Zapisano ${Object.keys(written).length} rej. o ${fmtTime(new Date())}, odczyt kontrolny zgodny.`, 'ok');
  }

  async function save() {
    const written = pending;
    setBusy(true);
    toast('Zapis na urządzeniu…');
    try {
      const data = await api(`devices/${enc}/holding`, { method: 'POST', body: { values: written } });
      applyResult(data.registers, written);
    } catch (e) {
      if (e.data && e.data.registers && e.data.registers.length) applyResult(e.data.registers, written, e.message);
      else toast(`Błąd zapisu: ${e.message}`, 'error');
    } finally {
      setBusy(false);
    }
  }

  function discard() {
    for (const row of rows.values()) {
      row.input.value = row.r.value == null ? '' : fmtRaw(row.r.value);
      updateRow(row);
    }
    updateAside();
  }

  query.addEventListener('input', applyFilter);
  refreshBtn.addEventListener('click', load);
  reviewBtn.addEventListener('click', review);
  discardBtn.addEventListener('click', discard);
  load();

  const dirty = () => [...rows.values()].some(row => state(row).changed);
  return { el, toast, dirty, title: `${name} · Panel serwisowy` };
}

// ---------------------------------------------------------------------------
// View: event log

function eventsView(name) {
  const enc = encodeURIComponent(name);
  let filter = 'all';
  const sub = h('span', { class: 'muted' });
  const msg = h('p', { class: 'msg', hidden: true });
  const tbody = h('tbody');
  const FILTERS = [['all', 'Wszystkie'], ['active', 'Aktywne'], ['unacked', 'Niepotwierdzone']];
  const pills = FILTERS.map(([key, label]) =>
    h('button', { type: 'button', class: 'pill', 'aria-pressed': String(key === filter), onclick: () => setFilter(key) }, label));
  const ackAll = h('button', { type: 'button', class: 'btn primary', onclick: () => ack([]) }, 'Potwierdź wszystkie');

  const el = h('div', { style: 'display: contents' },
    h('div', { class: 'page-head center' },
      h('div', { class: 'titles' }, h('h1', {}, 'Log zdarzeń'), sub),
      h('div', { class: 'pills', role: 'group', 'aria-label': 'Filtr' }, pills),
      ackAll),
    msg,
    h('div', { class: 'table-box events' },
      h('table', {},
        h('thead', {}, h('tr', {},
          ['Priorytet', 'Wystąpił', 'Ustąpił', 'Komunikat', 'Źródło', 'Stan'].map(t => h('th', {}, t)),
          h('th', {}, h('span', { class: 'sr-only' }, 'Akcja')))),
        tbody)));

  function setFilter(key) {
    filter = key;
    pills.forEach((p, i) => p.setAttribute('aria-pressed', String(FILTERS[i][0] === key)));
    load();
  }

  async function ack(ids) {
    try {
      await api(`devices/${enc}/events/ack`, { method: 'POST', body: { ids } });
      msg.hidden = true;
    } catch (e) {
      toast(`Nie potwierdzono: ${e.message}`, 'error');
    }
    load();
    refreshState();
  }

  function stateText(ev) {
    if (ev.kind !== 'alarm') return 'Informacja';
    const acked = ev.acked_at ? `potwierdzony ${fmtWhen(ev.acked_at)}` : 'niepotwierdzony';
    if (!ev.cleared_at) return `Aktywny · ${acked}`;
    return ev.acked_at ? `Ustąpił · ${acked}` : 'Ustąpił · niepotwierdzony';
  }

  const PRIO = {
    alarm: ['alarm', 'Alarm'],
    setting: ['event', 'Zdarzenie'],
    command: ['event', 'Zdarzenie'],
    info: ['info', 'Informacja'],
  };
  const PREFIX = { setting: 'Zmiana nastaw: ', command: 'Rozkaz: ' };

  async function load() {
    let list;
    try {
      list = (await api(`devices/${enc}/events?filter=${filter}&limit=500`)).events;
    } catch (e) {
      toast(`Nie udało się wczytać logu: ${e.message}`, 'error');
      return;
    }
    tbody.replaceChildren(...list.map(ev => {
      const [icon, label] = PRIO[ev.kind] || PRIO.info;
      const loud = ev.kind === 'alarm' && (!ev.acked_at || !ev.cleared_at);
      return h('tr', { class: loud ? '' : 'quiet' },
        h('td', {}, h('div', { class: 'prio ' + icon }, svg(BADGE[icon], 20), h('span', {}, label))),
        h('td', { class: 'mono' }, fmtWhen(ev.raised_at)),
        h('td', { class: 'mono' }, ev.kind === 'alarm' ? fmtWhen(ev.cleared_at) : '—'),
        h('td', { style: loud ? 'font-weight: 600' : null }, (PREFIX[ev.kind] || '') + ev.message),
        h('td', { class: 'mono' }, ev.source),
        h('td', {}, stateText(ev)),
        h('td', { class: 'right', style: 'padding-top: 8px; padding-bottom: 8px' },
          ev.kind === 'alarm' && !ev.acked_at
            ? h('button', { type: 'button', class: 'btn dark', onclick: () => ack([ev.id]) }, 'Potwierdź')
            : null));
    }));
    if (!list.length) tbody.append(h('tr', {}, h('td', { colspan: '7', class: 'muted', style: 'padding: 24px 16px; text-align: center' }, 'Brak zdarzeń.')));
  }

  function update(s) {
    const d = s && s.devices.find(x => x.name === name);
    if (!d) return;
    const u = d.alarms.unacked, a = d.alarms.active.length;
    sub.textContent = `${u} ${plural(u, 'niepotwierdzony', 'niepotwierdzone', 'niepotwierdzonych')} · ${a} ${plural(a, 'aktywny', 'aktywne', 'aktywnych')}`;
    ackAll.disabled = u === 0;
  }

  function toast(text, kind) {
    msg.textContent = text;
    msg.className = 'msg ' + kind;
    msg.hidden = false;
  }

  load();
  const timer = setInterval(load, 3000);
  return { el, update, toast, title: `${name} · Log zdarzeń`, destroy: () => clearInterval(timer) };
}

// ---------------------------------------------------------------------------
// CSV export dialog

function openExport() {
  const dlg = document.getElementById('export');
  const s = app.state;
  const devs = s ? s.devices : [];
  const now = () => new Date();
  let preset = '24h';
  const PRESETS = [['1h', 'Ostatnia godzina', 3600e3], ['24h', 'Ostatnie 24 h', 86400e3], ['7d', 'Ostatnie 7 dni', 7 * 86400e3]];
  const from = h('input', { id: 'exp-from', type: 'datetime-local' });
  const to = h('input', { id: 'exp-to', type: 'datetime-local' });
  const badRange = h('div', { class: 'field-error', hidden: true, style: 'font-size: 13px' }, 'Data „Od” musi być wcześniejsza niż „Do”.');
  const presetBtns = PRESETS.map(([key, label]) =>
    h('button', { type: 'button', class: 'pill small', 'aria-pressed': 'false', onclick: () => setPreset(key) }, label));

  function setPreset(key) {
    preset = key;
    const p = PRESETS.find(x => x[0] === key);
    if (p) {
      const t = now();
      to.value = fmtLocalInput(t);
      from.value = fmtLocalInput(new Date(t.getTime() - p[2]));
    }
    presetBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(PRESETS[i][0] === key)));
    update();
  }
  for (const inp of [from, to]) inp.addEventListener('input', () => setPreset('custom'));

  const current = app.route.dev;
  const devChecks = devs.map(d => {
    const on = current ? d.name === current : d.connected;
    const input = h('input', { type: 'checkbox', checked: on, onchange: update });
    return { d, input, el: h('label', { class: 'check' }, input, h('span', { style: 'font-weight: 600' }, d.name),
      h('span', { class: 'note' }, d.connected ? 'połączono' : `brak od ${fmtWhen(d.since)}`)) };
  });
  const devLegend = h('legend', { class: 'caps' });
  const allDevs = h('button', { type: 'button', class: 'btn link' });
  allDevs.addEventListener('click', () => {
    const all = devChecks.every(c => c.input.checked);
    devChecks.forEach(c => { c.input.checked = !all; });
    update();
  });

  const regGroups = groups(app.meta.registers, r => r.kind === 'holding' ? 'Nastawy (holding)' : (r.group || 'Pomiary'));
  const regChecks = [];
  const groupEls = regGroups.map((g, gi) => {
    const items = g.regs.map(r => {
      const input = h('input', { type: 'checkbox', checked: gi < 2 && g.name !== 'Nastawy (holding)' });
      regChecks.push({ r, input });
      input.addEventListener('change', update);
      return { input, el: h('label', { class: 'reg-chip' }, input, r.name) };
    });
    const all = h('input', { type: 'checkbox' });
    const count = h('span', { class: 'muted', style: 'font-size: 12px' });
    all.addEventListener('change', () => {
      items.forEach(i => { i.input.checked = all.checked; });
      update();
    });
    return {
      items, all, count,
      el: h('div', { class: 'reg-group' },
        h('label', {}, all, h('span', { style: 'font-weight: 600' }, g.name), count),
        h('div', { class: 'checks', style: 'gap: 6px' }, items.map(i => i.el))),
    };
  });
  const regLegend = h('legend', { class: 'caps' });

  const errorText = h('span', { class: 'error', hidden: true });
  const download = h('a', { class: 'btn primary', download: '' }, svg(ICON.download, 18), 'Pobierz CSV');
  const disabledBtn = h('button', { type: 'button', class: 'btn primary', disabled: true }, 'Pobierz CSV');

  function update() {
    const t0 = new Date(from.value).getTime(), t1 = new Date(to.value).getTime();
    const bad = !(t1 > t0);
    badRange.hidden = !bad;
    from.classList.toggle('bad', bad);
    to.classList.toggle('bad', bad);

    const selDevs = devChecks.filter(c => c.input.checked).map(c => c.d.name);
    devLegend.textContent = `Urządzenia (${selDevs.length} z ${devChecks.length})`;
    allDevs.textContent = devChecks.every(c => c.input.checked) ? 'Odznacz wszystkie' : 'Zaznacz wszystkie';

    for (const g of groupEls) {
      const n = g.items.filter(i => i.input.checked).length;
      g.all.checked = n === g.items.length;
      g.all.indeterminate = n > 0 && n < g.items.length;
      g.count.textContent = `${n} / ${g.items.length}`;
    }
    const selRegs = regChecks.filter(c => c.input.checked).map(c => c.r.name);
    regLegend.textContent = `Rejestry (${selRegs.length} z ${regChecks.length})`;

    const errs = [];
    if (bad) errs.push('Popraw zakres dat');
    if (!selDevs.length) errs.push('Wybierz co najmniej jedno urządzenie');
    if (!selRegs.length) errs.push('Wybierz co najmniej jeden rejestr');
    errorText.hidden = !errs.length;
    errorText.textContent = errs.join(' · ');
    download.hidden = errs.length > 0;
    disabledBtn.hidden = !errs.length;
    if (!errs.length) {
      const q = new URLSearchParams({ from: new Date(t0).toISOString(), to: new Date(t1).toISOString() });
      selDevs.forEach(d => q.append('device', d));
      selRegs.forEach(r => q.append('register', r));
      download.href = 'api/export.csv?' + q;
      download.setAttribute('download', `hmi_${from.value.slice(0, 10)}_${to.value.slice(0, 10)}.csv`);
    }
  }

  dlg.replaceChildren(
    h('div', { class: 'dlg-head' },
      h('div', {},
        h('h2', { id: 'export-title' }, 'Eksport danych do CSV'),
        h('div', { class: 'muted', style: 'margin-top: 4px' }, `Dane z bazy collectora · cykl odczytu ${app.meta.poll_interval_ms} ms`)),
      h('button', { type: 'button', class: 'btn icon', 'aria-label': 'Zamknij', onclick: () => dlg.close() }, svg(ICON.close, 18))),
    h('div', { class: 'dlg-body' },
      h('fieldset', {},
        h('legend', { class: 'caps' }, 'Zakres dat'),
        h('div', { class: 'pills', role: 'group', 'aria-label': 'Szybki wybór' }, presetBtns),
        h('div', { class: 'dates' },
          h('div', {}, h('label', { for: 'exp-from' }, 'Od'), from),
          h('div', {}, h('label', { for: 'exp-to' }, 'Do'), to)),
        badRange),
      h('fieldset', {},
        devLegend,
        h('div', { class: 'checks' }, devChecks.map(c => c.el), allDevs)),
      h('fieldset', {},
        regLegend,
        h('div', { class: 'reg-groups' }, groupEls.map(g => g.el)))),
    h('div', { class: 'dlg-foot' },
      errorText,
      h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'Anuluj'),
      download,
      disabledBtn));
  download.addEventListener('click', () => setTimeout(() => dlg.close(), 0));
  setPreset(preset);
  dlg.showModal();
}

// ---------------------------------------------------------------------------
// Routing and polling

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'd' && parts[1]) {
    const page = ['serwis', 'zdarzenia'].includes(parts[2]) ? parts[2] : 'przeglad';
    return { dev: parts[1], page };
  }
  return { page: 'main' };
}

let lastHash = location.hash;

function navigate() {
  if (app.view && app.view.dirty && app.view.dirty() && location.hash !== lastHash) {
    if (!confirm('Masz niezapisane zmiany nastaw. Opuścić panel serwisowy bez zapisu?')) {
      history.replaceState(null, '', lastHash || '#/');
      return;
    }
  }
  lastHash = location.hash;
  let route = parseRoute();
  if (route.dev && !app.state?.devices.some(d => d.name === route.dev)) route = { page: 'main' };

  if (app.view && app.view.destroy) app.view.destroy();
  app.route = route;
  app.navKey = '';
  app.faultKey = '';
  if (route.page === 'main') app.view = mainView();
  else if (route.page === 'serwis') app.view = serviceView(route.dev);
  else if (route.page === 'zdarzenia') app.view = eventsView(route.dev);
  else app.view = overviewView(route.dev);

  document.title = `${app.view.title} · HMI`;
  document.getElementById('main').replaceChildren(app.view.el);
  window.scrollTo(0, 0);
  renderChrome();
}

// Favicon with the number of unacknowledged alarms: of all devices on the main view,
// of the current device on its pages. White number on yellow; no favicon when there are none.
function renderFavicon() {
  const s = app.state;
  if (!s) return;
  const devs = app.route.dev ? s.devices.filter(d => d.name === app.route.dev) : s.devices;
  const n = devs.reduce((sum, d) => sum + d.alarms.unacked, 0);
  const text = n > 99 ? '99+' : String(n);
  if (text === app.faviconText) return;
  app.faviconText = text;

  let link = document.getElementById('favicon');
  if (!n) {
    if (link) link.remove();
    return;
  }
  if (!link) {
    link = h('link', { id: 'favicon', rel: 'icon', type: 'image/svg+xml' });
    document.head.append(link);
  }
  const size = { 1: 26, 2: 21, 3: 15 }[text.length];
  const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">`
    + `<rect width="32" height="32" rx="7" fill="#E8A317"/>`
    + `<text x="16" y="16" dy="0.36em" text-anchor="middle" font-family="Arial, sans-serif" font-weight="700" font-size="${size}" fill="#FFFFFF">${text}</text></svg>`;
  link.href = 'data:image/svg+xml,' + encodeURIComponent(icon);
}

function renderChrome() {
  renderChip();
  renderNav();
  renderFault();
  renderFavicon();
  if (app.state && app.view.update) app.view.update(app.state);
}

let stateTimer = null;

async function refreshState() {
  clearTimeout(stateTimer);
  try {
    app.state = await api('state');
    renderChrome();
  } catch (e) {
    console.warn('state:', e.message);
  }
  stateTimer = setTimeout(refreshState, 1000);
}

function tickClock() {
  document.getElementById('clock').textContent = fmtDateTime(new Date());
}

async function start() {
  tickClock();
  setInterval(tickClock, 1000);
  try {
    app.meta = await api('meta');
    app.state = await api('state');
  } catch (e) {
    document.getElementById('main').replaceChildren(
      h('p', { class: 'msg error' }, `Nie można połączyć się z collectorem: ${e.message}. Odśwież stronę.`));
    return;
  }
  for (const r of app.meta.registers) app.reg.set(r.name, r);
  document.getElementById('hmi-title').textContent = app.meta.title;
  window.addEventListener('hashchange', navigate);
  navigate();
  stateTimer = setTimeout(refreshState, 1000);
}

start();
