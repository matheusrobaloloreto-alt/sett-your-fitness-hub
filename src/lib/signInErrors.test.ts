import { expect, it } from "vitest";
import { friendlySignInError } from "./signInErrors";

it("explains wrong e-mail or password in Portuguese and points to password recovery", () => {
  const text = friendlySignInError("Invalid login credentials");
  expect(text).toContain("e-mail cadastrado");
  expect(text).toContain("Esqueci minha senha");
});

it("turns network failures into a connection hint and keeps unknown messages", () => {
  expect(friendlySignInError("TypeError: Load failed")).toContain("internet");
  expect(friendlySignInError("Algo novo")).toBe("Algo novo");
});
