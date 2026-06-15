/**
 * remindersSlice.ts — Store de recordatorios (Avance 2)
 *
 * CAMBIOS RESPECTO AL ORIGINAL:
 * ─ Tipo Reminder ahora refleja el esquema de 9 tablas:
 *     · priority es 1|2|3 (no "high"|"medium"|"low")
 *     · reminderType usa "schedule" (no "datetime")
 *     · locations[] y schedules[] como arrays relacionales
 *     · triggerHistory[] lee desde activation_history (tabla separada)
 * ─ fromDb() reconstruye el objeto desde el JOIN enriquecido
 * ─ Thunks usan supabase.rpc() para insertar vía stored procedure
 *   y supabase.from() para leer con relaciones anidadas
 * ─ markTriggered inserta en activation_history (no actualiza reminder)
 * ─ "datetime" → "schedule" en todo el código
 */

import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { STORAGE_KEYS } from "../storage/keys";
import { supabase, DbReminderFull, DbActivationHistory } from "../services/supabase";
import { AppDispatch, RootState } from "./index";

// ============ TIPOS ============

export type ReminderPriority = 1 | 2 | 3;   // 1=baja 2=media 3=alta
export type ReminderType = "location" | "schedule" | "both";
export type TriggerSource = "location" | "schedule";

export type ReminderLocation = {
  locationId:   number;
  name:         string;
  latitude:     number;
  longitude:    number;
  radiusMeters: number;           // custom_radius si existe, si no el de locations
  address?:     string;
};

export type ReminderSchedule = {
  scheduleId:  number;
  timeStart:   string;            // "HH:MM"
  timeEnd?:    string;
  daysOfWeek?: number[];
  recurrence:  "daily" | "weekly" | "monthly" | "once";
  activeFrom?: string;
  activeUntil?: string;
};

export type TriggerRecord = {
  historyId:     number;
  triggeredAt:   string;
  type:          TriggerSource;
  latitudeSnap?: number;
  longitudeSnap?: number;
  acknowledged:  boolean;
};

export type Reminder = {
  id:            string;          // reminder_id (UUID)
  title:         string;
  description?:  string;
  triggerType:   ReminderType;
  reminderType?: "location" | "datetime" | "both";
  isActive:      boolean;
  isEnabled?:    boolean;
  isCompleted?:  boolean;
  note?:         string;
  latitude?:     number;
  longitude?:    number;
  radiusMeters?: number;
  scheduledDate?: string;
  scheduledTime?: string;
  lastTriggeredAt?: string;
  priority:      ReminderPriority;
  categoryId?:   number;
  createdAt:     string;
  updatedAt:     string;
  // Relaciones expandidas
  locations:     ReminderLocation[];
  schedules:     ReminderSchedule[];
  triggerHistory: TriggerRecord[];
  tags:          string[];        // nombres de etiquetas
};

export type AddReminderParams = {
  title: string;
  description?: string;
  triggerType: ReminderType;
  priority: ReminderPriority;
  categoryId?: number;
  locationId?: number;
  customRadius?: number;
  timeStart?: string;
  recurrence?: "daily" | "weekly" | "monthly" | "once";
  daysOfWeek?: number[];
};

type RemindersState = {
  reminders: Reminder[];
  isLoading: boolean;
};

// ============ HELPERS DE CONVERSIÓN ============

/** Convierte el objeto enriquecido de Supabase al tipo Reminder de la app */
const fromDb = (db: DbReminderFull): Reminder => {
  const locations = (db.locations || []).map((rl) => ({
    locationId:   rl.location.location_id,
    name:         rl.location.name,
    latitude:     rl.location.latitude,
    longitude:    rl.location.longitude,
    radiusMeters: rl.custom_radius ?? rl.location.radius_meters,
    address:      rl.location.address || undefined,
  }));

  const schedules = (db.schedules || []).map((s) => ({
    scheduleId:  s.schedule_id,
    timeStart:   s.time_start,
    timeEnd:     s.time_end || undefined,
    daysOfWeek:  s.days_of_week || undefined,
    recurrence:  s.recurrence,
    activeFrom:  s.active_from || undefined,
    activeUntil: s.active_until || undefined,
  }));

  const latestHistory = [...(db.history || [])]
    .sort((a, b) =>
      new Date(b.triggered_at).getTime() - new Date(a.triggered_at).getTime()
    )[0];

  const firstLocation = locations[0];
  const firstSchedule = schedules[0];

  return {
    id:          db.reminder_id,
    title:       db.title,
    description: db.description || undefined,
    triggerType: db.trigger_type,
    reminderType:
      db.trigger_type === "schedule" ? "datetime" : db.trigger_type,
    isActive:    db.is_active,
    isEnabled:   db.is_active,
    isCompleted: false,
    note:        db.description || undefined,
    latitude:    firstLocation?.latitude,
    longitude:   firstLocation?.longitude,
    radiusMeters:firstLocation?.radiusMeters,
    scheduledDate: firstSchedule?.activeFrom || undefined,
    scheduledTime: firstSchedule?.timeStart || undefined,
    lastTriggeredAt: latestHistory?.triggered_at || undefined,
    priority:    db.priority,
    categoryId:  db.category_id || undefined,
    createdAt:   db.created_at,
    updatedAt:   db.updated_at,

    locations,
    schedules,
    triggerHistory: (db.history || []).map((h) => ({
      historyId:     h.history_id,
      triggeredAt:   h.triggered_at,
      type:          h.trigger_source,
      latitudeSnap:  h.latitude_snap || undefined,
      longitudeSnap: h.longitude_snap || undefined,
      acknowledged:  h.acknowledged,
    })),

    tags: (db.tags || []).map((rt) => rt.tag.name),
  };
};

// ============ ESTADO INICIAL ============

const initialState: RemindersState = {
  reminders: [],
  isLoading: true,
};

// ============ SLICE ============

const remindersSlice = createSlice({
  name: "reminders",
  initialState,
  reducers: {
    setReminders: (state, action: PayloadAction<Reminder[]>) => {
      state.reminders = action.payload;
      state.isLoading = false;
    },
    setLoading: (state, action: PayloadAction<boolean>) => {
      state.isLoading = action.payload;
    },
    addReminderSync: (state, action: PayloadAction<Reminder>) => {
      state.reminders = [action.payload, ...state.reminders];
    },
    updateReminderSync: (
      state,
      action: PayloadAction<{ id: string; updates: Partial<Reminder> }>
    ) => {
      const idx = state.reminders.findIndex(
        (r) => r.id === action.payload.id
      );
      if (idx !== -1) {
        state.reminders[idx] = {
          ...state.reminders[idx],
          ...action.payload.updates,
        };
      }
    },
    deleteReminderSync: (state, action: PayloadAction<string>) => {
      state.reminders = state.reminders.filter(
        (r) => r.id !== action.payload
      );
    },
    deleteAllRemindersSync: (state) => {
      state.reminders = [];
    },
    toggleActiveSync: (state, action: PayloadAction<string>) => {
      const idx = state.reminders.findIndex((r) => r.id === action.payload);
      if (idx !== -1) {
        state.reminders[idx].isActive = !state.reminders[idx].isActive;
      }
    },
    markTriggeredSync: (
      state,
      action: PayloadAction<{
        id: string;
        historyId: number;
        type: TriggerSource;
        lat?: number;
        lng?: number;
      }>
    ) => {
      const idx = state.reminders.findIndex(
        (r) => r.id === action.payload.id
      );
      if (idx !== -1) {
        state.reminders[idx].triggerHistory.unshift({
          historyId:     action.payload.historyId,
          triggeredAt:   new Date().toISOString(),
          type:          action.payload.type,
          latitudeSnap:  action.payload.lat,
          longitudeSnap: action.payload.lng,
          acknowledged:  false,
        });
      }
    },
  },
});

export const {
  setReminders,
  setLoading,
  addReminderSync,
  updateReminderSync,
  deleteReminderSync,
  deleteAllRemindersSync,
  toggleActiveSync,
  markTriggeredSync,
} = remindersSlice.actions;

// ============ HELPER: caché local ============

const persistLocal = async (getState: () => RootState) => {
  const { reminders } = getState().reminders;
  await AsyncStorage.setItem(
    STORAGE_KEYS.REMINDERS,
    JSON.stringify(reminders)
  );
};

// ============ THUNKS ============

/**
 * Carga recordatorios desde Supabase con todas las relaciones expandidas.
 * Usa .select() con notación anidada de Supabase para evitar N+1.
 * Fallback a AsyncStorage si no hay conexión.
 */
export const loadReminders =
  () => async (dispatch: AppDispatch, getState: () => RootState) => {
    try {
      const user = getState().auth.user;
      if (!user) {
        dispatch(setLoading(false));
        return;
      }

      const { data, error } = await supabase
        .from("reminders")
        .select(`
          *,
          locations:reminder_locations (
            rl_id,
            custom_radius,
            location:locations (*)
          ),
          schedules:reminder_schedules (*),
          history:activation_history (
            history_id,
            trigger_source,
            triggered_at,
            latitude_snap,
            longitude_snap,
            acknowledged,
            acknowledged_at
          ),
          tags:reminder_tags (
            rt_id,
            tag:tags (*)
          )
        `)
        .eq("user_id", user.id)
        .order("created_at", { ascending: false });

      if (!error && data) {
        const reminders = (data as unknown as DbReminderFull[]).map(fromDb);
        dispatch(setReminders(reminders));
        await AsyncStorage.setItem(
          STORAGE_KEYS.REMINDERS,
          JSON.stringify(reminders)
        );
        return;
      }

      // Fallback local
      const raw = await AsyncStorage.getItem(STORAGE_KEYS.REMINDERS);
      if (raw) {
        dispatch(setReminders(JSON.parse(raw)));
      } else {
        dispatch(setLoading(false));
      }
    } catch {
      const raw = await AsyncStorage.getItem(STORAGE_KEYS.REMINDERS);
      if (raw) {
        dispatch(setReminders(JSON.parse(raw)));
      } else {
        dispatch(setLoading(false));
      }
    }
  };

/**
 * Crea un recordatorio completo usando el stored procedure sp_crear_recordatorio.
 * El SP maneja la transacción: inserta en reminders + reminder_locations + reminder_schedules.
 */
export const addReminder =
  (params: {
    title: string;
    description?: string;
    triggerType: ReminderType;
    priority: ReminderPriority;
    categoryId?: number;
    // Ubicación (si aplica)
    locationId?: number;
    customRadius?: number;
    // Horario (si aplica)
    timeStart?: string;
    recurrence?: "daily" | "weekly" | "monthly" | "once";
    daysOfWeek?: number[];
  }) =>
  async (
    dispatch: AppDispatch,
    getState: () => RootState
  ): Promise<string | null> => {
    const user = getState().auth.user;
    if (!user) return null;

    try {
      // Llamar al stored procedure para crear atomicamente
      const { data, error } = await supabase.rpc("sp_crear_recordatorio", {
        p_user_id:       user.id,
        p_title:         params.title,
        p_description:   params.description || null,
        p_trigger_type:  params.triggerType,
        p_priority:      params.priority,
        p_category_id:   params.categoryId || null,
        p_location_id:   params.locationId || null,
        p_custom_radius: params.customRadius || null,
        p_time_start:    params.timeStart || null,
        p_recurrence:    params.recurrence || "daily",
        p_days_of_week:  params.daysOfWeek || null,
      });

      if (error) {
        console.error("Error creando recordatorio:", error.message);
        return null;
      }

      // Recargar lista completa desde Supabase para tener el objeto con relaciones
      await dispatch(loadReminders());
      return (data as any)?.o_reminder_id || null;

    } catch (err) {
      console.error("Excepción addReminder:", err);
      return null;
    }
  };

/**
 * Actualiza campos básicos de un recordatorio (título, descripción, prioridad, etc.)
 * Las relaciones (locations, schedules) se actualizan por separado si cambian.
 */
export const updateReminder =
  (id: string, updates: Partial<Pick<Reminder, "title" | "description" | "triggerType" | "priority" | "isActive" | "categoryId">>) =>
  async (dispatch: AppDispatch, getState: () => RootState) => {
    // Actualizar estado local inmediatamente (optimistic update)
    dispatch(updateReminderSync({ id, updates }));
    await persistLocal(getState);

    // Construir el objeto de actualización con nombres de columna de BD
    const dbUpdate: Record<string, any> = {};
    if (updates.title       !== undefined) dbUpdate.title        = updates.title;
    if (updates.description !== undefined) dbUpdate.description  = updates.description;
    if (updates.triggerType !== undefined) dbUpdate.trigger_type = updates.triggerType;
    if (updates.priority    !== undefined) dbUpdate.priority     = updates.priority;
    if (updates.isActive    !== undefined) dbUpdate.is_active    = updates.isActive;
    if (updates.categoryId  !== undefined) dbUpdate.category_id  = updates.categoryId;

    const { error } = await supabase
      .from("reminders")
      .update(dbUpdate)
      .eq("reminder_id", id);

    if (error) {
      console.error("Error actualizando recordatorio:", error.message);
    }
  };

/** Elimina un recordatorio (CASCADE en BD elimina locations, schedules e history) */
export const deleteReminder =
  (id: string) =>
  async (dispatch: AppDispatch, getState: () => RootState) => {
    dispatch(deleteReminderSync(id));
    await persistLocal(getState);

    const { error } = await supabase
      .from("reminders")
      .delete()
      .eq("reminder_id", id);

    if (error) {
      console.error("Error eliminando recordatorio:", error.message);
    }
  };

/** Elimina todos los recordatorios del usuario */
export const deleteAllReminders =
  () => async (dispatch: AppDispatch, getState: () => RootState) => {
    const user = getState().auth.user;
    dispatch(deleteAllRemindersSync());
    await persistLocal(getState);

    if (user) {
      await supabase
        .from("reminders")
        .delete()
        .eq("user_id", user.id);
    }
  };

/** Activa o desactiva un recordatorio (toggle is_active) */
export const toggleReminder =
  (id: string) =>
  async (dispatch: AppDispatch, getState: () => RootState) => {
    dispatch(toggleActiveSync(id));
    await persistLocal(getState);

    const reminder = getState().reminders.reminders.find((r) => r.id === id);
    if (reminder) {
      await supabase
        .from("reminders")
        .update({ is_active: reminder.isActive })
        .eq("reminder_id", id);
    }
  };

/**
 * Registra una activación usando el stored procedure sp_registrar_activacion.
 * Inserta en activation_history y actualiza el estado local.
 * IMPORTANTE: el tipo ahora es "location" | "schedule" (no "datetime")
 */
export const markTriggered =
  (
    id: string,
    type: TriggerSource,
    lat?: number,
    lng?: number
  ) =>
  async (dispatch: AppDispatch, getState: () => RootState) => {
    try {
      const { data, error } = await supabase.rpc("sp_registrar_activacion", {
        p_reminder_id:    id,
        p_trigger_source: type,
        p_latitude:       lat  || null,
        p_longitude:      lng  || null,
      });

      if (error) {
        console.error("Error registrando activación:", error.message);
        return;
      }

      const historyId: number = (data as any)?.o_history_id ?? Date.now();

      dispatch(
        markTriggeredSync({ id, historyId, type, lat, lng })
      );
      await persistLocal(getState);
    } catch (err) {
      console.error("Excepción markTriggered:", err);
    }
  };

// ============ SELECTORES ============

export const selectReminders = (state: RootState) =>
  state.reminders.reminders;

export const selectRemindersLoading = (state: RootState) =>
  state.reminders.isLoading;

/** Estadísticas del dashboard */
export const selectStats = (state: RootState) => {
  const reminders = state.reminders.reminders;
  return {
    total:     reminders.length,
    active:    reminders.filter((r) => r.isActive).length,
    completed: reminders.filter((r) => !r.isActive).length,
    byPriority: {
      high:   reminders.filter((r) => r.priority === 3).length,
      medium: reminders.filter((r) => r.priority === 2).length,
      low:    reminders.filter((r) => r.priority === 1).length,
    },
  };
};

/** Recordatorios con más activaciones */
export const selectTopTriggered =
  (limit = 5) =>
  (state: RootState) => {
    return [...state.reminders.reminders]
      .filter((r) => r.triggerHistory.length > 0)
      .sort((a, b) => b.triggerHistory.length - a.triggerHistory.length)
      .slice(0, limit);
  };

/** Próximos recordatorios por horario */
export const selectUpcoming =
  (limit = 5) =>
  (state: RootState) => {
    const now = new Date();
    const todayDay = now.getDay() === 0 ? 7 : now.getDay(); // 1=Lun..7=Dom
    const nowTime = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

    return state.reminders.reminders
      .filter((r) => {
        if (!r.isActive) return false;
        if (r.triggerType === "location") return false;
        return r.schedules.some((s) => {
          if (!s.daysOfWeek || s.daysOfWeek.includes(todayDay)) {
            return s.timeStart >= nowTime;
          }
          return false;
        });
      })
      .slice(0, limit);
  };

export default remindersSlice.reducer;