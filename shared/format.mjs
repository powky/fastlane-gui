// Numbers, times and names as the panel and the command show them. Units go next to the number, without a space.

export const STATUS = {
  waiting: 'Espera tu permiso',
  queued: 'En cola',
  running: 'En curso',
  ok: 'Listo',
  failed: 'Falló',
  cancelled: 'Cancelado',
  interrupted: 'Interrumpido',
  expired: 'Venció en la cola',
};

export const ACTIVE = ['waiting', 'queued', 'running'];
export const isActive = (run) => ACTIVE.includes(run.status);

export const PLATFORM = { android: 'Android', ios: 'iOS', both: 'Android y iOS' };

const decimals = new Intl.NumberFormat('es-DO', { maximumFractionDigits: 2 });

export function bytes(n) {
  if (n >= 1e9) return `${decimals.format(n / 1e9)}GB`;
  if (n >= 1e6) return `${decimals.format(n / 1e6)}MB`;
  if (n >= 1e3) return `${decimals.format(n / 1e3)}KB`;
  return `${n}B`;
}

export function duration(ms) {
  if (ms == null) return '—';
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}min ${s % 60}s` : `${m}min`;
  return m % 60 ? `${Math.floor(m / 60)}h ${m % 60}min` : `${m / 60}h`;
}

export function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const two = (n) => String(n).padStart(2, '0');
  return m >= 60 ? `${Math.floor(m / 60)}:${two(m % 60)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

export function when(ts, now = Date.now()) {
  const ago = now - ts;
  if (ago < 45e3) return 'hace un momento';
  if (ago < 3600e3) return `hace ${Math.round(ago / 60e3)}min`;
  const date = new Date(ts);
  const today = new Date(now);
  // All in one piece: a line never breaks between «a.» and «m.».
  const time = date.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s/g, '\u00a0');
  if (date.toDateString() === today.toDateString()) return `hoy a las ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `ayer a las ${time}`;
  const day = date.toLocaleDateString('es-DO', { day: 'numeric', month: 'short', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
  return `${day}, ${time}`;
}

/** The version a run left, as the stores show it: 0.2.0 (3). One that failed before getting a new number left none. */
export function versionOf(run) {
  if (!run.bumps?.length) return null;
  const v = run.after ?? run.before;
  if (!v?.version) return null;
  const codes = run.bumps.filter((platform) => v[platform] != null);
  if (run.status !== 'ok' && codes.every((platform) => v[platform] === run.before?.[platform])) return null;
  if (!codes.length) return v.version;
  if (codes.length === 1) return `${v.version} (${v[codes[0]]})`;
  return `${v.version} (Android ${v.android}, iOS ${v.ios})`;
}
