"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type ChangeEvent,
} from "react";
import { showToast } from "@/components/ui/toast";
import { getInitials } from "@/lib/initials";
import {
  PHOTO_ERRORS,
  PHOTO_SIZE,
  checkPickedFile,
} from "@/lib/profile-photo";
import { removeProfilePhoto, saveProfilePhoto } from "./actions";

/**
 * The profile photo on My profile, with a pencil button on its corner. The
 * pencil opens a small pop-up: Add photo (Edit photo once there is one),
 * Remove photo, and the file types allowed. The picture is cropped to a
 * square and shrunk in the browser before it is uploaded.
 */
export function PhotoEditor({
  name,
  photoUrl,
}: {
  name: string;
  /** null when the person has no photo yet: their initials show */
  photoUrl: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const wrapper = useRef<HTMLDivElement>(null);
  const pencil = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const hintId = useId();

  // Close with Escape or a click outside, and give focus back to the pencil
  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        pencil.current?.focus();
      }
    }
    function onPointer(event: PointerEvent) {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  function pickFile() {
    setError(null);
    fileInput.current?.click();
  }

  function onFileChosen(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Let the same file be picked again later
    event.target.value = "";
    if (!file) return;
    const problem = checkPickedFile(file);
    if (problem) {
      setError(problem);
      return;
    }
    startSaving(async () => {
      try {
        const square = await shrinkToSquare(file);
        const form = new FormData();
        form.append("photo", square, "photo.jpg");
        const result = await saveProfilePhoto(form);
        if (result.ok) {
          setOpen(false);
          pencil.current?.focus();
          showToast({ text: "Profile photo updated" });
        } else {
          setError(result.error);
        }
      } catch {
        setError(PHOTO_ERRORS.unreadable);
      }
    });
  }

  function remove() {
    setError(null);
    startSaving(async () => {
      const result = await removeProfilePhoto();
      if (result.ok) {
        setOpen(false);
        pencil.current?.focus();
        showToast({ text: "Profile photo removed" });
      } else {
        setError(result.error);
      }
    });
  }

  return (
    <div ref={wrapper} className="relative size-24 flex-none">
      {photoUrl ? (
        // A plain <img>: the photo comes from our own route, already small
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={photoUrl}
          alt={`Profile photo of ${name}`}
          width={96}
          height={96}
          className="size-24 rounded-full object-cover"
        />
      ) : (
        <span
          aria-hidden="true"
          className="bg-ink text-background flex size-24 items-center justify-center rounded-full text-[30px] font-semibold tracking-[0.02em]"
        >
          {getInitials(name)}
        </span>
      )}

      <button
        ref={pencil}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Edit profile photo"
        onClick={() => {
          setError(null);
          setOpen(!open);
        }}
        className="focus-ring bg-brand-strong border-surface absolute -right-0.5 -bottom-0.5 grid size-9 place-items-center rounded-full border-2 text-white shadow-[0_4px_12px_rgba(233,29,39,.3)]"
      >
        <svg
          aria-hidden="true"
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" />
          <path d="M13.5 6.5l4 4" />
        </svg>
      </button>

      <input
        ref={fileInput}
        type="file"
        accept="image/jpeg,image/png"
        onChange={onFileChosen}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
      />

      {open && (
        <div
          role="dialog"
          aria-labelledby={titleId}
          aria-describedby={hintId}
          className="popover-surface motion-safe:animate-popover-in absolute top-[calc(100%+12px)] left-0 z-50 w-[260px] origin-top-left rounded-[18px] p-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <p id={titleId} className="text-ink m-0 text-sm font-semibold">
              Profile photo
            </p>
            <button
              type="button"
              aria-label="Close"
              onClick={() => {
                setOpen(false);
                pencil.current?.focus();
              }}
              className="focus-ring bg-ink/7 text-ink grid size-8 place-items-center rounded-full text-base leading-none"
            >
              ×
            </button>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={pickFile}
            className="focus-ring bg-ink text-background mt-3 min-h-11 w-full rounded-full text-[13px] font-semibold disabled:opacity-60"
          >
            {saving ? "Saving…" : photoUrl ? "Edit photo" : "Add photo"}
          </button>
          {photoUrl && (
            <button
              type="button"
              disabled={saving}
              onClick={remove}
              className="focus-ring border-ink/18 text-danger mt-2 min-h-11 w-full rounded-full border text-[13px] disabled:opacity-60"
            >
              Remove photo
            </button>
          )}
          <p id={hintId} className="text-sub m-0 mt-2.5 text-center text-[11.5px]">
            JPG or PNG, up to 2 MB
          </p>
          {error && (
            <p role="alert" className="text-danger m-0 mt-2 text-center text-xs">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Crops the middle square of the picture and shrinks it to a JPEG */
async function shrinkToSquare(file: File): Promise<Blob> {
  const image = await createImageBitmap(file);
  try {
    const side = Math.min(image.width, image.height);
    const canvas = document.createElement("canvas");
    canvas.width = PHOTO_SIZE;
    canvas.height = PHOTO_SIZE;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas");
    // A white background, so a see-through PNG doesn't turn black
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
    context.drawImage(
      image,
      (image.width - side) / 2,
      (image.height - side) / 2,
      side,
      side,
      0,
      0,
      PHOTO_SIZE,
      PHOTO_SIZE,
    );
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("No picture"))),
        "image/jpeg",
        0.85,
      );
    });
  } finally {
    image.close();
  }
}
