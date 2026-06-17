import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  HashEmbedder,
  OpenAICompatibleEmbedder,
  MemoryVectorStore,
  VectorRetriever,
  CacheAwareRag,
  cosineSimilarity,
} from "../src/index.js";

describe("HashEmbedder", () => {
  it("is deterministic and L2-normalized", async () => {
    const e = new HashEmbedder({ dimensions: 64 });
    const [a] = await e.embed(["prefix caching is great"]);
    const [b] = await e.embed(["prefix caching is great"]);
    expect(a).toEqual(b);
    const norm = Math.sqrt(a!.reduce((s, v) => s + v * v, 0));
    expect(norm).toBeCloseTo(1, 5);
  });

  it("scores overlapping text higher than unrelated text", async () => {
    const e = new HashEmbedder({ dimensions: 512 });
    const [q, related, unrelated] = await e.embed([
      "cache hit rate and prefix",
      "the prefix cache hit rate improved",
      "bananas are a yellow fruit",
    ]);
    expect(cosineSimilarity(q!, related!)).toBeGreaterThan(cosineSimilarity(q!, unrelated!));
  });

  it("powers an end-to-end runnable RAG pipeline (no network)", async () => {
    const embedder = new HashEmbedder({ dimensions: 256 });
    const store = new MemoryVectorStore();
    const docs = [
      { id: "d1", text: "Prefix caching bills cached tokens cheaply." },
      { id: "d2", text: "Append-only context keeps the cache warm." },
      { id: "d3", text: "Unrelated: a recipe for banana bread." },
    ];
    store.add(docs, await embedder.embed(docs.map((d) => d.text)));

    const retriever = new VectorRetriever(embedder, store);
    const rag = new CacheAwareRag({ retriever, k: 2 });
    await rag.update("how does prefix caching bill tokens?");

    // The banana doc should not be the top retrieval for a caching query.
    expect(rag.documentIds).not.toContain("d3");
    expect(rag.documentIds.length).toBe(2);
  });
});

describe("OpenAICompatibleEmbedder", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("posts to the /embeddings endpoint and returns vectors", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ data: [{ embedding: [0.1, 0.2] }, { embedding: [0.3, 0.4] }] }),
      text: async () => "",
    });
    vi.stubGlobal("fetch", fetchMock);

    const e = new OpenAICompatibleEmbedder({
      apiKey: "sk-test",
      model: "text-embedding-3-small",
      baseUrl: "https://api.example.com/v1/",
    });
    const out = await e.embed(["a", "b"]);
    expect(out).toEqual([
      [0.1, 0.2],
      [0.3, 0.4],
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.example.com/v1/embeddings",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("returns [] for empty input without calling fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const e = new OpenAICompatibleEmbedder({ apiKey: "k", model: "m" });
    expect(await e.embed([])).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("throws on a non-ok response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 401, text: async () => "bad key" }),
    );
    const e = new OpenAICompatibleEmbedder({ apiKey: "k", model: "m" });
    await expect(e.embed(["x"])).rejects.toThrow(/401/);
  });
});
