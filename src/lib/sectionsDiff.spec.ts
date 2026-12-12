import { expect } from "bun:test";
import {
  dayTimeFrom,
  leclabFrom,
  ratingFrom,
} from "src/lib/test-helpers/schedule";
import type { Section } from "src/types/generated";
import { getSectionsDiff } from "./sectionsDiff";
import { given, then, when } from "./test-util";

function sectionFrom(id: string, overrides: Partial<Section> = {}): Section {
  return {
    id,
    course: "Science",
    section: id,
    domain: "CS",
    code: "110",
    title: `Section ${id}`,
    leclabs: [
      leclabFrom(1, Number(id) || 0, "Smith, Alice", null, [
        dayTimeFrom(1, 1, "MW", "0900", "1000"),
      ]),
    ],
    more: "",
    viewData: [],
    ...overrides,
  };
}

const toMap = (sections: Section[]) =>
  new Map(sections.map((section) => [section.id, section]));

given("an old and a new sections map", () => {
  when("sections are added, removed and changed", () => {
    const oldA = sectionFrom("A");
    const oldB = sectionFrom("B");
    const newB = sectionFrom("B", {
      leclabs: [
        leclabFrom(1, 0, "Smith, Alice", null, [
          dayTimeFrom(1, 1, "TR", "1300", "1400"),
        ]),
      ],
    });
    const newC = sectionFrom("C");

    const diff = getSectionsDiff(toMap([oldA, oldB]), toMap([newB, newC]));

    then("added contains only ids new to the new map", () => {
      expect(diff.sectionsAdded).toStrictEqual(["C"]);
    });

    then("removed contains the old sections missing from the new map", () => {
      expect(diff.sectionsRemoved).toStrictEqual([oldA]);
    });

    then("changed contains the old version of changed sections", () => {
      expect(diff.previousSectionsChanged).toHaveLength(1);
      expect(diff.previousSectionsChanged[0]).toBe(oldB);
    });
  });

  when("only the leclab rating changes", () => {
    const oldSection = sectionFrom("A", {
      leclabs: [
        leclabFrom(1, 0, "Smith, Alice", ratingFrom("Smith, Alice", 4, 80), [
          dayTimeFrom(1, 1, "MW", "0900", "1000"),
        ]),
      ],
    });
    const newSection = sectionFrom("A", {
      leclabs: [
        leclabFrom(1, 0, "Smith, Alice", ratingFrom("Smith, Alice", 2, 40), [
          dayTimeFrom(1, 1, "MW", "0900", "1000"),
        ]),
      ],
    });

    then("the section is not considered changed", () => {
      const diff = getSectionsDiff(toMap([oldSection]), toMap([newSection]));
      expect(diff.previousSectionsChanged).toStrictEqual([]);
    });
  });

  when("both maps are identical", () => {
    then("the diff is empty", () => {
      const sections = [sectionFrom("A"), sectionFrom("B")];
      const diff = getSectionsDiff(toMap(sections), toMap(sections));
      expect(diff).toStrictEqual({
        previousSectionsChanged: [],
        sectionsAdded: [],
        sectionsRemoved: [],
      });
    });
  });
});
