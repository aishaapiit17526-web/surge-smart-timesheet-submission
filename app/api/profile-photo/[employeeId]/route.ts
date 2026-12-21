import { NextResponse, type NextRequest } from "next/server";
import { getCurrentEmployee } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

/*
 * GET /api/profile-photo/<employeeId>: a person's profile photo, for people
 * signed in to the app (colleagues' photos show next to their names). The
 * page links it with ?v=<time it changed>, so the browser may keep it.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ employeeId: string }> },
) {
  const viewer = await getCurrentEmployee();
  if (!viewer) return new NextResponse(null, { status: 401 });

  const { employeeId } = await params;
  if (employeeId.length > 64) return new NextResponse(null, { status: 404 });

  const photo = await prisma.employeePhoto.findUnique({
    where: { employeeId },
    select: { data: true, mimeType: true },
  });
  if (!photo) return new NextResponse(null, { status: 404 });

  return new NextResponse(Buffer.from(photo.data), {
    headers: {
      "Content-Type": photo.mimeType,
      // Only this browser keeps it; a changed photo has a new ?v= address
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": "inline",
    },
  });
}
