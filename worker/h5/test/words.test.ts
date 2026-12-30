import { expect, it, vi } from "vitest";
import vectors from "../../../server/internal/rules/testdata/vectors.json";
import { evaluate } from "../../src/rules";
import { icon } from "../src/dom";
import { serverText, setLocale } from "../src/i18n";

it("has words and an icon for every shared vector, in both languages", () => {
  const drawn: string[] = [];
  const node = { append: () => undefined, setAttribute: (name: string, value: string) => void (name === "d" && drawn.push(value)) };
  vi.stubGlobal("document", { documentElement: {}, createElementNS: () => node });
  const words = new Map<string, Set<string>>();
  for (const code of ["en", "zh-CN"]) {
    setLocale(code);
    for (const v of vectors) {
      const a = evaluate(v.type, v.unit, v.values, v.age, "sensor" in v ? v.sensor : "");
      if (!a) continue;
      expect(serverText(a.label_key), v.name).not.toBe(a.label_key);
      expect(serverText(a.recommendation_key), v.name).not.toBe(a.recommendation_key);
      words.set(code, (words.get(code) ?? new Set()).add(serverText(a.label_key)));
      drawn.length = 0;
      icon(a.icon);
      expect(drawn[0], v.name).toBeTruthy();
    }
    expect(words.get(code)?.size).toBe(6);
  }
  vi.unstubAllGlobals();
});
