import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_ASSISTANT_ANCHOR,
  PROFESSOR_ASSISTANT_SIZE,
  anchorFromPosition,
  positionFromAnchor,
  useProfessorAssistantDrag,
} from "./useProfessorAssistantDrag";

const narrow = { left: 0, top: 0, width: 390, height: 844 };
const wide = { left: 0, top: 0, width: 1280, height: 800 };

function setWindowSize(width: number, height: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
}

function installMemoryStorage() {
  const store = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, String(value)); },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => store.clear(),
      key: (index: number) => [...store.keys()][index] ?? null,
      get length() { return store.size; },
    },
  });
}

describe("professor assistant anchoring", () => {
  beforeEach(() => {
    installMemoryStorage();
    setWindowSize(narrow.width, narrow.height);
  });
  afterEach(() => window.localStorage.clear());

  it("resolves the default anchor to the bottom-right corner of any viewport", () => {
    for (const viewport of [narrow, wide]) {
      const position = positionFromAnchor(DEFAULT_ASSISTANT_ANCHOR, viewport);
      expect(position.x + PROFESSOR_ASSISTANT_SIZE + 16).toBe(viewport.width);
      expect(position.y + PROFESSOR_ASSISTANT_SIZE + 16).toBe(viewport.height);
    }
  });

  it("keeps a dragged preference on the edges the user chose after a resize", () => {
    const anchor = anchorFromPosition({ x: 20, y: 30 }, narrow);
    expect(anchor).toEqual({ horizontal: "left", offsetX: 20, vertical: "top", offsetY: 30 });
    expect(positionFromAnchor(anchor, wide)).toEqual({ x: 20, y: 30 });

    const bottomRight = anchorFromPosition({ x: 390 - 76 - 40, y: 844 - 76 - 50 }, narrow);
    expect(positionFromAnchor(bottomRight, wide)).toEqual({ x: 1280 - 76 - 40, y: 800 - 76 - 50 });
  });

  it("follows the bottom-right corner when the window grows instead of staying mid-content", () => {
    const { result } = renderHook(() => useProfessorAssistantDrag(false, false, "/admin"));
    expect(result.current.position.x).toBe(narrow.width - PROFESSOR_ASSISTANT_SIZE - 16);

    act(() => {
      setWindowSize(wide.width, wide.height);
      window.dispatchEvent(new Event("resize"));
    });

    expect(result.current.position.x).toBe(wide.width - PROFESSOR_ASSISTANT_SIZE - 16);
    expect(result.current.position.y).toBe(wide.height - PROFESSOR_ASSISTANT_SIZE - 16);
  });

  it("migrates an absolute v1 preference to edge anchors", () => {
    window.localStorage.setItem("bnito-professor-position-v1", JSON.stringify({ x: 24, y: 700 }));
    const { result } = renderHook(() => useProfessorAssistantDrag(false, false, "/admin"));

    act(() => {
      setWindowSize(wide.width, wide.height);
      window.dispatchEvent(new Event("resize"));
    });

    // v1 sat 24px from the left and 68px above the bottom on the narrow viewport.
    expect(result.current.position).toMatchObject({ x: 24, y: 800 - 76 - 68 });
  });

  it("persists the migrated anchor so a reload after resizing keeps the chosen edges", () => {
    // Bottom-right on a 390px screen: 40px from the right, 50px above the bottom.
    window.localStorage.setItem(
      "bnito-professor-position-v1",
      JSON.stringify({ x: 390 - 76 - 40, y: 844 - 76 - 50 }),
    );
    const first = renderHook(() => useProfessorAssistantDrag(false, false, "/admin"));
    first.unmount();
    expect(window.localStorage.getItem("bnito-professor-position-v1")).toBeNull();

    // Reload on a wide screen: must stay bottom-right, not be re-converted to the left edge.
    setWindowSize(wide.width, wide.height);
    const { result } = renderHook(() => useProfessorAssistantDrag(false, false, "/admin"));
    expect(result.current.position).toMatchObject({ x: 1280 - 76 - 40, y: 800 - 76 - 50 });
  });
});
