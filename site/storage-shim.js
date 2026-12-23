// Gives each game its own localStorage and sessionStorage by prefixing keys with "game:<slug>:".
// The build puts this ahead of every other script in a game's page. See docs/CONTRACT.md.
(() => {
  'use strict';
  const slug = document.currentScript?.dataset.game;
  if (!slug) return;
  const prefix = `game:${slug}:`;

  const proto = Storage.prototype;
  const { getItem, setItem, removeItem, clear, key } = proto;
  const { get: getLength } = Object.getOwnPropertyDescriptor(proto, 'length');

  /** Stand-in storage object -> how to reach its saves. */
  const areas = new WeakMap();

  function browserArea(real) {
    return {
      real,
      get: (name) => getItem.call(real, prefix + name),
      set: (name, value) => setItem.call(real, prefix + name, value), // "storage full" errors reach the game
      remove: (name) => removeItem.call(real, prefix + name),
      keys() {
        const names = [];
        for (let i = 0, n = getLength.call(real); i < n; i++) {
          const name = key.call(real, i);
          if (name?.startsWith(prefix)) names.push(name.slice(prefix.length));
        }
        return names;
      },
    };
  }

  // Used when the browser blocks storage: the game runs, and saves last until the page closes.
  function memoryArea() {
    const saves = new Map();
    return {
      real: null,
      get: (name) => saves.get(name) ?? null,
      set: (name, value) => void saves.set(name, value),
      remove: (name) => void saves.delete(name),
      keys: () => [...saves.keys()],
    };
  }

  // The methods stay on Storage.prototype, as in the browser, so games that extend or replace them work.
  const need = (args, count, name) => {
    if (args.length < count) {
      throw new TypeError(`Failed to execute '${name}' on 'Storage': ${count} arguments required, but only ${args.length} present.`);
    }
  };
  const methods = {
    getItem(key) {
      const area = areas.get(this);
      if (!area) return getItem.apply(this, arguments);
      need(arguments, 1, 'getItem');
      return area.get(`${key}`);
    },
    setItem(key, value) {
      const area = areas.get(this);
      if (!area) return setItem.apply(this, arguments);
      need(arguments, 2, 'setItem');
      area.set(`${key}`, `${value}`);
    },
    removeItem(key) {
      const area = areas.get(this);
      if (!area) return removeItem.apply(this, arguments);
      need(arguments, 1, 'removeItem');
      area.remove(`${key}`);
    },
    clear() {
      const area = areas.get(this);
      if (!area) return clear.apply(this, arguments);
      area.keys().forEach(area.remove);
    },
    key(index) {
      const area = areas.get(this);
      if (!area) return key.apply(this, arguments);
      need(arguments, 1, 'key');
      return area.keys()[index >>> 0] ?? null;
    },
  };
  for (const name of Object.keys(methods)) proto[name] = methods[name];
  Object.defineProperty(proto, 'length', {
    get() {
      const area = areas.get(this);
      return area ? area.keys().length : getLength.call(this);
    },
  });

  // Property access such as localStorage.score. Built-in names ("getItem", "length") are not saves:
  // as in Chromium, assigning one changes this object only, and setItem is the way to save under it.
  function standIn(area) {
    const isBuiltIn = (name) => typeof name === 'symbol' || name in proto;
    const isSave = (name) => !isBuiltIn(name) && area.get(name) !== null;
    const storage = new Proxy(Object.create(proto), {
      get(target, name, receiver) {
        if (isBuiltIn(name)) return Reflect.get(target, name, receiver);
        return area.get(name) ?? undefined;
      },
      set(target, name, value, receiver) {
        if (receiver !== storage) return Reflect.set(target, name, value, receiver);
        if (isBuiltIn(name)) return Reflect.set(target, name, value);
        area.set(name, `${value}`);
        return true;
      },
      has: (target, name) => isSave(name) || Reflect.has(target, name),
      deleteProperty(target, name) {
        if (isBuiltIn(name)) return Reflect.deleteProperty(target, name);
        if (isSave(name)) area.remove(name);
        return true;
      },
      ownKeys: (target) => [...area.keys().filter((name) => !isBuiltIn(name)), ...Reflect.ownKeys(target)],
      getOwnPropertyDescriptor(target, name) {
        if (!isSave(name)) return Reflect.getOwnPropertyDescriptor(target, name);
        return { value: area.get(name), writable: true, enumerable: true, configurable: true };
      },
      defineProperty(target, name, descriptor) {
        if (isBuiltIn(name)) return Reflect.defineProperty(target, name, descriptor);
        if (descriptor.get || descriptor.set) return false;
        area.set(name, `${descriptor.value}`);
        return true;
      },
      preventExtensions: () => false,
    });
    areas.set(storage, area);
    return storage;
  }

  const storages = ['localStorage', 'sessionStorage'].map((name) => {
    let real = null;
    try {
      real = window[name];
    } catch {
      // Blocked by the browser's privacy settings.
    }
    const storage = standIn(real ? browserArea(real) : memoryArea());
    Object.defineProperty(window, name, { get: () => storage, set: undefined, enumerable: true, configurable: true });
    return storage;
  });

  // Events. The browser only accepts its own storage objects in one, so attach ours afterwards.
  const NativeEvent = window.StorageEvent;
  const storageEvent = (args, storage, newTarget = NativeEvent) => {
    const event = Reflect.construct(NativeEvent, args, newTarget);
    return Object.defineProperty(event, 'storageArea', { value: storage, enumerable: true, configurable: true });
  };
  window.StorageEvent = new Proxy(NativeEvent, {
    construct(target, args, newTarget) {
      const storage = args[1]?.storageArea;
      if (!areas.has(storage)) return Reflect.construct(target, args, newTarget);
      return storageEvent([args[0], { ...args[1], storageArea: null }], storage, newTarget);
    },
  });
  // Another tab changed something: tell the game only about its own saves, under the names it uses.
  window.addEventListener('storage', (event) => {
    if (!event.isTrusted) return; // sent by the game itself
    event.stopImmediatePropagation();
    if (event.key !== null && !event.key.startsWith(prefix)) return;
    const storage = storages.find((candidate) => areas.get(candidate).real === event.storageArea);
    if (!storage) return;
    const { oldValue, newValue, url } = event;
    const name = event.key === null ? null : event.key.slice(prefix.length);
    window.dispatchEvent(storageEvent(['storage', { key: name, oldValue, newValue, url }], storage));
  }, true);

  // Lets the player (play.js) listen to this page before the game's own code runs.
  try {
    window.frameElement?.dispatchEvent(new Event('gamestart'));
  } catch {
    // Framed by another site.
  }
})();
