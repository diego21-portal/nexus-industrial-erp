import { createApiRequest, list, malformed, nonemptyText, record } from './api-client.ts';

export type MaterialInput = {
  sku: string;
  name: string;
  unit: string;
  isDivisible: boolean;
};

export type WarehouseInput = { code: string; name: string };
export type Material = MaterialInput & { id: string };
export type Warehouse = WarehouseInput & { id: string };

export type Balance = {
  materialId: string;
  warehouseId: string;
  physical: string;
  reserved: string;
  available: string;
};

export type ManualMovement = {
  materialId: string;
  warehouseId: string;
  kind: 'IN' | 'OUT';
  quantity: string;
  reason: string;
  requestId: string;
};

const movementKinds = ['IN', 'OUT', 'RESERVE', 'CONSUME', 'RELEASE'] as const;
type MovementKind = (typeof movementKinds)[number];

export type Movement = {
  id: string;
  materialId: string;
  warehouseId: string;
  kind: MovementKind;
  quantity: string;
  physicalDelta: string;
  reservedDelta: string;
  reason: string | null;
  createdAt: string;
};

export type InventorySnapshot = {
  materials: Material[];
  warehouses: Warehouse[];
  balances: Balance[];
  movements: Movement[];
};

function decimal(value: unknown): string {
  if (typeof value !== 'string' || !/^-?\d{1,15}\.\d{3}$/.test(value)) return malformed();
  return value;
}

export function material(value: unknown): Material {
  const data = record(value);
  if (typeof data.isDivisible !== 'boolean') return malformed();
  return {
    id: nonemptyText(data.id),
    sku: nonemptyText(data.sku),
    name: nonemptyText(data.name),
    unit: nonemptyText(data.unit),
    isDivisible: data.isDivisible,
  };
}

export function warehouse(value: unknown): Warehouse {
  const data = record(value);
  return { id: nonemptyText(data.id), code: nonemptyText(data.code), name: nonemptyText(data.name) };
}

function balance(value: unknown): Balance {
  const data = record(value);
  return {
    materialId: nonemptyText(data.materialId),
    warehouseId: nonemptyText(data.warehouseId),
    physical: decimal(data.physical),
    reserved: decimal(data.reserved),
    available: decimal(data.available),
  };
}

function movement(value: unknown): Movement {
  const data = record(value);
  const createdAt = nonemptyText(data.createdAt);
  if (!Number.isFinite(Date.parse(createdAt))) return malformed();
  return {
    id: nonemptyText(data.id),
    materialId: nonemptyText(data.materialId),
    warehouseId: nonemptyText(data.warehouseId),
    kind: movementKinds.find((kind) => kind === data.kind) ?? malformed(),
    quantity: decimal(data.quantity),
    physicalDelta: decimal(data.physicalDelta),
    reservedDelta: decimal(data.reservedDelta),
    reason: data.reason === null ? null : nonemptyText(data.reason),
    createdAt,
  };
}

const inventoryPath = (id: string) => `/api/organizations/${encodeURIComponent(id)}/inventory`;

export function createInventoryApi(fetchRequest: typeof fetch = fetch) {
  const { request, change } = createApiRequest(fetchRequest);
  return {
    async getSnapshot(organizationId: string, signal: AbortSignal): Promise<InventorySnapshot> {
      const path = inventoryPath(organizationId);
      const controller = new AbortController();
      const options = { signal: AbortSignal.any([signal, controller.signal]) };
      try {
        // Leer saldos y Kardex antes del catálogo. Así, altas concurrentes no dejan referencias sin etiqueta.
        const [balances, movements] = await Promise.all([
          request(`${path}/balances`, (value) => list(value, balance), options),
          request(`${path}/movements`, (value) => list(value, movement), options),
        ]);
        const [materials, warehouses] = await Promise.all([
          request(`${path}/materials`, (value) => list(value, material), options),
          request(`${path}/warehouses`, (value) => list(value, warehouse), options),
        ]);
        return { materials, warehouses, balances, movements };
      } finally {
        controller.abort();
      }
    },
    createMaterial: (id: string, input: MaterialInput, token: string, signal: AbortSignal) =>
      change(`${inventoryPath(id)}/materials`, 'POST', input, token, material, signal),
    createWarehouse: (id: string, input: WarehouseInput, token: string, signal: AbortSignal) =>
      change(`${inventoryPath(id)}/warehouses`, 'POST', input, token, warehouse, signal),
    createMovement: (id: string, input: ManualMovement, token: string, signal: AbortSignal) =>
      change(`${inventoryPath(id)}/movements`, 'POST', input, token, movement, signal),
  };
}

export const inventoryApi = createInventoryApi();
