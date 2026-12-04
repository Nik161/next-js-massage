import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import CreateOrEditBookingForm from "@/app/ui/booking/create_or_edit_form";
import { fetchBookingById } from "@/app/lib/data/bookings";
import { getMassageTypes } from "@/app/lib/data/massage_types";
import { getTherapists } from "@/app/lib/data/therapists";
import { requireCurrentUser } from "@/app/lib/session";
import { bookingsOwnerFilter, canEditBooking } from "@/app/lib/permissions";

export const metadata: Metadata = {
  title: "Edit Massage Reservation",
};

export default async function Page(props: PageProps<"/bookings/[id]/edit">) {
  const { id } = await props.params;
  const user = await requireCurrentUser();
  // A malformed id can't match any row, and Postgres would reject it as a uuid.
  if (!z.uuid().safeParse(id).success) notFound();

  // Someone else's booking is a 404 for regular users.
  const [booking, therapists, massageTypes] = await Promise.all([
    fetchBookingById(id, bookingsOwnerFilter(user)),
    getTherapists(),
    getMassageTypes(),
  ]);
  if (!booking) notFound();
  // Completed bookings are locked for regular users.
  if (!canEditBooking(user, booking)) redirect("/bookings");

  return (
    <div className="relative z-10 mx-auto -mt-12 w-full max-w-6xl px-4 pb-16">
      <CreateOrEditBookingForm
        booking={booking}
        therapists={therapists}
        massageTypes={massageTypes}
      />
    </div>
  );
}
