/**
 * ReminderChecker.tsx — Motor de activaciones en background (Avance 2)
 *
 * CAMBIOS RESPECTO AL ORIGINAL:
 * ─ "datetime" → "schedule" en todos los markTriggered() y filtros
 *   (activation_history.trigger_source acepta 'location' | 'schedule')
 * ─ markTriggered() ahora recibe coordenadas opcionales para location
 * ─ El checker de ubicación pasa lat/lng al marcar la activación
 * ─ El checker de horario usa reminder.schedules[] del nuevo esquema
 *   en lugar de reminder.scheduledDate / reminder.scheduledTime
 * ─ Se respeta reminder.isActive (no is_enabled / is_completed)
 */

import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import * as Location from "expo-location";
import { useReminders } from "../store/hooks";
import {
  notify,
  setupNotificationChannel,
  ensureNotificationsPermission,
} from "../utils/notifications";
import { distanceMeters } from "../utils/geo";

export default function ReminderChecker() {
  const { reminders, markTriggered } = useReminders();
  const appState               = useRef(AppState.currentState);
  const lastCheckSchedule      = useRef<string[]>([]);  // IDs ya notificados hoy por horario
  const lastCheckLocation      = useRef<string[]>([]);  // IDs ya notificados por ubicación
  const initialized            = useRef(false);

  // Configurar canal de notificaciones al montar
  useEffect(() => {
    if (!initialized.current) {
      initialized.current = true;
      setupNotificationChannel();
      ensureNotificationsPermission();
    }
  }, []);

  useEffect(() => {
    // ── Verificar recordatorios por HORARIO ───────────────────────────────
    const checkScheduleReminders = async () => {
      const now        = new Date();
      const todayDay   = now.getDay() === 0 ? 7 : now.getDay(); // 1=Lun..7=Dom
      const nowMinutes = now.getHours() * 60 + now.getMinutes();

      const hits = reminders.filter((r) => {
        if (lastCheckSchedule.current.includes(r.id)) return false;
        if (!r.isActive)                               return false;
        if (r.triggerType === "location")              return false;
        if (!r.schedules || r.schedules.length === 0) return false;

        // Revisar si algún horario del recordatorio ya debería disparar
        return r.schedules.some((s) => {
          const [h, m]      = s.timeStart.split(":").map(Number);
          const schedMinutes = h * 60 + m;

          // Ventana de ±2 minutos para no perder el disparo
          if (Math.abs(schedMinutes - nowMinutes) > 2) return false;

          // Verificar día de la semana si aplica
          if (s.daysOfWeek && !s.daysOfWeek.includes(todayDay)) return false;

          // Verificar vigencia
          if (s.activeFrom) {
            const from = new Date(s.activeFrom);
            if (now < from) return false;
          }
          if (s.activeUntil) {
            const until = new Date(s.activeUntil);
            if (now > until) return false;
          }

          return true;
        });
      });

      for (const r of hits) {
        lastCheckSchedule.current.push(r.id);
        // "schedule" es el nuevo tipo (antes era "datetime")
        await markTriggered(r.id, "schedule");
        await notify(
          "ContextNote - Recordatorio",
          r.title + (r.description ? `\n${r.description}` : "")
        );
      }
    };

    // ── Verificar recordatorios por UBICACIÓN (geofencing) ────────────────
    const checkLocationReminders = async () => {
      try {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (status !== "granted") return;

        const position = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });

        const userLat = position.coords.latitude;
        const userLng = position.coords.longitude;

        const locationReminders = reminders.filter((r) => {
          if (lastCheckLocation.current.includes(r.id)) return false;
          if (!r.isActive)                               return false;
          if (r.triggerType === "schedule")              return false;
          if (!r.locations || r.locations.length === 0) return false;
          return true;
        });

        for (const r of locationReminders) {
          // Verificar todas las ubicaciones vinculadas al recordatorio
          const inRange = r.locations.some((loc) => {
            const distance = distanceMeters(
              userLat, userLng,
              loc.latitude, loc.longitude
            );
            return distance <= loc.radiusMeters;
          });

          if (inRange) {
            lastCheckLocation.current.push(r.id);
            // Pasar coordenadas del usuario para guardar en latitude_snap / longitude_snap
            await markTriggered(r.id, "location", userLat, userLng);
            await notify(
              "ContextNote - Llegaste al lugar",
              r.title + (r.description ? `\n${r.description}` : "")
            );
          }
        }
      } catch (error) {
        console.log("Error verificando ubicación:", error);
      }
    };

    // ── Loop principal ────────────────────────────────────────────────────
    const checkAll = async () => {
      await checkScheduleReminders();
      await checkLocationReminders();
    };

    checkAll();
    const interval = setInterval(checkAll, 30000);

    const subscription = AppState.addEventListener("change", (nextState) => {
      if (
        appState.current.match(/inactive|background/) &&
        nextState === "active"
      ) {
        checkAll();
      }
      appState.current = nextState;
    });

    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, [reminders, markTriggered]);

  return null;
}