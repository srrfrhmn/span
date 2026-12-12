import { expect, it, vi } from "vitest";
import { webBackend } from ".";
import { memoryStorage, type Shard } from "./doc";

interface Change {
  type: string;
  doc: { id: string; data: () => Shard };
}
interface Snapshot {
  docChanges: () => Change[];
  metadata: { hasPendingWrites: boolean };
}

it("loads Firestore on sign-in and merges only changed months after initial sync", async () => {
  vi.stubEnv("VITE_FIREBASE_CONFIG", JSON.stringify({ apiKey: "test", projectId: "test" }));
  vi.stubGlobal("localStorage", memoryStorage());
  vi.stubGlobal("navigator", { onLine: true });
  const auth = vi.fn<(auth: unknown, callback: (user: { uid: string } | null) => void) => void>();
  const listen =
    vi.fn<(collection: unknown, callback: (snapshot: Snapshot) => void) => () => void>();
  const stop = vi.fn();
  listen.mockReturnValue(stop);
  const write = vi.fn();
  const firestore = vi.fn(() => ({
    getFirestore: vi.fn(),
    collection: vi.fn(),
    onSnapshot: listen,
    doc: (_db: unknown, _users: string, _uid: string, _span: string, id: string) => id,
    writeBatch: () => ({ set: write, commit: () => Promise.resolve() }),
  }));
  vi.doMock("firebase/app", () => ({ initializeApp: vi.fn() }));
  vi.doMock("firebase/auth", () => ({ getAuth: vi.fn(), onAuthStateChanged: auth }));
  vi.doMock("firebase/firestore", firestore);
  const { startSync } = await import("./sync");
  await startSync();
  await startSync();
  expect(auth).toHaveBeenCalledOnce();
  const notify = auth.mock.calls[0][1];
  notify(null);
  expect(firestore).not.toHaveBeenCalled();
  notify({ uid: "sample" });
  await vi.waitFor(() => {
    expect(listen).toHaveBeenCalledOnce();
  });
  const snapshot = listen.mock.calls[0][1];
  const change = (day: string, at: number): Change => ({
    type: "modified",
    doc: { id: "m" + day.slice(0, 7), data: () => ({ n: { [day]: { v: String(at), at } } }) },
  });
  const emit = (...changes: Change[]) => {
    snapshot({ docChanges: () => changes, metadata: { hasPendingWrites: false } });
  };
  const jan = "2026-01-01",
    feb = "2026-02-01";
  emit(change(jan, 1), change(feb, 1));
  expect(write.mock.calls[0][0]).toBe("meta");
  write.mockClear();
  emit(change(jan, 2));
  expect(webBackend().getNote(jan)).toBe("2");
  expect(webBackend().getNote(feb)).toBe("1");
  expect(write).not.toHaveBeenCalled();
  emit({ ...change(feb, 1), type: "removed" });
  expect(write.mock.calls[0][0]).toBe("m2026-02");
  write.mockClear();
  const store = webBackend().store;
  store.put("m2026-03", "n", "2026-03-01", "another tab");
  store.commit(true);
  emit(change(jan, 3));
  expect(write.mock.calls[0][0]).toBe("m2026-03");
  notify(null);
  expect(stop).toHaveBeenCalledOnce();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
