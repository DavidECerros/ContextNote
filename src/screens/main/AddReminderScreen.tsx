/**
 * AddReminderScreen.tsx — Formulario crear / editar recordatorio (Avance 2)
 *
 * CAMBIOS RESPECTO AL ORIGINAL:
 * ─ Prioridad: "high"|"medium"|"low" → 3|2|1 (coincide con BD)
 * ─ Tipo:      "datetime" → "schedule"
 * ─ Al guardar con ubicación: primero inserta/reutiliza en tabla `locations`,
 *   luego vincula via `reminder_locations`
 * ─ Al guardar con horario: inserta en `reminder_schedules`
 * ─ En edición: elimina y re-inserta relaciones para simplificar lógica
 * ─ addReminder() ahora recibe el objeto del nuevo slice
 */

import React, { useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Alert,
  ScrollView,
  TouchableOpacity,
  Platform,
  ActivityIndicator,
} from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import CustomInput from "../../components/CusstomInput";
import CustomButton from "../../components/CustomButton";
import LocationPicker from "../../components/LocationPicker";
import { useReminders } from "../../store/hooks";
import {
  ReminderPriority,
  ReminderType,
  Reminder,
} from "../../store/remindersSlice";
import { supabase } from "../../services/supabase";
import { useSelector } from "react-redux";
import { RootState } from "../../store";
import {
  scheduleNotification,
  ensureNotificationsPermission,
  cancelNotification,
} from "../../utils/notifications";

// ─────────────────────────────────────────────────────────────────────────────
// Constantes de UI
// ─────────────────────────────────────────────────────────────────────────────

const PRIORITY_OPTIONS: {
  value: ReminderPriority;
  label: string;
  color: string;
}[] = [
  { value: 3, label: "Alta",  color: "#E53935" },
  { value: 2, label: "Media", color: "#FB8C00" },
  { value: 1, label: "Baja",  color: "#43A047" },
];

const TYPE_OPTIONS: {
  value: ReminderType;
  label: string;
}[] = [
  { value: "location", label: "Por Ubicación" },
  { value: "schedule", label: "Por Fecha/Hora" },
  { value: "both",     label: "Ambos" },
];

const RECURRENCE_OPTIONS: {
  value: "daily" | "weekly" | "monthly" | "once";
  label: string;
}[] = [
  { value: "once",    label: "Una vez" },
  { value: "daily",   label: "Diario" },
  { value: "weekly",  label: "Semanal" },
  { value: "monthly", label: "Mensual" },
];

const DAY_LABELS = ["L", "M", "X", "J", "V", "S", "D"];

// ─────────────────────────────────────────────────────────────────────────────
// Componente principal
// ─────────────────────────────────────────────────────────────────────────────

export default function AddReminderScreen({ navigation, route }: any) {
  const { addReminder, updateReminder } = useReminders();
  const user = useSelector((s: RootState) => s.auth.user);

  const existingReminder: Reminder | undefined = route.params?.reminder;
  const isEditing = !!existingReminder;

  // ── Estado del formulario ──────────────────────────────────────────────────
  const [title, setTitle]               = useState(existingReminder?.title || "");
  const [description, setDescription]   = useState(existingReminder?.description || "");
  const [priority, setPriority]         = useState<ReminderPriority>(existingReminder?.priority ?? 2);
  const [reminderType, setReminderType] = useState<ReminderType>(existingReminder?.triggerType || "schedule");
  const [saving, setSaving]             = useState(false);

  // Ubicación
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(
    existingReminder?.locations[0]
      ? { lat: existingReminder.locations[0].latitude, lng: existingReminder.locations[0].longitude }
      : null
  );
  const [radius, setRadius] = useState(
    String(existingReminder?.locations[0]?.radiusMeters || 300)
  );
  const [locationName, setLocationName] = useState(
    existingReminder?.locations[0]?.name || "Mi ubicación"
  );

  // Horario
  const [date, setDate] = useState(new Date());
  const [time, setTime] = useState(() => {
    if (existingReminder?.schedules[0]?.timeStart) {
      const [h, m] = existingReminder.schedules[0].timeStart.split(":");
      const t = new Date();
      t.setHours(parseInt(h), parseInt(m));
      return t;
    }
    return new Date();
  });
  const [recurrence, setRecurrence] = useState<"daily"|"weekly"|"monthly"|"once">(
    existingReminder?.schedules[0]?.recurrence || "daily"
  );
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>(
    existingReminder?.schedules[0]?.daysOfWeek || [1, 2, 3, 4, 5]
  );
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);

  // ── Helpers ────────────────────────────────────────────────────────────────

  const toggleDay = (day: number) => {
    setDaysOfWeek((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const formatDate = (d: Date) =>
    d.toLocaleDateString("es-HN", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });

  const formatTime = (t: Date) =>
    t.toLocaleTimeString("es-HN", { hour: "2-digit", minute: "2-digit" });

  // ── Guardar ────────────────────────────────────────────────────────────────

  const onSave = async () => {
    if (!title.trim()) {
      return Alert.alert("Validación", "Escribe un título.");
    }
    if (reminderType !== "schedule" && !coords) {
      return Alert.alert("Ubicación", "Selecciona una ubicación en el mapa.");
    }
    if (reminderType !== "schedule" && Number(radius) < 10) {
      return Alert.alert("Validación", "Radio mínimo: 10 metros.");
    }
    if (!user) return;

    setSaving(true);

    try {
      if (isEditing && existingReminder) {
        // ── Modo edición ──────────────────────────────────────────────────
        await updateReminder(existingReminder.id, {
          title:       title.trim(),
          description: description.trim() || undefined,
          triggerType: reminderType,
          priority,
        });

        // Si tiene ubicación, actualizar la primera location vinculada
        if (reminderType !== "schedule" && coords && existingReminder.locations[0]) {
          await supabase
            .from("locations")
            .update({
              name:          locationName.trim(),
              latitude:      coords.lat,
              longitude:     coords.lng,
              radius_meters: Number(radius),
            })
            .eq("location_id", existingReminder.locations[0].locationId);
        }

        // Si tiene horario, actualizar el primer schedule
        if (reminderType !== "location" && existingReminder.schedules[0]) {
          const timeStart = formatTime(time).slice(0, 5);
          await supabase
            .from("reminder_schedules")
            .update({
              time_start:   timeStart,
              recurrence,
              days_of_week: recurrence === "weekly" ? daysOfWeek : null,
            })
            .eq("schedule_id", existingReminder.schedules[0].scheduleId);
        }

        // Reprogramar notificación si aplica
        if (reminderType !== "location") {
          await cancelNotification(existingReminder.id);
          const hasPermission = await ensureNotificationsPermission();
          if (hasPermission) {
            const dateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
            const timeStr = formatTime(time).slice(0, 5);
            await scheduleNotification(existingReminder.id, "ContextNote", title.trim(), dateStr, timeStr);
          }
        }

      } else {
        // ── Modo crear ────────────────────────────────────────────────────

        // 1. Insertar ubicación en tabla locations si aplica
        let locationId: number | undefined;
        if (reminderType !== "schedule" && coords) {
          const { data: locData, error: locError } = await supabase
            .from("locations")
            .insert({
              user_id:       user.id,
              name:          locationName.trim() || "Mi ubicación",
              latitude:      coords.lat,
              longitude:     coords.lng,
              radius_meters: Number(radius),
            })
            .select("location_id")
            .single();

          if (locError) throw new Error("No se pudo guardar la ubicación: " + locError.message);
          locationId = locData.location_id;
        }

        // 2. Preparar horario si aplica
        const timeStart = reminderType !== "location"
          ? formatTime(time).slice(0, 5)
          : undefined;

        // 3. Llamar al thunk que usa el stored procedure
        const reminderId = await addReminder({
          title:        title.trim(),
          description:  description.trim() || undefined,
          triggerType:  reminderType,
          priority,
          locationId,
          customRadius: locationId ? Number(radius) : undefined,
          timeStart,
          recurrence:   reminderType !== "location" ? recurrence : undefined,
          daysOfWeek:   (reminderType !== "location" && recurrence === "weekly")
                          ? daysOfWeek
                          : undefined,
        });

        // 4. Programar notificación local si tiene horario
        if (reminderId && reminderType !== "location" && timeStart) {
          const hasPermission = await ensureNotificationsPermission();
          if (hasPermission) {
            const dateStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
            await scheduleNotification(reminderId, "ContextNote", title.trim(), dateStr, timeStart);
          }
        }
      }

      navigation.goBack();
    } catch (err: any) {
      Alert.alert("Error", err.message || "No se pudo guardar el recordatorio.");
    } finally {
      setSaving(false);
    }
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <ScrollView style={styles.container} showsVerticalScrollIndicator={false}>
      <Text style={styles.title}>
        {isEditing ? "Editar recordatorio" : "Nuevo recordatorio"}
      </Text>

      {/* Tipo de recordatorio */}
      <Text style={styles.label}>Tipo</Text>
      <View style={styles.typeRow}>
        {TYPE_OPTIONS.map((opt) => (
          <TouchableOpacity
            key={opt.value}
            style={[
              styles.typeButton,
              reminderType === opt.value && styles.typeButtonActive,
            ]}
            onPress={() => setReminderType(opt.value)}
          >
            <Text
              style={[
                styles.typeButtonText,
                reminderType === opt.value && styles.typeButtonTextActive,
              ]}
            >
              {opt.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Título y descripción */}
      <CustomInput
        label="Título"
        value={title}
        onChangeText={setTitle}
        placeholder="Ej: Comprar leche"
        typeInput="text"
      />
      <CustomInput
        label="Descripción (opcional)"
        value={description}
        onChangeText={setDescription}
        placeholder="Detalles..."
        typeInput="text"
      />

      {/* Prioridad */}
      <Text style={styles.label}>Prioridad</Text>
      <View style={styles.priorityRow}>
        {PRIORITY_OPTIONS.map((opt) => (
          <TouchableOpacity
            key={opt.value}
            style={[
              styles.priorityButton,
              { borderColor: opt.color },
              priority === opt.value && { backgroundColor: opt.color },
            ]}
            onPress={() => setPriority(opt.value)}
          >
            <Text
              style={[
                styles.priorityText,
                { color: priority === opt.value ? "#FFF" : opt.color },
              ]}
            >
              {opt.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Sección de ubicación */}
      {reminderType !== "schedule" && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Ubicación</Text>
          <CustomInput
            label="Nombre del lugar"
            value={locationName}
            onChangeText={setLocationName}
            placeholder="Ej: Oficina, Casa, Farmacia"
            typeInput="text"
          />
          <CustomInput
            label="Radio de activación (metros)"
            value={radius}
            onChangeText={setRadius}
            placeholder="300"
            typeInput="numeric"
          />
          <LocationPicker
            initialCoords={coords}
            radius={Number(radius) || 300}
            onLocationSelect={(newCoords) => setCoords(newCoords)}
          />
        </View>
      )}

      {/* Sección de horario */}
      {reminderType !== "location" && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Horario</Text>

          {/* Recurrencia */}
          <Text style={styles.label}>Frecuencia</Text>
          <View style={styles.typeRow}>
            {RECURRENCE_OPTIONS.map((opt) => (
              <TouchableOpacity
                key={opt.value}
                style={[
                  styles.typeButton,
                  recurrence === opt.value && styles.typeButtonActive,
                ]}
                onPress={() => setRecurrence(opt.value)}
              >
                <Text
                  style={[
                    styles.typeButtonText,
                    recurrence === opt.value && styles.typeButtonTextActive,
                  ]}
                >
                  {opt.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* Días de la semana (solo si es semanal) */}
          {recurrence === "weekly" && (
            <>
              <Text style={styles.label}>Días</Text>
              <View style={styles.daysRow}>
                {DAY_LABELS.map((label, i) => {
                  const dayNum = i + 1; // 1=Lun..7=Dom
                  const selected = daysOfWeek.includes(dayNum);
                  return (
                    <TouchableOpacity
                      key={dayNum}
                      style={[
                        styles.dayButton,
                        selected && styles.dayButtonActive,
                      ]}
                      onPress={() => toggleDay(dayNum)}
                    >
                      <Text
                        style={[
                          styles.dayText,
                          selected && styles.dayTextActive,
                        ]}
                      >
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>
          )}

          {/* Hora */}
          <TouchableOpacity
            style={styles.dateButton}
            onPress={() => setShowTimePicker(true)}
          >
            <Text style={styles.dateButtonLabel}>Hora:</Text>
            <Text style={styles.dateButtonValue}>{formatTime(time)}</Text>
          </TouchableOpacity>

          {/* Fecha (solo para "once") */}
          {recurrence === "once" && (
            <TouchableOpacity
              style={styles.dateButton}
              onPress={() => setShowDatePicker(true)}
            >
              <Text style={styles.dateButtonLabel}>Fecha:</Text>
              <Text style={styles.dateButtonValue}>{formatDate(date)}</Text>
            </TouchableOpacity>
          )}

          {showDatePicker && (
            <DateTimePicker
              value={date}
              mode="date"
              display={Platform.OS === "ios" ? "spinner" : "default"}
              minimumDate={new Date()}
              onChange={(_, d) => {
                setShowDatePicker(Platform.OS === "ios");
                if (d) setDate(d);
              }}
            />
          )}
          {showTimePicker && (
            <DateTimePicker
              value={time}
              mode="time"
              display={Platform.OS === "ios" ? "spinner" : "default"}
              onChange={(_, t) => {
                setShowTimePicker(Platform.OS === "ios");
                if (t) setTime(t);
              }}
            />
          )}
        </View>
      )}

      {/* Botones */}
      <View style={styles.buttons}>
        {saving ? (
          <ActivityIndicator size="large" color="#4A90D9" />
        ) : (
          <>
            <CustomButton title="Guardar" onPress={onSave} />
            <View style={{ height: 10 }} />
            <CustomButton
              title="Cancelar"
              variant="secondary"
              onPress={() => navigation.goBack()}
            />
          </>
        )}
      </View>

      <View style={{ height: 40 }} />
    </ScrollView>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Estilos
// ─────────────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container:          { flex: 1, padding: 18, backgroundColor: "#F5F7FA" },
  title:              { fontSize: 22, fontWeight: "800", marginBottom: 16, color: "#263238" },
  label:              { fontSize: 14, fontWeight: "600", color: "#546E7A", marginTop: 12, marginBottom: 8 },
  typeRow:            { flexDirection: "row", gap: 8, marginBottom: 8, flexWrap: "wrap" },
  typeButton:         { flex: 1, paddingVertical: 10, borderRadius: 8, backgroundColor: "#ECEFF1", alignItems: "center", minWidth: 80 },
  typeButtonActive:   { backgroundColor: "#4A90D9" },
  typeButtonText:     { fontSize: 12, fontWeight: "600", color: "#546E7A" },
  typeButtonTextActive:{ color: "#FFFFFF" },
  priorityRow:        { flexDirection: "row", gap: 10, marginBottom: 8 },
  priorityButton:     { flex: 1, paddingVertical: 10, borderRadius: 8, borderWidth: 2, alignItems: "center" },
  priorityText:       { fontSize: 13, fontWeight: "700" },
  section:            { marginTop: 16, padding: 14, backgroundColor: "#FFFFFF", borderRadius: 12 },
  sectionTitle:       { fontSize: 15, fontWeight: "700", color: "#37474F", marginBottom: 10 },
  dateButton:         { flexDirection: "row", justifyContent: "space-between", paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#ECEFF1" },
  dateButtonLabel:    { fontSize: 14, color: "#546E7A" },
  dateButtonValue:    { fontSize: 14, fontWeight: "600", color: "#4A90D9" },
  daysRow:            { flexDirection: "row", gap: 6, marginBottom: 12 },
  dayButton:          { width: 36, height: 36, borderRadius: 18, backgroundColor: "#ECEFF1", alignItems: "center", justifyContent: "center" },
  dayButtonActive:    { backgroundColor: "#4A90D9" },
  dayText:            { fontSize: 12, fontWeight: "700", color: "#546E7A" },
  dayTextActive:      { color: "#FFFFFF" },
  buttons:            { marginTop: 24 },
});