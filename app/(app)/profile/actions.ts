"use server";

import { revalidatePath } from "next/cache";
import { requireEmployee } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import {
  MAX_UPLOAD_BYTES,
  PHOTO_ERRORS,
  sniffImageType,
} from "@/lib/profile-photo";

export type PhotoResult = { ok: true } | { ok: false; error: string };

/**
 * Saves the signed-in person's profile photo. The browser has already
 * cropped and shrunk it (lib/profile-photo.ts); the server checks it is
 * really a small JPEG or PNG before keeping it. Only ever their own photo.
 */
export async function saveProfilePhoto(formData: FormData): Promise<PhotoResult> {
  const employee = await requireEmployee();

  const file = formData.get("photo");
  if (!(file instanceof Blob) || file.size === 0) {
    return { ok: false, error: PHOTO_ERRORS.unreadable };
  }
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: PHOTO_ERRORS.tooBig };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImageType(bytes);
  if (!type) return { ok: false, error: PHOTO_ERRORS.type };

  await prisma.employeePhoto.upsert({
    where: { employeeId: employee.id },
    update: { data: bytes, mimeType: type },
    create: { employeeId: employee.id, data: bytes, mimeType: type },
  });

  // The photo shows in the sidebar on every page
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Removes the signed-in person's profile photo; their initials show again */
export async function removeProfilePhoto(): Promise<PhotoResult> {
  const employee = await requireEmployee();
  await prisma.employeePhoto.deleteMany({ where: { employeeId: employee.id } });
  revalidatePath("/", "layout");
  return { ok: true };
}
