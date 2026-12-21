import { describe, expect, it } from "vitest";
import {
  MAX_PICKED_BYTES,
  PHOTO_ERRORS,
  checkPickedFile,
  photoUrl,
  sniffImageType,
} from "@/lib/profile-photo";

describe("profile photos", () => {
  it("takes JPG and PNG pictures of up to 2 MB", () => {
    expect(checkPickedFile({ type: "image/jpeg", size: 500_000 })).toBeNull();
    expect(checkPickedFile({ type: "image/png", size: MAX_PICKED_BYTES })).toBeNull();
    expect(checkPickedFile({ type: "image/png", size: MAX_PICKED_BYTES + 1 })).toBe(
      PHOTO_ERRORS.tooBig,
    );
    expect(checkPickedFile({ type: "image/gif", size: 10 })).toBe(PHOTO_ERRORS.type);
    expect(checkPickedFile({ type: "image/svg+xml", size: 10 })).toBe(PHOTO_ERRORS.type);
  });

  it("checks what the file really is from its first bytes", () => {
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(
      sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBe("image/png");
    // An HTML page named photo.jpg is not a picture
    expect(sniffImageType(new TextEncoder().encode("<html>"))).toBeNull();
    expect(sniffImageType(new Uint8Array([]))).toBeNull();
  });

  it("gives each version of a photo its own address", () => {
    const date = new Date(Date.UTC(2026, 11, 21, 10, 0, 0));
    expect(photoUrl("emp_1", date)).toBe(
      `/api/profile-photo/emp_1?v=${date.getTime()}`,
    );
  });
});
