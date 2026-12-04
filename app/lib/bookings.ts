import postgres from "postgres";
import { z } from "zod";
import { sql } from "@/app/lib/db";
import { ApiError } from "@/app/lib/api/http";
import { isSlotAvailable } from "@/app/lib/data/availability";
import { massageTypeExists } from "@/app/lib/data/massage_types";
import {
  salonNow,
  toBookingDateTime,
  toSlotTime,
} from "@/app/lib/booking_time";
import { chargeMinutes } from "@/app/lib/balance";
import { MASSAGE_DURATIONS } from "@/app/constants/massage_durations";
import {
  type BookingEmailData,
  sendBookingCompletedEmailToClient,
  sendBookingCompletedEmailToTherapist,
  sendBookingConfirmedEmailToClient,
  sendBookingConfirmedEmailToTherapist,
  sendBookingCreatedEmailToClient,
  sendBookingDeletedEmailToClient,
  sendBookingDeletedEmailToTherapist,
  sendBookingEmailToTherapist,
  sendBookingUpdatedEmailToClient,
  sendBookingUpdatedEmailToTherapist,
} from "@/app/lib/email/booking_email";
import type { BookingStatus, ManualBookingStatus } from "@/app/lib/definitions";

export const SLOT_TAKEN_MESSAGE = "Это время уже занято, выберите другое.";

// Postgres error code for a violated exclusion constraint (bookings_no_overlap)
const EXCLUSION_VIOLATION = "23P01";

export const BookingInputSchema = z.object({
  massage_type: z
    .string({ message: "Please select a massage type." })
    .min(1, { message: "Please select a massage type." })
    .max(100, { message: "Please select a massage type." }),
  duration: z.coerce
    .number({ message: "Please enter a valid number." })
    .refine((value) => MASSAGE_DURATIONS.includes(value), {
      message: "Please select a valid duration.",
    }),
  date: z.iso.date({ message: "Please select a date." }),
  time: z
    .string({ message: "Please select a time." })
    .regex(/^\d{2}:\d{2}$/, { message: "Please select a time." }),
  therapist_id: z.uuid({ message: "Please select a therapist." }),
});

export type BookingInput = z.infer<typeof BookingInputSchema>;

export const BookingStatusInputSchema = z.object({
  status: z.enum(["confirmed", "completed"] satisfies ManualBookingStatus[]),
});

function getBookingInterval({ date, time, duration }: BookingInput) {
  const startsAt = toBookingDateTime(date, time);
  const endsAt = new Date(startsAt.getTime() + duration * 60_000);
  return { startsAt, endsAt };
}

// Friendly early check; the bookings_no_overlap constraint is the real guarantee.
async function assertBookable(
  booking: BookingInput,
  excludeBookingId?: string,
) {
  const available = await isSlotAvailable({
    therapistId: booking.therapist_id,
    date: booking.date,
    time: booking.time,
    duration: booking.duration,
    excludeBookingId,
  });
  if (!available) throw new ApiError(409, SLOT_TAKEN_MESSAGE);

  if (!(await massageTypeExists(booking.massage_type))) {
    throw new ApiError(400, "Unknown massage type.", {
      massage_type: ["Please select a massage type."],
    });
  }
}

function isSlotTakenError(error: unknown) {
  return (
    error instanceof postgres.PostgresError &&
    error.code === EXCLUSION_VIOLATION
  );
}

// Turns the overlap constraint into a 409, everything else stays a 500.
async function writeBooking<T>(query: () => Promise<T>) {
  try {
    return await query();
  } catch (error) {
    if (isSlotTakenError(error)) throw new ApiError(409, SLOT_TAKEN_MESSAGE);
    throw error;
  }
}

function assertFound(rows: unknown[]) {
  if (rows.length === 0) throw new ApiError(404, "Booking not found");
}

// What a booking costs and whom, for balance changes
type BalanceRow = {
  user_id: string;
  duration: number;
  status: BookingStatus;
};

// Who and what a booking email is about, read back right after the write.
type BookingPeople = {
  client_name: string;
  client_email: string;
  therapist_name: string | null;
  massage_type_name: string | null;
};

// Selects the rows of the `changed` CTE together with their client, therapist
// and massage type name.
function withPeople() {
  return sql`
    SELECT
      changed.*,
      users.name AS client_name,
      users.email AS client_email,
      therapists.name AS therapist_name,
      massage_types.name AS massage_type_name
    FROM changed
      JOIN users ON users.id = changed.user_id
      LEFT JOIN therapists ON therapists.id = changed.therapist_id
      LEFT JOIN massage_types ON massage_types.id = changed.massage_type
  `;
}

function toEmailData(
  booking: Pick<BookingInput, "massage_type" | "duration" | "date" | "time">,
  people: BookingPeople,
): BookingEmailData {
  return {
    // The stored value is the type's id; the name is what people read.
    type: people.massage_type_name ?? booking.massage_type,
    duration: booking.duration,
    date: booking.date,
    time: booking.time,
    clientName: people.client_name,
    clientEmail: people.client_email,
    therapistName: people.therapist_name,
  };
}

// A booking read back from the database, with the people it concerns
type StoredBookingRow = BookingPeople & {
  massage_type: string;
  duration: number;
  date: Date;
};

function storedToEmailData(row: StoredBookingRow) {
  return toEmailData(
    {
      massage_type: row.massage_type,
      duration: row.duration,
      date: row.date.toISOString().slice(0, 10),
      time: toSlotTime(row.date),
    },
    row,
  );
}

// Emails are a nice-to-have: a failure must not break the booking itself.
async function notify(
  send: (booking: BookingEmailData) => Promise<unknown>,
  booking: BookingEmailData,
) {
  try {
    await send(booking);
  } catch (error) {
    console.error(`Failed to send booking email (${send.name}):`, error);
  }
}

export async function createBooking(userId: string, booking: BookingInput) {
  await assertBookable(booking);

  const { startsAt, endsAt } = getBookingInterval(booking);
  const id = crypto.randomUUID();

  const rows = await writeBooking(() =>
    sql.begin(async (tx) => {
      await chargeMinutes(tx, userId, booking.duration);

      return tx<BookingPeople[]>`
        WITH changed AS (
          INSERT INTO bookings (id, massage_type, duration, status, date, ends_at, is_social, user_id, therapist_id)
          VALUES (
            ${id},
            ${booking.massage_type},
            ${booking.duration},
            ${"booked"},
            ${startsAt},
            ${endsAt},
            ${true},
            ${userId},
            ${booking.therapist_id}
          )
          RETURNING user_id, therapist_id, massage_type
        )
        ${withPeople()}
      `;
    }),
  );

  const emailData = toEmailData(booking, rows[0]);
  await Promise.all([
    notify(sendBookingEmailToTherapist, emailData),
    notify(sendBookingCreatedEmailToClient, emailData),
  ]);
  return id;
}

export async function updateBooking(id: string, booking: BookingInput) {
  await assertBookable(booking, id);

  const { startsAt, endsAt } = getBookingInterval(booking);

  const rows = await writeBooking(() =>
    sql.begin(async (tx) => {
      const previous = await tx<BalanceRow[]>`
        SELECT user_id, duration, status
        FROM bookings
        WHERE id = ${id}
        FOR UPDATE
      `;
      assertFound(previous);

      // Only the difference is charged (or given back) when the program changes.
      const [{ user_id, duration, status }] = previous;
      if (status !== "canceled") {
        await chargeMinutes(tx, user_id, booking.duration - duration);
      }

      return tx<BookingPeople[]>`
        WITH changed AS (
          UPDATE bookings
          SET
            massage_type = ${booking.massage_type},
            duration = ${booking.duration},
            date = ${startsAt},
            ends_at = ${endsAt},
            therapist_id = ${booking.therapist_id}
          WHERE id = ${id}
          RETURNING user_id, therapist_id, massage_type
        )
        ${withPeople()}
      `;
    }),
  );

  const emailData = toEmailData(booking, rows[0]);
  await Promise.all([
    notify(sendBookingUpdatedEmailToTherapist, emailData),
    notify(sendBookingUpdatedEmailToClient, emailData),
  ]);
}

export async function deleteBooking(id: string) {
  const deleted = await sql.begin(async (tx) => {
    const rows = await tx<(BalanceRow & StoredBookingRow)[]>`
      WITH changed AS (
        DELETE FROM bookings
        WHERE id = ${id}
        RETURNING user_id, therapist_id, massage_type, duration, status, date
      )
      ${withPeople()}
    `;
    assertFound(rows);

    // Minutes come back only for a session that has not started yet.
    const [{ user_id, duration, status, date }] = rows;
    if (status !== "canceled" && date > salonNow()) {
      await chargeMinutes(tx, user_id, -duration);
    }
    return rows[0];
  });

  // Removing a session that already took place is just cleanup: nobody needs
  // to hear about it.
  if (deleted.date <= salonNow()) return;

  const emailData = storedToEmailData(deleted);
  await Promise.all([
    notify(sendBookingDeletedEmailToTherapist, emailData),
    notify(sendBookingDeletedEmailToClient, emailData),
  ]);
}

// Who hears about each status change: the admin and the client, always both.
function statusEmails(status: ManualBookingStatus) {
  switch (status) {
    case "confirmed":
      return [
        sendBookingConfirmedEmailToTherapist,
        sendBookingConfirmedEmailToClient,
      ];
    case "completed":
      return [
        sendBookingCompletedEmailToTherapist,
        sendBookingCompletedEmailToClient,
      ];
  }
}

export async function setBookingStatus(
  id: string,
  status: ManualBookingStatus,
) {
  const rows = await sql<StoredBookingRow[]>`
    WITH changed AS (
      UPDATE bookings
      SET status = ${status}
      WHERE id = ${id}
      RETURNING user_id, therapist_id, massage_type, duration, date
    )
    ${withPeople()}
  `;
  assertFound(rows);

  const emailData = storedToEmailData(rows[0]);
  await Promise.all(
    statusEmails(status).map((send) => notify(send, emailData)),
  );
}
