/*
 * Rules for profile photos (My profile). Plain functions, no database, so
 * the browser, the server and the tests use the same rules.
 *
 * The person picks a JPG or PNG of up to 2 MB. The browser crops it to a
 * square and shrinks it to PHOTO_SIZE px as a JPEG before uploading, so what
 * reaches the server is small (well under the 1 MB Server Action limit).
 */

/** The largest file a person may pick */
export const MAX_PICKED_BYTES = 2 * 1024 * 1024;

/** The largest upload the server takes (after the browser shrinks it) */
export const MAX_UPLOAD_BYTES = 600 * 1024;

/** Width and height of the saved photo, in px */
export const PHOTO_SIZE = 512;

export const ALLOWED_TYPES = ["image/jpeg", "image/png"] as const;
export type PhotoType = (typeof ALLOWED_TYPES)[number];

export const PHOTO_ERRORS = {
  type: "Choose a JPG or PNG picture.",
  tooBig: "Choose a picture of 2 MB or less.",
  unreadable: "That picture couldn't be read. Try another one.",
} as const;

/** Why a picked file can't be used, or null when it is fine */
export function checkPickedFile(file: { type: string; size: number }): string | null {
  if (!(ALLOWED_TYPES as readonly string[]).includes(file.type)) {
    return PHOTO_ERRORS.type;
  }
  if (file.size > MAX_PICKED_BYTES) return PHOTO_ERRORS.tooBig;
  return null;
}

/**
 * What the file really is, from its first bytes (never trust the name or the
 * type the browser sent): JPEG starts FF D8 FF, PNG 89 50 4E 47.
 */
export function sniffImageType(bytes: Uint8Array): PhotoType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  return null;
}

/** Where a person's photo is served; `version` changes when it changes */
export function photoUrl(employeeId: string, version: Date): string {
  return `/api/profile-photo/${encodeURIComponent(employeeId)}?v=${version.getTime()}`;
}
