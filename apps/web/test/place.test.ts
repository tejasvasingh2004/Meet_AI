import { describe, expect, test } from "bun:test";
import { hrefFor, parsePlace, type Place } from "../src/place.ts";

const parse = (address: string) => {
  const { pathname, hash } = new URL(address, "http://meetai.test");
  return parsePlace(pathname, hash);
};

describe("places and addresses", () => {
  test.each<[string, Place]>([
    ["/", { page: "home", project: null }],
    ["/new", { page: "new" }],
    ["/sample", { page: "home", project: "sample" }],
    ["/sample/dashboard", { page: "project", project: "sample", view: "dashboard" }],
    ["/sample/timeline", { page: "project", project: "sample", view: "timeline" }],
    ["/sample/questions", { page: "project", project: "sample", view: "questions" }],
    ["/sample/ES2002a", { page: "meeting", project: "sample", meeting: "ES2002a", view: "items", lines: [] }],
    ["/sample/ES2002a#transcript", { page: "meeting", project: "sample", meeting: "ES2002a", view: "transcript", lines: [] }],
    ["/sample/ES2002a#L73,75", { page: "meeting", project: "sample", meeting: "ES2002a", view: "transcript", lines: [72, 74] }],
  ])("%s", (address, place) => {
    expect(parse(address)).toEqual(place);
    expect(hrefFor(place)).toBe(address);
  });

  test("an address someone mistyped still opens something", () => {
    expect(parse("/%")).toEqual({ page: "home", project: null });
    expect(parse("/sample/ES2002a#L0")).toMatchObject({ view: "items", lines: [] });
    expect(parse("/sample/ES2002a#L7x")).toMatchObject({ view: "items", lines: [] });
  });
});
