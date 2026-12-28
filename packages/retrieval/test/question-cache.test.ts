import { expect, test } from "bun:test";
import { QuestionCache } from "../src/embedders/question-cache.ts";
import { FakeEmbedder } from "./fake-embedder.ts";

const asked = (inner: FakeEmbedder) => inner.calls.flatMap((c) => c.texts);

test("a question is embedded once, also when two people ask it at the same moment", async () => {
  const inner = new FakeEmbedder();
  const cache = new QuestionCache(inner);
  const [[first], [second]] = await Promise.all([cache.embed(["who pays?"], "query"), cache.embed(["who pays?"], "query")]);
  const [again] = await cache.embed(["who pays?"], "query");
  expect(asked(inner)).toEqual(["who pays?"]);
  expect(first).toEqual(inner.vectorFor("who pays?"));
  expect([second, again]).toEqual([first, first]);
  expect(cache).toMatchObject({ model: inner.model, dimensions: inner.dimensions });
});

test("claims go straight through, and are never taken for a question", async () => {
  const inner = new FakeEmbedder();
  const cache = new QuestionCache(inner);
  await cache.embed(["the budget is fixed"], "query");
  await cache.embed(["the budget is fixed", "Ana pays"], "document");
  await cache.embed(["Ana pays"], "query");
  expect(inner.calls.map((c) => c.kind)).toEqual(["query", "document", "query"]);
});

test("a failure is not remembered", async () => {
  const inner = new FakeEmbedder();
  const cache = new QuestionCache(inner);
  const works = inner.embed.bind(inner);
  inner.embed = async () => Promise.reject(new Error("the model is loading"));
  await expect(cache.embed(["who pays?"], "query")).rejects.toThrow("the model is loading");
  inner.embed = async () => [];
  await expect(cache.embed(["who pays?"], "query")).rejects.toThrow("no vector");
  inner.embed = works;
  expect(await cache.embed(["who pays?"], "query")).toEqual([inner.vectorFor("who pays?")]);
});

test("forgets the question that was not asked for the longest time", async () => {
  const inner = new FakeEmbedder();
  const cache = new QuestionCache(inner, 2);
  for (const question of ["a", "b", "a", "c", "a", "b"]) await cache.embed([question], "query");
  expect(asked(inner)).toEqual(["a", "b", "c", "b"]);
});
