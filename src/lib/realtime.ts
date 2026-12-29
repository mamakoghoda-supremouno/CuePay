import { EventEmitter } from "node:events";

export interface HouseRealtimeEvent {
  type:
    | "table_started"
    | "end_game_requested"
    | "end_game_dismissed"
    | "table_ended"
    | "payment_settled"
    | "table_updated"
    | "vault_updated"
    | "credit_updated"
    | "account_locked";
  clubId?: string;
  accountId?: string;
  tableId?: string;
  tableNumber?: number;
  tableName?: string;
  sessionId?: string;
  message?: string;
  payload?: Record<string, unknown>;
  timestamp: string;
}

const globalForBus = globalThis as unknown as {
  __cuepayHouseBus?: EventEmitter;
};

export const realtimeBus: EventEmitter =
  globalForBus.__cuepayHouseBus ?? (globalForBus.__cuepayHouseBus = new EventEmitter());

realtimeBus.setMaxListeners(300);

export function emitHouseEvent(
  type: HouseRealtimeEvent["type"],
  data: Omit<HouseRealtimeEvent, "type" | "timestamp"> = {}
) {
  const event: HouseRealtimeEvent = {
    type,
    ...data,
    timestamp: new Date().toISOString(),
  };
  if (data.clubId) {
    realtimeBus.emit(`club:${data.clubId}`, event);
  }
  if (data.accountId) {
    realtimeBus.emit(`account:${data.accountId}`, event);
  }
  if (data.sessionId) {
    realtimeBus.emit(`session:${data.sessionId}`, event);
  }
}
