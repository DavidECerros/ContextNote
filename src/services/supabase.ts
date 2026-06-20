/**
 * supabase.ts — Configuración del cliente Supabase
 *
 * ACTUALIZADO PARA AVANCE 2:
 * El esquema pasó de una tabla plana "reminders" a 9 tablas relacionales:
 *   users · categories · reminders · locations · reminder_locations
 *   reminder_schedules · activation_history · tags · reminder_tags
 *
 * Los tipos DbReminder* reflejan exactamente las columnas del script SQL.
 */

import Constants from "expo-constants";
import { createClient } from "@supabase/supabase-js";
import AsyncStorage from "@react-native-async-storage/async-storage";

// ============ CONFIGURACIÓN ============
const SUPABASE_URL = "https://nlpyzsvzcfzwitoremji.supabase.co";
const SUPABASE_ANON_KEY =
  process.env.SUPABASE_ANON_KEY ||
  (Constants.expoConfig?.extra as { SUPABASE_ANON_KEY?: string })?.SUPABASE_ANON_KEY ||
  (Constants.manifest?.extra as { SUPABASE_ANON_KEY?: string })?.SUPABASE_ANON_KEY ||
  "sb_publishable_U6adFme6-3NFUBCIZ-p6ww_FqHzL2vY";

if (!SUPABASE_ANON_KEY) {
  console.warn(
    "Supabase anon key is missing. Set SUPABASE_ANON_KEY in app.json extra or environment variables."
  );
}

// ============ CLIENTE ============
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// TIPOS — espejo exacto de las tablas PostgreSQL
// ─────────────────────────────────────────────────────────────────────────────

/** Tabla: reminders */
export type DbReminder = {
  reminder_id:  string;           // UUID PK
  user_id:      string;           // UUID FK → users
  category_id:  number | null;    // FK → categories (nullable)
  title:        string;
  description:  string | null;
  trigger_type: "location" | "schedule" | "both";
  is_active:    boolean;
  priority:     1 | 2 | 3;       // 1=baja, 2=media, 3=alta
  created_at:   string;
  updated_at:   string;
};

/** Tabla: locations */
export type DbLocation = {
  location_id:   number;
  user_id:       string;
  name:          string;
  latitude:      number;
  longitude:     number;
  radius_meters: number;
  address:       string | null;
  created_at:    string;
};

/** Tabla: reminder_locations (N:M) */
export type DbReminderLocation = {
  rl_id:         number;
  reminder_id:   string;
  location_id:   number;
  custom_radius: number | null;
};

/** Tabla: reminder_schedules */
export type DbReminderSchedule = {
  schedule_id:  number;
  reminder_id:  string;
  time_start:   string;           // formato "HH:MM"
  time_end:     string | null;
  days_of_week: number[] | null;  // [1=Lun..7=Dom], null = todos
  recurrence:   "daily" | "weekly" | "monthly" | "once";
  active_from:  string | null;    // formato "YYYY-MM-DD"
  active_until: string | null;
  created_at:   string;
};

/** Tabla: activation_history */
export type DbActivationHistory = {
  history_id:     number;          // BIGSERIAL
  reminder_id:    string;
  user_id:        string;
  trigger_source: "location" | "schedule";
  triggered_at:   string;
  latitude_snap:  number | null;
  longitude_snap: number | null;
  acknowledged:   boolean;
  acknowledged_at: string | null;
};

/** Tabla: tags */
export type DbTag = {
  tag_id:     number;
  user_id:    string;
  name:       string;
  created_at: string;
};

/** Tabla: reminder_tags (N:M) */
export type DbReminderTag = {
  rt_id:       number;
  reminder_id: string;
  tag_id:      number;
};

// ─────────────────────────────────────────────────────────────────────────────
// TIPO ENRIQUECIDO — recordatorio con sus relaciones expandidas
// Se usa en los thunks al hacer SELECT con JOINs
// ─────────────────────────────────────────────────────────────────────────────
export type DbReminderFull = DbReminder & {
  locations:  (DbReminderLocation & { location: DbLocation })[];
  schedules:  DbReminderSchedule[];
  tags:       (DbReminderTag      & { tag: DbTag })[];
  history:    DbActivationHistory[];
};


