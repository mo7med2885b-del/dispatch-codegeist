// Stand-in for @forge/kvs: an in-memory store. Values are copied on the way in and out,
// like real storage, so code cannot change stored data by accident.
const store = () => globalThis.__dispatchMock.kv;
const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

export const kvs = {
  async get(key) {
    const m = globalThis.__dispatchMock;
    if (m.kvFail) throw new Error('KVS is unavailable');
    return copy(store().get(key));
  },
  async set(key, value) {
    const m = globalThis.__dispatchMock;
    if (m.kvFail || (m.kvFailSet && m.kvFailSet(key))) throw new Error('KVS write failed');
    store().set(key, copy(value));
  },
  async delete(key) { store().delete(key); },
};
