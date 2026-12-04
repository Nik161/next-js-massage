import type { BookingResponse, User } from "@/app/lib/definitions";

type UserWithRole = Pick<User, "role"> | null | undefined;

export function isAdmin(user: UserWithRole) {
  return user?.role === "admin";
}

// Admins may edit or delete any booking; a user only their own, and only
// until it is completed.
export function canEditBooking(
  user: Pick<User, "id" | "role"> | null | undefined,
  booking: Pick<BookingResponse, "user_id" | "status">,
) {
  if (!user) return false;
  if (isAdmin(user)) return true;
  return booking.user_id === user.id && booking.status !== "completed";
}

// Admins see every booking, everyone else only their own.
// Returns the owner to filter by, or null for no filter.
export function bookingsOwnerFilter(user: Pick<User, "id" | "role">) {
  return isAdmin(user) ? null : user.id;
}
