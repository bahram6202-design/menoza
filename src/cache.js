// Small in-memory cache with TTL. Safe for a single process; swap with Redis for multi-instance.
const store = new Map();

function get(key) {
  const item = store.get(key);
  if (!item) return null;
  if (item.expires < Date.now()) { store.delete(key); return null; }
  return item.value;
}

function set(key, value, ttlMs = 15000) {
  store.set(key, { value, expires: Date.now() + ttlMs });
}

function del(key) { store.delete(key); }

function delPrefix(prefix) {
  for (const k of store.keys()) if (k.startsWith(prefix)) store.delete(k);
}

function clear() { store.clear(); }

module.exports = { get, set, del, delPrefix, clear };
