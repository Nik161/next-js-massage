import { describe, expect, it } from "vitest";
import {
  bookingsOwnerFilter,
  canEditBooking,
  isAdmin,
} from "@/app/lib/permissions";

describe("permissions", () => {
  it("recognises admins", () => {
    expect(isAdmin({ role: "admin" })).toBe(true);
    expect(isAdmin({ role: "user" })).toBe(false);
    expect(isAdmin(undefined)).toBe(false);
    expect(isAdmin(null)).toBe(false);
  });

  it("lets admins edit any booking, whatever its status", () => {
    const admin = { id: "a-1", role: "admin" } as const;
    expect(canEditBooking(admin, { user_id: "u-1", status: "booked" })).toBe(
      true,
    );
    expect(canEditBooking(admin, { user_id: "u-1", status: "completed" })).toBe(
      true,
    );
  });

  it("lets users edit their own bookings until completed", () => {
    const user = { id: "u-1", role: "user" } as const;
    expect(canEditBooking(user, { user_id: "u-1", status: "booked" })).toBe(
      true,
    );
    expect(canEditBooking(user, { user_id: "u-1", status: "confirmed" })).toBe(
      true,
    );
    expect(canEditBooking(user, { user_id: "u-1", status: "completed" })).toBe(
      false,
    );
    expect(canEditBooking(user, { user_id: "u-2", status: "booked" })).toBe(
      false,
    );
  });

  it("lets nobody edit when signed out", () => {
    expect(
      canEditBooking(undefined, { user_id: "u-1", status: "booked" }),
    ).toBe(false);
  });

  it("limits regular users to their own bookings", () => {
    expect(bookingsOwnerFilter({ id: "u-1", role: "user" })).toBe("u-1");
    expect(bookingsOwnerFilter({ id: "a-1", role: "admin" })).toBeNull();
  });
});
