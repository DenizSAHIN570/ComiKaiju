import { describe, expect, it } from "vitest";
import { shouldIgnoreReaderShortcut } from "./readerKeyboard";

function ignoreKeysFrom(
  element: Element,
  options: KeyboardEventInit = {},
  alreadyHandled = false,
): boolean {
  let ignored = false;
  element.addEventListener(
    "keydown",
    (event) => {
      if (alreadyHandled) event.preventDefault();
      ignored = shouldIgnoreReaderShortcut(event as KeyboardEvent);
    },
    { once: true },
  );
  element.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "ArrowRight",
      cancelable: true,
      ...options,
    }),
  );
  return ignored;
}

describe("reader keyboard shortcut handling", () => {
  it("leaves native controls in charge of their own keyboard events", () => {
    const button = document.createElement("button");
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    button.append(icon);

    expect(ignoreKeysFrom(icon, { key: " " })).toBe(true);
    expect(ignoreKeysFrom(document.createElement("select"))).toBe(true);
    expect(ignoreKeysFrom(document.createElement("input"), { key: "+" })).toBe(
      true,
    );
  });

  it("keeps arrows active on the canvas but respects handled and browser shortcuts", () => {
    const viewer = document.createElement("div");
    viewer.setAttribute("role", "button");

    expect(ignoreKeysFrom(viewer)).toBe(false);
    expect(ignoreKeysFrom(viewer, {}, true)).toBe(true);
    expect(ignoreKeysFrom(viewer, { altKey: true })).toBe(true);
  });
});
