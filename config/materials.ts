export interface MaterialLineItem {
  item: string;
  unit: string;
  quantity: number;
  note: string;
}

export const MATERIALS_LABEL = "estimate — edit to your standards";

const SIZE_MULTIPLIER: Record<string, number> = {
  small: 0.6,
  medium: 1.0,
  large: 1.6,
  xlarge: 2.4,
};

const BASE_MATERIALS: Record<string, Array<{ item: string; unit: string; quantity: number }>> = {
  POTHOLES: [
    { item: "Cold-mix asphalt", unit: "kg", quantity: 25 },
    { item: "Bitumen tack coat", unit: "L", quantity: 2 },
    { item: "Safety cones", unit: "nos", quantity: 4 },
  ],
  ROAD_CUT: [
    { item: "Wet-mix macadam", unit: "kg", quantity: 40 },
    { item: "Cold-mix asphalt", unit: "kg", quantity: 30 },
    { item: "Barricade tape", unit: "m", quantity: 15 },
  ],
  DRAINAGE: [
    { item: "Desilting bags", unit: "nos", quantity: 6 },
    { item: "Precast slab / cover", unit: "nos", quantity: 1 },
    { item: "Bleaching / disinfectant", unit: "kg", quantity: 2 },
  ],
  WATERLOGGING: [
    { item: "Desilting bags", unit: "nos", quantity: 8 },
    { item: "Sandbags", unit: "nos", quantity: 10 },
    { item: "Safety cones", unit: "nos", quantity: 4 },
  ],
  STREETLIGHTS: [
    { item: "LED luminaire / driver", unit: "nos", quantity: 1 },
    { item: "Armoured cable", unit: "m", quantity: 5 },
    { item: "MCB / fuse kit", unit: "nos", quantity: 1 },
  ],
  SIDEWALKS: [
    { item: "Interlocking paver blocks", unit: "nos", quantity: 12 },
    { item: "Cement mortar", unit: "kg", quantity: 25 },
  ],
  FOOTPATH: [
    { item: "Interlocking paver blocks", unit: "nos", quantity: 12 },
    { item: "Cement mortar", unit: "kg", quantity: 25 },
  ],
  TRAFFIC_SIGNS: [
    { item: "Reflective sign plate", unit: "nos", quantity: 1 },
    { item: "MS post clamp & bolts", unit: "set", quantity: 1 },
  ],
  TREE_FALL: [
    { item: "Chainsaw fuel & oil", unit: "L", quantity: 2 },
    { item: "Safety cones", unit: "nos", quantity: 6 },
  ],
  GRAFFITI: [
    { item: "Exterior primer / paint", unit: "L", quantity: 4 },
  ],
  TRASH: [
    { item: "Heavy-duty waste bags", unit: "nos", quantity: 10 },
    { item: "Disinfectant spray", unit: "L", quantity: 2 },
  ],
  OTHER: [
    { item: "General civil repair kit", unit: "set", quantity: 1 },
  ],
};

export function estimateStopMaterials(
  category: string,
  sizeClass?: string | null
): MaterialLineItem[] {
  const base = BASE_MATERIALS[category] ?? BASE_MATERIALS.OTHER;
  const factor = sizeClass ? (SIZE_MULTIPLIER[sizeClass.toLowerCase()] ?? 1.0) : 1.0;

  return base.map((entry) => ({
    item: entry.item,
    unit: entry.unit,
    quantity: Math.max(1, Math.round(entry.quantity * factor)),
    note: MATERIALS_LABEL,
  }));
}

export function sumCrewMaterials(
  stops: Array<{ category: string; sizeClass?: string | null }>
): MaterialLineItem[] {
  const totals = new Map<string, MaterialLineItem>();
  for (const s of stops) {
    for (const line of estimateStopMaterials(s.category, s.sizeClass)) {
      const key = `${line.item}::${line.unit}`;
      const prev = totals.get(key);
      if (prev) {
        prev.quantity += line.quantity;
      } else {
        totals.set(key, { ...line });
      }
    }
  }
  return Array.from(totals.values());
}

export function formatMaterialsForDispatch(items: readonly MaterialLineItem[]): string {
  if (items.length === 0) return "";
  const list = items.map((i) => `${i.item}: ${i.quantity} ${i.unit}`).join(", ");
  return `Materials (${MATERIALS_LABEL}): ${list}`;
}
