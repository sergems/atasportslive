import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  numeric,
  timestamp,
  pgEnum,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

// ── Enums ─────────────────────────────────────────────────────────────────────

export const tournamentFormatEnum = pgEnum("tournament_format", [
  "single",
  "double",
  "double_to_single",
  "round_robin",
  "group_knockout",
]);

export const tournamentSeedByEnum = pgEnum("tournament_seed_by", ["random", "ranking"]);

export const tournamentStatusEnum = pgEnum("tournament_status", [
  "draft",
  "open",
  "closed",
  "in_progress",
  "completed",
]);

export const registrationStatusEnum = pgEnum("registration_status", [
  "pending",
  "paid",
  "checked_in",
  "eliminated",
  "winner",
  "disqualified",
]);

// Named with a prefix so it does not clash with the wallet `payment_method`
// enum (which holds mobile-money/bank providers rather than entry methods).
export const tournamentPaymentMethodEnum = pgEnum("tournament_payment_method", [
  "wallet",
  "manual",
  "pawapay",
  "pesapal",
]);

export const matchBracketEnum = pgEnum("tournament_match_bracket", [
  "winners",
  "losers",
  "group",
  "final",
]);

export const matchStatusEnum = pgEnum("tournament_match_status", [
  "pending",
  "live",
  "completed",
  "walkover",
]);

export const nextSlotEnum = pgEnum("tournament_next_slot", ["a", "b"]);

// ── Tables ────────────────────────────────────────────────────────────────────

export const tournamentsTable = pgTable("tournaments", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  sport: text("sport").notNull().default("pool"),
  format: tournamentFormatEnum("format").notNull().default("single"),
  entryFee: numeric("entry_fee", { precision: 12, scale: 2 }).notNull().default("0"),
  maxPlayers: integer("max_players").notNull().default(16),
  startDate: timestamp("start_date", { withTimezone: true }).notNull(),
  endDate: timestamp("end_date", { withTimezone: true }).notNull(),
  venue: text("venue"),
  categories: text("categories"),
  description: text("description"),
  terms: text("terms"),
  prize: numeric("prize", { precision: 12, scale: 2 }).notNull().default("0"),
  prizeBreakdown: text("prize_breakdown"),
  raceTo: integer("race_to"),
  tableCount: integer("table_count").notNull().default(1),
  defaultMatchMinutes: integer("default_match_minutes").notNull().default(30),
  roundDurations: text("round_durations"),
  seedBy: tournamentSeedByEnum("seed_by").notNull().default("random"),
  status: tournamentStatusEnum("status").notNull().default("draft"),
  publicVisible: boolean("public_visible").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const tournamentRegistrationsTable = pgTable("tournament_registrations", {
  id: serial("id").primaryKey(),
  tournamentId: integer("tournament_id").notNull().references(() => tournamentsTable.id),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  // Generated only once payment is confirmed; globally unique per year.
  participantId: text("participant_id").unique(),
  status: registrationStatusEnum("status").notNull().default("pending"),
  paymentMethod: tournamentPaymentMethodEnum("payment_method"),
  paymentReference: text("payment_reference"),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull().default("0"),
  acceptedTerms: boolean("accepted_terms").notNull().default(false),
  displayName: text("display_name"),
  category: text("category"),
  photoUrl: text("photo_url"),
  seed: integer("seed"),
  groupLabel: text("group_label"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const tournamentMatchesTable = pgTable("tournament_matches", {
  id: serial("id").primaryKey(),
  tournamentId: integer("tournament_id").notNull().references(() => tournamentsTable.id),
  round: integer("round").notNull(),
  roundLabel: text("round_label").notNull(),
  bracket: matchBracketEnum("bracket").notNull().default("winners"),
  matchNumber: integer("match_number").notNull(),
  // Nullable so future-round "TBD" slots can be filled as winners are confirmed.
  playerAId: integer("player_a_id").references(() => tournamentRegistrationsTable.id),
  playerBId: integer("player_b_id").references(() => tournamentRegistrationsTable.id), // null = bye / TBD
  winnerId: integer("winner_id").references(() => tournamentRegistrationsTable.id),
  status: matchStatusEnum("status").notNull().default("pending"),
  scoreA: integer("score_a"),
  scoreB: integer("score_b"),
  raceTo: integer("race_to"),
  // Kept as text so admins may use either a number ("3") or a label ("Table A").
  tableNo: text("table_no"),
  umpireId: integer("umpire_id").references(() => usersTable.id),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  nextMatchId: integer("next_match_id").references((): AnyPgColumn => tournamentMatchesTable.id),
  nextSlot: nextSlotEnum("next_slot"),
  // Loser destination for double elimination (first loss drops a player here).
  loserNextMatchId: integer("loser_next_match_id").references((): AnyPgColumn => tournamentMatchesTable.id),
  loserNextSlot: nextSlotEnum("loser_next_slot"),
  groupLabel: text("group_label"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const tournamentChatsTable = pgTable("tournament_chats", {
  id: serial("id").primaryKey(),
  tournamentId: integer("tournament_id").notNull().references(() => tournamentsTable.id),
  matchId: integer("match_id").references(() => tournamentMatchesTable.id),
  groupLabel: text("group_label"),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const tournamentChatMessagesTable = pgTable("tournament_chat_messages", {
  id: serial("id").primaryKey(),
  chatId: integer("chat_id").notNull().references(() => tournamentChatsTable.id),
  // null = system message
  userId: integer("user_id").references(() => usersTable.id),
  message: text("message").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ── Insert schemas + row types ────────────────────────────────────────────────

export const insertTournamentSchema = createInsertSchema(tournamentsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertTournament = z.infer<typeof insertTournamentSchema>;
export type Tournament = typeof tournamentsTable.$inferSelect;

export const insertTournamentRegistrationSchema = createInsertSchema(tournamentRegistrationsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertTournamentRegistration = z.infer<typeof insertTournamentRegistrationSchema>;
export type TournamentRegistration = typeof tournamentRegistrationsTable.$inferSelect;

export const insertTournamentMatchSchema = createInsertSchema(tournamentMatchesTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertTournamentMatch = z.infer<typeof insertTournamentMatchSchema>;
export type TournamentMatch = typeof tournamentMatchesTable.$inferSelect;

export const insertTournamentChatSchema = createInsertSchema(tournamentChatsTable).omit({ id: true, createdAt: true });
export type InsertTournamentChat = z.infer<typeof insertTournamentChatSchema>;
export type TournamentChat = typeof tournamentChatsTable.$inferSelect;

export const insertTournamentChatMessageSchema = createInsertSchema(tournamentChatMessagesTable).omit({ id: true, createdAt: true });
export type InsertTournamentChatMessage = z.infer<typeof insertTournamentChatMessageSchema>;
export type TournamentChatMessage = typeof tournamentChatMessagesTable.$inferSelect;
