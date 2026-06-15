/**
 * HistoryScreen.tsx — Historial de activaciones (Avance 2)
 *
 * CAMBIOS RESPECTO AL ORIGINAL:
 * ─ El historial ya no viene de reminder.triggerHistory[] leído de un campo
 *   JSONB plano, sino de la tabla activation_history cargada con el SELECT
 *   enriquecido en loadReminders() (campo reminder.triggerHistory[]).
 * ─ El tipo de activación ahora es "location" | "schedule" (no "datetime").
 * ─ Se agrega columna "Confirmado" (acknowledged) en la tarjeta.
 * ─ Se agrega botón "Confirmar" para marcar acknowledged = TRUE en Supabase.
 * ─ Las secciones incluyen conteo de confirmados vs total.
 */

import React, { useMemo, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  SectionList,
  TouchableOpacity,
  Alert,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useReminders } from "../../store/hooks";
import { supabase } from "../../services/supabase";
import { useDispatch } from "react-redux";
import { AppDispatch } from "../../store";
import { loadReminders } from "../../store/remindersSlice";
import { TriggerRecord } from "../../store/remindersSlice";

// ─────────────────────────────────────────────────────────────────────────────
// Tipos internos
// ─────────────────────────────────────────────────────────────────────────────

type HistoryItem = TriggerRecord & {
  reminderTitle: string;
  reminderId:    string;
};

type Section = {
  title: string;
  data:  HistoryItem[];
};

// ─────────────────────────────────────────────────────────────────────────────
// Componente principal
// ─────────────────────────────────────────────────────────────────────────────

export default function HistoryScreen() {
  const { reminders } = useReminders();
  const dispatch = useDispatch<AppDispatch>();

  // ── Construir lista plana de activaciones desde el estado ──────────────────
  const sections: Section[] = useMemo(() => {
    const all: HistoryItem[] = [];

    reminders.forEach((r) => {
      r.triggerHistory.forEach((h) => {
        all.push({
          ...h,
          reminderTitle: r.title,
          reminderId:    r.id,
        });
      });
    });

    // Ordenar más reciente primero
    all.sort(
      (a, b) =>
        new Date(b.triggeredAt).getTime() - new Date(a.triggeredAt).getTime()
    );

    // Agrupar por día
    const groups: Record<string, HistoryItem[]> = {};
    all.forEach((item) => {
      const dateKey = new Date(item.triggeredAt).toLocaleDateString("es-HN", {
        weekday: "long",
        day:     "numeric",
        month:   "long",
        year:    "numeric",
      });
      if (!groups[dateKey]) groups[dateKey] = [];
      groups[dateKey].push(item);
    });

    return Object.entries(groups).map(([title, data]) => ({ title, data }));
  }, [reminders]);

  const totalActivations = sections.reduce(
    (acc, s) => acc + s.data.length,
    0
  );
  const totalConfirmed = sections.reduce(
    (acc, s) => acc + s.data.filter((i) => i.acknowledged).length,
    0
  );

  // ── Confirmar activación (acknowledged = TRUE) ─────────────────────────────
  const handleAcknowledge = useCallback(
    async (historyId: number) => {
      const { error } = await supabase
        .from("activation_history")
        .update({
          acknowledged:    true,
          acknowledged_at: new Date().toISOString(),
        })
        .eq("history_id", historyId);

      if (error) {
        Alert.alert("Error", "No se pudo confirmar la activación.");
        return;
      }

      // Recargar para reflejar el cambio
      dispatch(loadReminders());
    },
    [dispatch]
  );

  // ── Render item ────────────────────────────────────────────────────────────
  const renderItem = ({ item }: { item: HistoryItem }) => {
    const timeStr = new Date(item.triggeredAt).toLocaleTimeString("es-HN", {
      hour:   "2-digit",
      minute: "2-digit",
    });

    const isLocation = item.type === "location";

    return (
      <View style={styles.historyItem}>
        {/* Icono de tipo */}
        <View
          style={[
            styles.iconContainer,
            { backgroundColor: isLocation ? "#E3F2FD" : "#FFF3E0" },
          ]}
        >
          <Ionicons
            name={isLocation ? "location" : "time"}
            size={18}
            color={isLocation ? "#4A90D9" : "#FB8C00"}
          />
        </View>

        {/* Contenido */}
        <View style={styles.itemContent}>
          <Text style={styles.itemTitle} numberOfLines={1}>
            {item.reminderTitle}
          </Text>
          <Text style={styles.itemTime}>{timeStr}</Text>
          {/* Coordenadas si fue por GPS */}
          {item.latitudeSnap && item.longitudeSnap && (
            <Text style={styles.itemCoords}>
              {item.latitudeSnap.toFixed(4)}, {item.longitudeSnap.toFixed(4)}
            </Text>
          )}
        </View>

        {/* Badge tipo + confirmación */}
        <View style={styles.rightCol}>
          <View
            style={[
              styles.typeBadge,
              { backgroundColor: isLocation ? "#E3F2FD" : "#FFF3E0" },
            ]}
          >
            <Text
              style={[
                styles.typeText,
                { color: isLocation ? "#4A90D9" : "#FB8C00" },
              ]}
            >
              {isLocation ? "Ubicación" : "Horario"}
            </Text>
          </View>

          {item.acknowledged ? (
            <View style={styles.ackBadge}>
              <Ionicons name="checkmark-circle" size={14} color="#43A047" />
              <Text style={styles.ackText}>Confirmado</Text>
            </View>
          ) : (
            <TouchableOpacity
              style={styles.ackButton}
              onPress={() => handleAcknowledge(item.historyId)}
            >
              <Text style={styles.ackButtonText}>Confirmar</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    );
  };

  // ── Render header de sección ───────────────────────────────────────────────
  const renderSectionHeader = ({ section }: { section: Section }) => {
    const confirmed = section.data.filter((i) => i.acknowledged).length;
    return (
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>{section.title}</Text>
        <Text style={styles.sectionCount}>
          {confirmed}/{section.data.length} ✓
        </Text>
      </View>
    );
  };

  // ── Estado vacío ───────────────────────────────────────────────────────────
  if (sections.length === 0) {
    return (
      <View style={styles.emptyContainer}>
        <Ionicons name="analytics-outline" size={64} color="#B0BEC5" />
        <Text style={styles.emptyTitle}>Sin historial</Text>
        <Text style={styles.emptyText}>
          Cuando tus recordatorios se activen, aparecerá aquí un registro de
          cada activación con opción de confirmarla.
        </Text>
      </View>
    );
  }

  // ── Render principal ───────────────────────────────────────────────────────
  return (
    <View style={styles.container}>
      {/* Tarjeta resumen */}
      <View style={styles.summaryCard}>
        <View style={styles.summaryItem}>
          <Text style={styles.summaryValue}>{totalActivations}</Text>
          <Text style={styles.summaryLabel}>Total activaciones</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.summaryItem}>
          <Text style={[styles.summaryValue, { color: "#43A047" }]}>
            {totalConfirmed}
          </Text>
          <Text style={styles.summaryLabel}>Confirmadas</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.summaryItem}>
          <Text style={styles.summaryValue}>{sections.length}</Text>
          <Text style={styles.summaryLabel}>Días con actividad</Text>
        </View>
      </View>

      {/* Lista agrupada */}
      <SectionList
        sections={sections}
        keyExtractor={(item) => `${item.historyId}-${item.triggeredAt}`}
        renderItem={renderItem}
        renderSectionHeader={renderSectionHeader}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 30 }}
        stickySectionHeadersEnabled={false}
      />
    </View>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Estilos
// ─────────────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container:      { flex: 1, backgroundColor: "#F5F7FA", padding: 18 },
  emptyContainer: { flex: 1, backgroundColor: "#F5F7FA", alignItems: "center", justifyContent: "center", paddingHorizontal: 40 },
  emptyTitle:     { fontSize: 20, fontWeight: "700", color: "#546E7A", marginTop: 16 },
  emptyText:      { fontSize: 14, color: "#90A4AE", textAlign: "center", marginTop: 8, lineHeight: 20 },
  summaryCard:    { flexDirection: "row", backgroundColor: "#FFFFFF", borderRadius: 14, padding: 18, marginBottom: 16, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.08, shadowRadius: 4, elevation: 2 },
  summaryItem:    { flex: 1, alignItems: "center" },
  summaryValue:   { fontSize: 24, fontWeight: "800", color: "#4A90D9" },
  summaryLabel:   { fontSize: 11, color: "#78909C", marginTop: 4, textAlign: "center" },
  divider:        { width: 1, backgroundColor: "#E0E0E0", marginHorizontal: 8 },
  sectionHeader:  { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 10, marginTop: 8 },
  sectionTitle:   { fontSize: 14, fontWeight: "600", color: "#546E7A", textTransform: "capitalize", flex: 1 },
  sectionCount:   { fontSize: 12, fontWeight: "700", color: "#43A047", backgroundColor: "#E8F5E9", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 },
  historyItem:    { flexDirection: "row", alignItems: "flex-start", backgroundColor: "#FFFFFF", borderRadius: 12, padding: 12, marginBottom: 8, gap: 10 },
  iconContainer:  { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", marginTop: 2 },
  itemContent:    { flex: 1 },
  itemTitle:      { fontSize: 14, fontWeight: "600", color: "#263238" },
  itemTime:       { fontSize: 12, color: "#90A4AE", marginTop: 2 },
  itemCoords:     { fontSize: 10, color: "#B0BEC5", marginTop: 2 },
  rightCol:       { alignItems: "flex-end", gap: 6 },
  typeBadge:      { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  typeText:       { fontSize: 10, fontWeight: "700" },
  ackBadge:       { flexDirection: "row", alignItems: "center", gap: 3 },
  ackText:        { fontSize: 10, color: "#43A047", fontWeight: "600" },
  ackButton:      { backgroundColor: "#E3F2FD", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  ackButtonText:  { fontSize: 10, color: "#4A90D9", fontWeight: "700" },
});