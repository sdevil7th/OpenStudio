import { expect, it } from "vitest";
import { placePopup } from "../utils/popupPlacement";

const viewport = { width: 800, height: 540 };
const panel = { width: 180, height: 260 };

it("fits the bottom right corner and respects the viewport inset", () => {
  expect(placePopup(viewport, panel, { x: 790, y: 520 })).toEqual({ left: 612, top: 272 });
  expect(placePopup(viewport, panel, { x: -1, y: 0 })).toEqual({ left: 8, top: 8 });
});

it("overlaps the parent row by one pixel on either side of a flyout", () => {
  expect(placePopup(viewport, panel, { x: 410, y: 40, flipAt: 201 })).toEqual({ left: 410, top: 40 });
  expect(placePopup(viewport, panel, { x: 790, y: 380, flipAt: 601 })).toEqual({ left: 421, top: 272 });
});

it("keeps a tall scrollable popup's start reachable on compact displays", () => {
  expect(placePopup({ width: 250, height: 200 }, panel, { x: 235, y: 170, flipAt: 31 }))
    .toEqual({ left: 8, top: 8 });
});
