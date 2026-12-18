import {
  CHUNK_RELOAD_KEY,
  CHUNK_RELOAD_WINDOW,
  shouldReloadForChunk,
} from "src/providers/chunk-reload";

function memoryStorage(entries: Record<string, string> = {}) {
  return {
    getItem: (key: string) => entries[key] ?? null,
    setItem: (key: string, value: string) => {
      entries[key] = value;
    },
    entries,
  };
}

const NOW = 1_000_000;

describe("chunk reload", () => {
  it.each([
    "Failed to fetch dynamically imported module: https://piper/en/chunk-a.js",
    "error loading dynamically imported module: https://piper/en/chunk-a.js",
    "Importing a module script failed.",
  ])("reloads for %s", (message) => {
    const storage = memoryStorage();

    const reload = shouldReloadForChunk(new TypeError(message), storage, NOW);

    expect(reload).toBe(true);
    expect(storage.entries[CHUNK_RELOAD_KEY]).toBe(String(NOW));
  });

  it("leaves other navigation errors alone", () => {
    const storage = memoryStorage();

    const reload = shouldReloadForChunk(
      new Error("resolver failed"),
      storage,
      NOW,
    );

    expect(reload).toBe(false);
    expect(storage.entries).toEqual({});
  });

  it("does not reload twice within the window", () => {
    const storage = memoryStorage({ [CHUNK_RELOAD_KEY]: String(NOW - 1000) });
    const error = new TypeError("Failed to fetch dynamically imported module");

    const reload = shouldReloadForChunk(error, storage, NOW);

    expect(reload).toBe(false);
  });

  it("reloads again once the window has passed", () => {
    const last = NOW - CHUNK_RELOAD_WINDOW - 1;
    const storage = memoryStorage({ [CHUNK_RELOAD_KEY]: String(last) });
    const error = new TypeError("Failed to fetch dynamically imported module");

    const reload = shouldReloadForChunk(error, storage, NOW);

    expect(reload).toBe(true);
  });

  it("does not reload when storage is unavailable", () => {
    const storage = {
      getItem: (): string | null => {
        throw new DOMException("blocked", "SecurityError");
      },
      setItem: (): void => undefined,
    };
    const error = new TypeError("Failed to fetch dynamically imported module");

    const reload = shouldReloadForChunk(error, storage, NOW);

    expect(reload).toBe(false);
  });
});
