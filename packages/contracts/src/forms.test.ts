import { describe, expect, it } from "vitest";
import { acknowledgedFormSigner } from "./index";

describe("acknowledged form signatures", () => {
  it.each([undefined, {}, { signedBy: "Customer" }, { signedBy: "Customer", acknowledged: false },
    { signedBy: "Customer", acknowledged: "true" }, { signedBy: " ", acknowledged: true },
    { signerLabel: "Customer", acknowledged: false }])("does not represent partial input as sign-off: %j", (value) => {
    expect(acknowledgedFormSigner(value)).toBeNull();
  });
  it("recognizes acknowledged backend and legacy UI signer fields", () => {
    expect(acknowledgedFormSigner({ signedBy: " Customer ", acknowledged: true })).toBe("Customer");
    expect(acknowledgedFormSigner({ signerLabel: "Customer", acknowledged: true })).toBe("Customer");
  });
});
