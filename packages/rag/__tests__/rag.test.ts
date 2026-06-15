import { describe, it, expect } from "vitest";
import {
  CacheAwareRag,
  MemoryVectorStore,
  VectorRetriever,
  cosineSimilarity,
  jaccardSimilarity,
  type RagDocument,
  type Retriever,
} from "../src/index.js";

/** A scripted retriever returning preset doc sets per call. */
function scriptedRetriever(scripts: RagDocument[][]): Retriever & { calls: number } {
  let i = 0;
  return {
    calls: 0,
    async retrieve(_q, _k) {
      this.calls++;
      return scripts[Math.min(i++, scripts.length - 1)]!;
    },
  };
}

describe("similarity helpers", () => {
  it("cosineSimilarity", () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
  });
  it("jaccardSimilarity", () => {
    expect(jaccardSimilarity("the cat sat", "the cat sat")).toBeCloseTo(1);
    expect(jaccardSimilarity("abc", "xyz")).toBeCloseTo(0);
  });
});

describe("MemoryVectorStore + VectorRetriever", () => {
  it("retrieves top-k by cosine", async () => {
    const store = new MemoryVectorStore();
    store.add(
      [
        { id: "a", text: "alpha" },
        { id: "b", text: "beta" },
      ],
      [
        [1, 0],
        [0, 1],
      ],
    );
    const embedder = { embed: async (t: string[]) => t.map(() => [1, 0]) };
    const retriever = new VectorRetriever(embedder, store);
    const docs = await retriever.retrieve("q", 1);
    expect(docs[0]!.id).toBe("a");
  });
});

describe("CacheAwareRag", () => {
  it("skips re-retrieval for near-duplicate queries (sticky)", async () => {
    const r = scriptedRetriever([[{ id: "d1", text: "doc one" }]]);
    const rag = new CacheAwareRag({ retriever: r, stickyThreshold: 0.8 });

    const first = await rag.update("what is prompt caching");
    expect(first.retrieved).toBe(true);
    const second = await rag.update("what is prompt caching really"); // high overlap
    expect(second.retrieved).toBe(false);
    expect(second.cachePreserved).toBe(true);
    expect(r.calls).toBe(1);
  });

  it("re-retrieves for a dissimilar query", async () => {
    const r = scriptedRetriever([[{ id: "d1", text: "one" }], [{ id: "d2", text: "two" }]]);
    const rag = new CacheAwareRag({ retriever: r, stickyThreshold: 0.85 });
    await rag.update("apples and oranges");
    const second = await rag.update("quantum chromodynamics");
    expect(second.retrieved).toBe(true);
    expect(r.calls).toBe(2);
  });

  it("appends when the new result set extends the previous (cache-preserving)", async () => {
    const r = scriptedRetriever([
      [{ id: "d1", text: "one" }],
      [
        { id: "d1", text: "one" },
        { id: "d2", text: "two" },
      ],
    ]);
    const rag = new CacheAwareRag({ retriever: r, stickyThreshold: 1, k: 2 });
    const fpBefore = rag.segment.fingerprint;
    await rag.update("query one");
    const res = await rag.update("query two entirely different words here");
    expect(res.cachePreserved).toBe(true);
    expect(rag.documentIds).toEqual(["d1", "d2"]);
    expect(rag.segment.toMessages()).toHaveLength(2);
    expect(rag.segment.fingerprint).not.toBe(fpBefore);
  });

  it("rebuilds (busts) when the result set diverges", async () => {
    const r = scriptedRetriever([[{ id: "d1", text: "one" }], [{ id: "d9", text: "nine" }]]);
    const rag = new CacheAwareRag({ retriever: r, stickyThreshold: 1 });
    await rag.update("aaa");
    await rag.update("bbb ccc ddd");
    expect(rag.documentIds).toEqual(["d9"]);
    expect(rag.segment.toMessages()).toHaveLength(1);
  });

  it("formats docs and exposes a rag-kind segment", async () => {
    const r = scriptedRetriever([[{ id: "x", text: "hello" }]]);
    const rag = new CacheAwareRag({ retriever: r, formatDoc: (d) => `>> ${d.text}` });
    await rag.update("q");
    expect(rag.segment.kind).toBe("rag");
    expect(rag.segment.toMessages()[0]!.content).toBe(">> hello");
  });
});
