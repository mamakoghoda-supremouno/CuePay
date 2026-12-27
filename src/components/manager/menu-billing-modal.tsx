"use client";

import React, { useEffect, useState } from "react";
import { Plus, Trash2, UtensilsCrossed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { MENU_SUGGESTIONS } from "@/lib/billing";
import { formatNpr, paisaToRupees, rupeesToPaisa } from "@/lib/money";
import type { LiveTableCardData, MenuBillItem } from "@/lib/types";

interface DraftMenuItem {
  id: string;
  name: string;
  qtyStr: string;
  rateStr: string;
}

function formatNumInput(val: number): string {
  if (!Number.isFinite(val) || val < 0) return "";
  return String(Math.round(val * 100) / 100);
}

function parseQty(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(n) || n < 1 || n > 999) return null;
  return n;
}

function parseRateRs(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0 || n > 500_000) return null;
  return n;
}

function toDrafts(items: MenuBillItem[]): DraftMenuItem[] {
  return items.map((item) => ({
    id: item.id,
    name: item.name,
    qtyStr: String(item.qty),
    rateStr: formatNumInput(paisaToRupees(item.ratePaisa)),
  }));
}

function draftsToMenuItems(drafts: DraftMenuItem[]): MenuBillItem[] {
  const result: MenuBillItem[] = [];
  for (const d of drafts) {
    const cleanName = d.name.trim();
    if (!cleanName) continue;
    const qty = parseQty(d.qtyStr) ?? 1;
    const rateRs = parseRateRs(d.rateStr) ?? 0;
    const ratePaisa = rupeesToPaisa(rateRs);
    result.push({
      id: d.id,
      name: cleanName,
      qty,
      ratePaisa,
      amountPaisa: Math.round(qty * ratePaisa),
    });
  }
  return result;
}

export const MenuBillingModal = React.memo(function MenuBillingModal({
  open,
  table,
  onClose,
  onSaveMenuItems,
}: {
  open: boolean;
  table: LiveTableCardData | null;
  onClose: () => void;
  onSaveMenuItems: (table: LiveTableCardData, items: MenuBillItem[]) => void;
}) {
  const sessionId = table?.activeSession?.id || "";
  const [drafts, setDrafts] = useState<DraftMenuItem[]>([]);
  const [newItemName, setNewItemName] = useState("");
  const [newItemQtyStr, setNewItemQtyStr] = useState("1");
  const [newItemRateStr, setNewItemRateStr] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  // Hydrate drafts ONLY when modal opens or switches to a different table/session (never overwrite while typing!)
  useEffect(() => {
    if (!open || !table?.activeSession) return;
    setDrafts(toDrafts(table.activeSession.menuItems || []));
    setNewItemName("");
    setNewItemQtyStr("1");
    setNewItemRateStr("");
    setFormError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sessionId]);

  const parsedNewQty = parseQty(newItemQtyStr) ?? 0;
  const parsedNewRate = parseRateRs(newItemRateStr) ?? 0;
  const previewNewAmountPaisa =
    parsedNewQty > 0 && parsedNewRate >= 0 ? rupeesToPaisa(parsedNewQty * parsedNewRate) : 0;

  const liveSubtotalPaisa = drafts.reduce((sum, d) => {
    const q = parseQty(d.qtyStr) ?? 0;
    const r = parseRateRs(d.rateStr) ?? 0;
    return sum + rupeesToPaisa(q * r);
  }, 0);

  function commitDrafts(nextDrafts: DraftMenuItem[]) {
    setDrafts(nextDrafts);
    if (!table) return;
    const normalized = draftsToMenuItems(nextDrafts);
    onSaveMenuItems(table, normalized);
  }

  function handleAddItem(e?: React.FormEvent) {
    e?.preventDefault();
    setFormError(null);
    if (!table) return;

    const cleanName = newItemName.trim();
    if (!cleanName) {
      setFormError("Please enter or pick an item name.");
      return;
    }
    const qty = parseQty(newItemQtyStr);
    if (qty === null) {
      setFormError("Please enter a valid quantity (1 or more).");
      return;
    }
    const rateRs = parseRateRs(newItemRateStr);
    if (rateRs === null) {
      setFormError("Please enter a valid rate in NPR.");
      return;
    }

    const nextDraft: DraftMenuItem = {
      id: `menu_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName,
      qtyStr: String(qty),
      rateStr: formatNumInput(rateRs),
    };

    const nextDrafts = [...drafts, nextDraft];
    commitDrafts(nextDrafts);

    setNewItemName("");
    setNewItemQtyStr("1");
    setNewItemRateStr("");
  }

  function handleDraftChange(id: string, field: "name" | "qtyStr" | "rateStr", value: string) {
    setDrafts((prev) =>
      prev.map((d) => (d.id === id ? { ...d, [field]: value } : d))
    );
  }

  function handleDraftBlur() {
    if (!table) return;
    const normalized = draftsToMenuItems(drafts);
    onSaveMenuItems(table, normalized);
  }

  function handleDeleteItem(id: string) {
    const nextDrafts = drafts.filter((d) => d.id !== id);
    commitDrafts(nextDrafts);
  }

  return (
    <Modal
      open={open && Boolean(table?.activeSession)}
      onClose={onClose}
      title={table ? `Menu Billing — ${table.name}` : "Menu Billing"}
      description="Add food, drinks & snacks to this table's bill. Changes save immediately. Closes only via × or Done."
      className="max-w-2xl"
    >
      {table?.activeSession && (
        <div className="space-y-5">
          {/* Shared datalist with common Nepali snooker & pool house snacks & drinks */}
          <datalist id="cuepay-menu-suggestions">
            {MENU_SUGGESTIONS.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>

          {/* Add New Item Row */}
          <form
            onSubmit={handleAddItem}
            className="rounded-2xl border border-emerald-500/35 bg-slate-950/75 p-3.5 sm:p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                <UtensilsCrossed className="h-3.5 w-3.5" /> Add Food, Drink or Snack
              </span>
              {newItemName.trim() && newItemRateStr.trim() && (
                <span className="text-xs font-mono font-bold text-emerald-300 tabular-nums">
                  Amount: {formatNpr(previewNewAmountPaisa)}
                </span>
              )}
            </div>

            {formError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-5">
                <Label htmlFor="menuAddItemName" className="text-[11px]">
                  Item
                </Label>
                <Input
                  id="menuAddItemName"
                  list="cuepay-menu-suggestions"
                  type="text"
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  placeholder="e.g. Momo (Chicken), Tea..."
                  className="h-10 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:col-span-4">
                <div>
                  <Label htmlFor="menuAddItemQty" className="text-[11px]">
                    Qty
                  </Label>
                  <Input
                    id="menuAddItemQty"
                    type="text"
                    inputMode="numeric"
                    value={newItemQtyStr}
                    onChange={(e) => setNewItemQtyStr(e.target.value)}
                    placeholder="1"
                    className="h-10 font-mono text-sm"
                  />
                </div>
                <div>
                  <Label htmlFor="menuAddItemRate" className="text-[11px]">
                    Rate (NPR)
                  </Label>
                  <Input
                    id="menuAddItemRate"
                    type="text"
                    inputMode="decimal"
                    value={newItemRateStr}
                    onChange={(e) => setNewItemRateStr(e.target.value)}
                    placeholder="150"
                    className="h-10 font-mono text-sm text-amber-300"
                  />
                </div>
              </div>

              <div className="sm:col-span-3">
                <Button type="submit" size="sm" className="h-10 w-full font-semibold">
                  <Plus className="h-4 w-4" /> + Add Item
                </Button>
              </div>
            </div>
          </form>

          {/* Added Items Editable List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="font-semibold text-slate-200">
                Table Order Items ({drafts.length})
              </span>
              <span>Edit inline or remove before checkout</span>
            </div>

            {drafts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 py-7 px-4 text-center text-xs text-slate-400">
                No food or drink items added yet for <strong>{table.name}</strong>. Pick an item above and tap{" "}
                <strong>+ Add Item</strong>.
              </div>
            ) : (
              <div className="space-y-2 max-h-[42vh] overflow-y-auto pr-0.5">
                {/* Column Headers (desktop) */}
                <div className="hidden sm:grid sm:grid-cols-12 gap-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <div className="col-span-5">Item</div>
                  <div className="col-span-2">Qty</div>
                  <div className="col-span-2">Rate (NPR)</div>
                  <div className="col-span-2 text-right">Amount</div>
                  <div className="col-span-1 text-right" />
                </div>

                {drafts.map((row, idx) => {
                  const rowQty = parseQty(row.qtyStr) ?? 0;
                  const rowRate = parseRateRs(row.rateStr) ?? 0;
                  const rowAmountPaisa = rupeesToPaisa(rowQty * rowRate);

                  return (
                    <div
                      key={row.id}
                      className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 sm:p-2.5"
                    >
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-center">
                        <div className="sm:col-span-5">
                          <Label className="sm:hidden text-[10px] mb-1">Item #{idx + 1}</Label>
                          <Input
                            list="cuepay-menu-suggestions"
                            type="text"
                            value={row.name}
                            onChange={(e) => handleDraftChange(row.id, "name", e.target.value)}
                            onBlur={handleDraftBlur}
                            aria-label={`Menu item ${idx + 1} name`}
                            className="h-9 text-sm"
                          />
                        </div>

                        <div className="grid grid-cols-3 gap-2 sm:col-span-6 sm:grid-cols-6 sm:items-center">
                          <div className="sm:col-span-2">
                            <Label className="sm:hidden text-[10px] mb-1">Qty</Label>
                            <Input
                              type="text"
                              inputMode="numeric"
                              value={row.qtyStr}
                              onChange={(e) => handleDraftChange(row.id, "qtyStr", e.target.value)}
                              onBlur={handleDraftBlur}
                              aria-label={`Menu item ${idx + 1} qty`}
                              className="h-9 font-mono text-sm"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <Label className="sm:hidden text-[10px] mb-1">Rate</Label>
                            <Input
                              type="text"
                              inputMode="decimal"
                              value={row.rateStr}
                              onChange={(e) => handleDraftChange(row.id, "rateStr", e.target.value)}
                              onBlur={handleDraftBlur}
                              aria-label={`Menu item ${idx + 1} rate`}
                              className="h-9 font-mono text-sm text-amber-300"
                            />
                          </div>
                          <div className="sm:col-span-2 flex flex-col justify-center sm:items-end">
                            <span className="sm:hidden text-[10px] text-slate-400 mb-1">Amount</span>
                            <span className="font-mono text-sm font-bold text-emerald-300 tabular-nums">
                              {formatNpr(rowAmountPaisa)}
                            </span>
                          </div>
                        </div>

                        <div className="sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => handleDeleteItem(row.id)}
                            aria-label={`Remove ${row.name || "item"}`}
                            title="Delete item"
                            className="inline-flex h-9 w-full sm:w-9 items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span className="sm:hidden">Remove</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Live Food / Menu Subtotal Footer */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3.5">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-emerald-200/80">
                Food / Menu Subtotal
              </div>
              <div className="text-2xl font-bold text-emerald-300 tabular-nums">
                {formatNpr(liveSubtotalPaisa)}
              </div>
            </div>
            <Button
              type="button"
              onClick={() => {
                handleDraftBlur();
                onClose();
              }}
              className="w-full sm:w-auto min-w-[110px]"
            >
              Done
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
});
