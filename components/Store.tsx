"use client";

import React, { useMemo, useState, useEffect, useRef } from "react";
import * as XLSX from "xlsx";
import { normalizeType } from "@/lib/helpers";

type Item = {
  Code?: string;
  MMScode?: string;
  Title?: string;
  Saleprice?: number | string | null;
  Type?: string;
  Inventory?: number | string | null;
};

type StockRow = {
  MMScode: string;
  qty: number;
  Code?: string;
  Title?: string;
  Type?: string;
};

type StockUploadResult = {
  updated?: number;
  created?: number;
  needsPrice?: string[];
};

type CompareRow = {
  itemNo: string;
  name: string;
  fileQty: number;
  expectedQty: number;
  soldQty: number;
  storeQty: number | null;
  diff: number;
  missing: boolean;
};

type BarcodeRow = {
  MMScode?: string;
  Code?: string;
  Title?: string;
  Saleprice?: number | string | null;
  quantity: number;
};

type StoreProps = {
  items?: Item[];
  onRefresh?: () => void;
  onCreateItem?: (payload: Item) => Promise<void>;
  onUpdateItem?: (code: string, payload: Item) => Promise<void>;
  onUpdateInventory?: (code: string, inventory: number) => Promise<void>;
  onDeleteItem?: (code: string) => Promise<void>;
  onBulkCreateItems?: (payloads: Item[]) => Promise<void>;
  onUploadStock?: (rows: StockRow[]) => Promise<StockUploadResult>;
  readOnly?: boolean;
  refreshing?: boolean;
};

const TYPE_OPTIONS = ["Book", "Audio", "Photo", "Calendar"];

const toInventory = (v: unknown) => {
  const n = Math.floor(Number(String(v ?? "").replace(/[^\d.-]/g, "").trim()));
  return Number.isFinite(n) ? Math.max(0, n) : 0;
};

// Item names look like: "<Type> <Code>, <Title>"
// e.g. "Photo CV-610-7-00-01, BJ-25 24x30 Baba Ji Canvas Photo"
const parseItemName = (name: unknown, fallbackCode: string) => {
  const raw = String(name ?? "").trim();
  if (!raw) return { Type: "", Code: fallbackCode, Title: "" };

  const commaIdx = raw.indexOf(",");
  const head = (commaIdx >= 0 ? raw.slice(0, commaIdx) : raw).trim();
  const title = commaIdx >= 0 ? raw.slice(commaIdx + 1).trim() : "";

  const parts = head.split(/\s+/).filter(Boolean);
  let type = "";
  let code = "";

  if (parts.length > 1) {
    type = parts[0];
    code = parts.slice(1).join(" ").trim();
  } else if (parts.length === 1) {
    code = parts[0];
  }

  return { Type: type, Code: code || fallbackCode, Title: title };
};

const needsPrice = (it: Item) =>
  it.Saleprice === undefined ||
  it.Saleprice === null ||
  String(it.Saleprice).trim() === "";

function StockCell({
  item,
  onSave,
}: {
  item: Item;
  onSave: (code: string, inventory: number) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState<string>(String(item.Inventory ?? 0));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setVal(String(item.Inventory ?? 0));
  }, [item.Inventory, item.Code, item.MMScode]);

  const startEdit = () => {
    setVal(String(item.Inventory ?? 0));
    setEditing(true);
  };

  const cancelEdit = () => {
    setVal(String(item.Inventory ?? 0));
    setEditing(false);
  };

  const commit = async () => {
    const next = toInventory(val);
    if (next === Number(item.Inventory ?? 0)) {
      cancelEdit();
      return;
    }

    setSaving(true);
    try {
      await onSave(String(item.Code ?? ""), next);
      setEditing(false);
    } catch (e: any) {
      alert(e?.message || "Failed to update inventory.");
      setVal(String(item.Inventory ?? 0));
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        {Number(item.Inventory ?? 0)}
        <button
          className="secondary"
          onClick={startEdit}
          style={{ padding: "2px 8px", fontSize: 12 }}
          title="Edit inventory"
        >
          Edit
        </button>
      </span>
    );
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <input
        type="number"
        min={0}
        value={val}
        disabled={saving}
        autoFocus
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") cancelEdit();
        }}
        style={{
          width: 80,
          height: 32,
          padding: "0 8px",
          border: "1px solid #ccc",
          borderRadius: 6,
          fontSize: 14,
        }}
      />
      <button
        className="primary"
        onClick={commit}
        disabled={saving}
        style={{ padding: "4px 10px", fontSize: 12 }}
        title="Save inventory"
      >
        ✓
      </button>
      <button
        className="secondary"
        onClick={cancelEdit}
        disabled={saving}
        style={{ padding: "4px 10px", fontSize: 12 }}
        title="Cancel"
      >
        ✕
      </button>
    </span>
  );
}

export default function Store({
  items = [],
  onRefresh,
  onCreateItem,
  onUpdateItem,
  onUpdateInventory,
  onDeleteItem,
  onBulkCreateItems,
  onUploadStock,
  readOnly = false,
  refreshing = false,
}: StoreProps) {
  const [query, setQuery] = useState("");
  const [invFilter, setInvFilter] = useState<
    "all" | "0" | "1" | "2" | "3" | "lt"
  >("all");
  const [invLt, setInvLt] = useState("");
  const [stockBusy, setStockBusy] = useState(false);
  const [stockNotice, setStockNotice] = useState<string | null>(null);

  const [compareBusy, setCompareBusy] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareRows, setCompareRows] = useState<CompareRow[]>([]);
  const [compareMessage, setCompareMessage] = useState<string | null>(null);
  const [compareBasis, setCompareBasis] = useState<string>("");
  const compareInputRef = useRef<HTMLInputElement | null>(null);

  const [barcodeOpen, setBarcodeOpen] = useState(false);
  const [barcodeQuery, setBarcodeQuery] = useState("");
  const [barcodeRows, setBarcodeRows] = useState<BarcodeRow[]>([]);
  const [barcodeError, setBarcodeError] = useState<string | null>(null);
  const [barcodePending, setBarcodePending] = useState<Item | null>(null);
  const [barcodePendingQty, setBarcodePendingQty] = useState("1");
  const barcodeSearchRef = useRef<HTMLInputElement | null>(null);
  const barcodeQtyRef = useRef<HTMLInputElement | null>(null);

  const emptyForm = {
    Code: "",
    MMScode: "",
    Title: "",
    Saleprice: "",
    Type: "",
    Inventory: "",
  };

  const [isOpen, setIsOpen] = useState(false);
  const [mode, setMode] = useState<"add" | "edit">("add");
  const [form, setForm] = useState(emptyForm);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmCode, setConfirmCode] = useState<string | null>(null);

  const [importConfirmOpen, setImportConfirmOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [newImportItems, setNewImportItems] = useState<Item[]>([]);
  const [importUpdateItems, setImportUpdateItems] = useState<Item[]>([]);
  const [importUnchangedItems, setImportUnchangedItems] = useState<Item[]>([]);
  const [importDuplicatesInFile, setImportDuplicatesInFile] = useState<Item[]>([]);
  const [importMessage, setImportMessage] = useState<string | null>(null);

  const parseMoney = (v: unknown) => {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number" && Number.isFinite(v)) return v;
    const n = parseFloat(String(v).replace(/[^\d.-]/g, "").trim());
    return Number.isFinite(n) ? n : null;
  };

  const normalizeKeyPart = (v: unknown) => String(v ?? "").trim().toLowerCase();

  const normalizeMms = (v: unknown) => normalizeKeyPart(v).replace(/\.0$/, "");

  const itemChanged = (prev: Item, next: Item) => {
    const samePrice =
      (parseMoney(prev.Saleprice) ?? null) ===
      (parseMoney(next.Saleprice) ?? null);
    const sameInventory =
      toInventory(prev.Inventory) === toInventory(next.Inventory);
    const sameTitle =
      String(prev.Title ?? "").trim() === String(next.Title ?? "").trim();
    const sameType =
      String(prev.Type ?? "").trim() === String(next.Type ?? "").trim();

    return !(samePrice && sameInventory && sameTitle && sameType);
  };

  const getCompositeKey = (code: unknown, mms: unknown) =>
    `${normalizeKeyPart(mms)}|${normalizeKeyPart(code)}`;

  const itemKeySet = useMemo(
    () => new Set(items.map((it) => getCompositeKey(it.Code, it.MMScode))),
    [items]
  );

  const storeByComposite = useMemo(() => {
    const map = new Map<string, Item>();
    for (const it of items) {
      const key = getCompositeKey(it.Code, it.MMScode);
      if (!map.has(key)) map.set(key, it);
    }
    return map;
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();

    let list = q
      ? items.filter((it) => {
          const code = String(it.Code ?? "").toLowerCase();
          const mms = String(it.MMScode ?? "").toLowerCase();
          const title = String(it.Title ?? "").toLowerCase();
          const type = String(it.Type ?? "").toLowerCase();

          return (
            code.includes(q) ||
            mms.includes(q) ||
            title.includes(q) ||
            type.includes(q)
          );
        })
      : [...items];

    if (invFilter === "lt") {
      const lt = Number(invLt);
      if (invLt.trim() !== "" && Number.isFinite(lt)) {
        list = list.filter((it) => toInventory(it.Inventory) < lt);
      }
    } else if (invFilter !== "all") {
      const target = Number(invFilter);
      list = list.filter((it) => toInventory(it.Inventory) === target);
    }

    // Items still missing a sale price float to the top.
    return list.sort(
      (a, b) => (needsPrice(a) ? 0 : 1) - (needsPrice(b) ? 0 : 1)
    );
  }, [items, query, invFilter, invLt]);

  const missingPriceItems = useMemo(
    () => items.filter((it) => needsPrice(it)),
    [items]
  );

  const barcodeMatches = useMemo(() => {
    const q = barcodeQuery.trim().toLowerCase();
    if (!q) return [];
    return items
      .filter((it) => {
        const mms = String(it.MMScode ?? "").toLowerCase();
        const code = String(it.Code ?? "").toLowerCase();
        return mms.includes(q) || code.includes(q);
      })
      .slice(0, 25);
  }, [items, barcodeQuery]);

  const barcodeKey = (it: { MMScode?: string; Code?: string }) =>
    normalizeMms(it.MMScode) || normalizeKeyPart(it.Code);

  const focusBarcodeSearch = () => {
    requestAnimationFrame(() => {
      barcodeSearchRef.current?.focus();
      barcodeSearchRef.current?.select();
    });
  };

  useEffect(() => {
    if (barcodeOpen && barcodePending) {
      requestAnimationFrame(() => {
        barcodeQtyRef.current?.focus();
        barcodeQtyRef.current?.select();
      });
    }
  }, [barcodeOpen, barcodePending]);

  const addBarcodeItem = (it: Item) => {
    const key = barcodeKey(it);
    if (!key) return;
    if (barcodeRows.some((r) => barcodeKey(r) === key)) {
      setBarcodePending(null);
      setBarcodeError("This item is already in the barcode file.");
      focusBarcodeSearch();
      return;
    }
    setBarcodePending(it);
    setBarcodePendingQty("1");
    setBarcodeQuery("");
    setBarcodeError(null);
  };

  const confirmBarcodePending = () => {
    if (!barcodePending) return;
    const it = barcodePending;
    const qty = Math.max(1, Math.floor(Number(barcodePendingQty) || 1));
    setBarcodeRows((prev) => [
      {
        MMScode: it.MMScode ?? "",
        Code: it.Code ?? "",
        Title: it.Title ?? "",
        Saleprice: it.Saleprice ?? null,
        quantity: qty,
      },
      ...prev,
    ]);
    setBarcodePending(null);
    setBarcodePendingQty("1");
    setBarcodeError(null);
    focusBarcodeSearch();
  };

  const cancelBarcodePending = () => {
    setBarcodePending(null);
    setBarcodePendingQty("1");
    setBarcodeError(null);
    focusBarcodeSearch();
  };

  const addBarcodeFromQuery = () => {
    const q = barcodeQuery.trim().toLowerCase();
    if (!q) {
      setBarcodeError("Enter an MMS code to search.");
      return;
    }
    const exact = items.find(
      (it) =>
        String(it.MMScode ?? "").trim().toLowerCase() === q ||
        String(it.Code ?? "").trim().toLowerCase() === q
    );
    if (exact) {
      addBarcodeItem(exact);
      return;
    }
    if (barcodeMatches.length === 1) {
      addBarcodeItem(barcodeMatches[0]);
      return;
    }
    setBarcodeError(
      barcodeMatches.length === 0
        ? "No item matches that MMS code."
        : "Multiple items match — pick one from the list below."
    );
  };

  const removeBarcodeItem = (idx: number) => {
    setBarcodeRows((prev) => prev.filter((_, i) => i !== idx));
    setBarcodeError(null);
  };

  const updateBarcodeQty = (idx: number, value: string) => {
    const qty = Math.max(1, Math.floor(Number(value) || 1));
    setBarcodeRows((prev) =>
      prev.map((r, i) => (i === idx ? { ...r, quantity: qty } : r))
    );
  };

  const openBarcode = () => {
    setBarcodeError(null);
    setBarcodeOpen(true);
  };

  const closeBarcode = () => {
    setBarcodeOpen(false);
    setBarcodeQuery("");
    setBarcodeRows([]);
    setBarcodeError(null);
    setBarcodePending(null);
    setBarcodePendingQty("1");
  };

  const exportBarcodeCsv = () => {
    if (barcodeRows.length === 0) {
      setBarcodeError("Add at least one item before exporting.");
      return;
    }

    const headers = ["MMS code", "Code", "Title", "Sale price", "Quantity"];
    const data = barcodeRows.map((r) => [
      r.MMScode ?? "",
      r.Code ?? "",
      r.Title ?? "",
      parseMoney(r.Saleprice) ?? "",
      r.quantity,
    ]);

    const escape = (cell: unknown) => {
      const s = String(cell ?? "");
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const csv = [headers, ...data]
      .map((row) => row.map(escape).join(","))
      .join("\r\n");

    const blob = new Blob(["\uFEFF" + csv], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `barcode-file-${new Date().toISOString().split("T")[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const downloadExcel = async () => {
    // Export the latest inventory so the file reflects stock already reduced
    // by billing, even if this tab has not been refreshed.
    let liveItems: Item[] = items;
    try {
      const res = await fetch(`/api/items`, {
        credentials: "include",
        cache: "no-store",
      });
      if (res.ok) {
        const fresh = await res.json();
        if (Array.isArray(fresh)) liveItems = fresh;
      }
    } catch {
      // fall back to the items prop
    }

    const headers: Array<
      "Code" | "MMScode" | "Title" | "Saleprice" | "Type" | "Inventory"
    > = ["Code", "MMScode", "Title", "Saleprice", "Type", "Inventory"];

    const rows: Array<{
      Code: string;
      MMScode: string;
      Title: string;
      Saleprice: number | null;
      Type: string;
      Inventory: number;
    }> = liveItems.map((it) => ({
      Code: it.Code ?? "",
      MMScode: it.MMScode ?? "",
      Title: it.Title ?? "",
      Saleprice: parseMoney(it.Saleprice),
      Type: it.Type ?? "",
      Inventory: toInventory(it.Inventory),
    }));

    const ws = XLSX.utils.aoa_to_sheet([headers]);

    XLSX.utils.sheet_add_json(ws, rows, {
      header: headers,
      skipHeader: true,
      origin: "A2",
    });

    if (ws["!ref"]) {
      const range = XLSX.utils.decode_range(ws["!ref"]);
      for (let R = range.s.r + 1; R <= range.e.r; R++) {
        const ref = XLSX.utils.encode_cell({ r: R, c: 3 });
        const rowIdx = R - 1;
        const v = rows[rowIdx]?.Saleprice;

        if (typeof v === "number" && Number.isFinite(v)) {
          ws[ref] = ws[ref] || {};
          ws[ref].v = v;
          ws[ref].t = "n";
          ws[ref].z = "#,##0.00";
        } else if (ws[ref]) {
          ws[ref].v = "";
          ws[ref].t = "s";
        }
      }
    }

    ws["!cols"] = headers.map((key) => ({
      wch:
        Math.min(
          60,
          Math.max(key.length, ...rows.map((r) => String(r[key] ?? "").length)) + 2
        ),
    }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "StoreItems");

    const today = new Date().toISOString().split("T")[0];
    XLSX.writeFile(wb, `store-items-${today}.xlsx`);
  };

  const createItemDefault = async (payload: Item) => {
    const res = await fetch(`/api/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`Create failed (${res.status})`);
  };

  const updateItemDefault = async (code: string, payload: Item) => {
    const res = await fetch(`/api/items/${encodeURIComponent(code)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`Update failed (${res.status})`);
  };

  const deleteItemDefault = async (code: string) => {
    const res = await fetch(`/api/items/${encodeURIComponent(code)}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (!res.ok) throw new Error(`Delete failed (${res.status})`);
  };

  const bulkCreateItemsDefault = async (payloads: Item[]) => {
    const res = await fetch(`/api/items/bulk`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ items: payloads }),
    });

    const data = await res.json().catch(() => null);

    if (!res.ok) {
      throw new Error(data?.error || `Bulk import failed (${res.status})`);
    }
  };

  const updateInventoryDefault = async (code: string, inventory: number) => {
    const res = await fetch(`/api/items/${encodeURIComponent(code)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ Inventory: inventory }),
    });
    if (!res.ok) throw new Error(`Inventory update failed (${res.status})`);
  };

  const uploadStockDefault = async (rows: StockRow[]) => {
    const res = await fetch(`/api/items/stock`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ rows }),
    });

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error || `Stock upload failed (${res.status})`);
    }
    return data as StockUploadResult;
  };

  const createItem = onCreateItem || createItemDefault;
  const updateItem = onUpdateItem || updateItemDefault;
  const updateInventory = onUpdateInventory || updateInventoryDefault;
  const deleteItem = onDeleteItem || deleteItemDefault;
  const bulkCreateItems = onBulkCreateItems || bulkCreateItemsDefault;
  const uploadStock = onUploadStock || uploadStockDefault;

  const openAdd = () => {
    setMode("add");
    setForm(emptyForm);
    setErr(null);
    setIsOpen(true);
  };

  const openEdit = (it: Item) => {
    setMode("edit");
    setForm({
      Code: it.Code ?? "",
      MMScode: it.MMScode ?? "",
      Title: it.Title ?? "",
      Saleprice: it.Saleprice ?? "",
      Type: it.Type ?? "",
      Inventory: it.Inventory ?? "",
    } as typeof emptyForm);
    setErr(null);
    setIsOpen(true);
  };

  const closeModal = () => {
    if (!busy) setIsOpen(false);
  };

  const onFormChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>
  ) => {
    const { name, value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
  };

  const validate = () => {
    if (!String(form.Code || "").trim()) return "Code is required.";

    if (
      mode === "add" &&
      itemKeySet.has(getCompositeKey(form.Code, form.MMScode))
    ) {
      return `Item with MMS Code "${form.MMScode}" and Code "${form.Code}" already exists.`;
    }

    if (
      String(form.Saleprice).trim() !== "" &&
      parseMoney(form.Saleprice) === null
    ) {
      return "Saleprice must be a number (or leave blank).";
    }

    if (String(form.Inventory).trim() !== "") {
      const n = Number(String(form.Inventory).trim());
      if (!Number.isFinite(n) || n < 0) {
        return "Inventory must be a non-negative number (or leave blank).";
      }
    }

    return null;
  };

  const onSubmit = async (e?: React.FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    const v = validate();
    if (v) {
      setErr(v);
      return;
    }

    setBusy(true);
    setErr(null);

    try {
      const payload: Item = {
        Code: String(form.Code).trim(),
        MMScode: String(form.MMScode || "").trim(),
        Title: String(form.Title || "").trim(),
        Saleprice:
          String(form.Saleprice).trim() === ""
            ? null
            : parseMoney(form.Saleprice),
        Type: normalizeType(form.Type),
        Inventory:
          String(form.Inventory).trim() === ""
            ? undefined
            : toInventory(form.Inventory),
      };

      if (mode === "add") {
        await createItem(payload);
      } else {
        await updateItem(payload.Code || "", payload);
      }

      setIsOpen(false);
      if (typeof onRefresh === "function") onRefresh();
    } catch (e: any) {
      setErr(e.message || "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const handleImportWithComparison = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    try {
      setImportMessage(null);

      const file = e.target.files?.[0];
      if (!file) return;

      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: "array" });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];

      const rawRows = XLSX.utils.sheet_to_json<Record<string, any>>(firstSheet, {
        defval: "",
      });

      if (!rawRows.length) {
        alert("The uploaded file is empty.");
        e.target.value = "";
        return;
      }

      const parsedRows: Item[] = rawRows.map((row) => ({
        Code: String(row.Code ?? "").trim(),
        MMScode: String(row.MMScode ?? row["MMS Code"] ?? "").trim(),
        Title: String(row.Title ?? "").trim(),
        Saleprice:
          String(row.Saleprice ?? "").trim() === ""
            ? null
            : parseMoney(row.Saleprice),
        Type: normalizeType(row.Type),
        Inventory: toInventory(row.Inventory ?? row.Stock ?? row.stock ?? 0),
      }));

      const seenUploadKeys = new Set<string>();
      const newItems: Item[] = [];
      const updateItems: Item[] = [];
      const unchangedItems: Item[] = [];
      const duplicateItemsInFile: Item[] = [];

      for (const row of parsedRows) {
        const code = String(row.Code ?? "").trim();
        const mms = String(row.MMScode ?? "").trim();

        if (!code && !mms) continue;

        const key = getCompositeKey(code, mms);

        if (seenUploadKeys.has(key)) {
          duplicateItemsInFile.push(row);
          continue;
        }

        seenUploadKeys.add(key);

        const existing = storeByComposite.get(key);

        if (!existing) {
          newItems.push(row);
        } else if (itemChanged(existing, row)) {
          updateItems.push(row);
        } else {
          unchangedItems.push(row);
        }
      }

      setNewImportItems(newItems);
      setImportUpdateItems(updateItems);
      setImportUnchangedItems(unchangedItems);
      setImportDuplicatesInFile(duplicateItemsInFile);

      if (newItems.length === 0 && updateItems.length === 0) {
        alert(
          `Nothing to update — all ${unchangedItems.length} item(s) in the file already match the store.`
        );
        e.target.value = "";
        return;
      }

      setImportConfirmOpen(true);
    } catch (error: any) {
      alert(error?.message || "Failed to read uploaded file.");
    } finally {
      e.target.value = "";
    }
  };

  const closeImportConfirm = () => {
    if (!importBusy) {
      setImportConfirmOpen(false);
      setNewImportItems([]);
      setImportUpdateItems([]);
      setImportUnchangedItems([]);
      setImportDuplicatesInFile([]);
      setImportMessage(null);
    }
  };

  const confirmImportItems = async () => {
    const toSave = [...newImportItems, ...importUpdateItems];
    if (!toSave.length) return;

    setImportBusy(true);
    setImportMessage(null);

    try {
      await bulkCreateItems(toSave);

      const added = newImportItems.length;
      const updated = importUpdateItems.length;

      setImportConfirmOpen(false);
      setNewImportItems([]);
      setImportUpdateItems([]);
      setImportUnchangedItems([]);
      setImportDuplicatesInFile([]);
      if (typeof onRefresh === "function") onRefresh();

      const parts: string[] = [];
      if (added) parts.push(`${added} added`);
      if (updated) parts.push(`${updated} updated`);
      alert(`✅ Import complete: ${parts.join(", ")}.`);
    } catch (error: any) {
      setImportMessage(error?.message || "Import failed.");
    } finally {
      setImportBusy(false);
    }
  };

  const handleStockUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setStockBusy(true);
    setStockNotice(null);

    const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();

    try {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: "array" });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];

      const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        raw: true,
        defval: "",
        blankrows: false,
      });

      let headerIdx = -1;
      let colItemNo = -1;
      let colItemName = -1;
      let colQty = -1;

      for (let r = 0; r < grid.length; r++) {
        const row = (grid[r] || []).map(norm);
        const iNo = row.indexOf("item no");
        const iQty = row.indexOf("quantity");
        if (iNo >= 0 && iQty >= 0) {
          headerIdx = r;
          colItemNo = iNo;
          colQty = iQty;
          colItemName = row.indexOf("item name");
          break;
        }
      }

      if (headerIdx < 0) {
        throw new Error(
          "Could not find 'Item No' and 'Quantity' columns in the file."
        );
      }

      const rows: StockRow[] = [];

      for (let r = headerIdx + 1; r < grid.length; r++) {
        const row = grid[r] || [];
        const itemNo = String(row[colItemNo] ?? "").trim();
        const qty = Math.floor(
          Number(String(row[colQty] ?? "").replace(/[^\d.-]/g, "")) || 0
        );

        if (!itemNo || qty <= 0) continue;

        const itemName = colItemName >= 0 ? row[colItemName] : "";
        const parsed = parseItemName(itemName, itemNo);

        rows.push({
          MMScode: itemNo,
          qty,
          Code: parsed.Code,
          Title: parsed.Title,
          Type: parsed.Type,
        });
      }

      if (rows.length === 0) {
        throw new Error("No valid stock rows found in the file.");
      }

      const result = await uploadStock(rows);
      const updated = result?.updated ?? 0;
      const created = result?.created ?? 0;
      const needsPrice = result?.needsPrice ?? [];

      let msg = `✅ Stock updated: ${updated} item(s) increased`;
      if (created > 0) msg += `, ${created} new item(s) added`;
      msg += ".";
      if (needsPrice.length > 0) {
        msg += ` ⚠️ Please add sale price for: ${needsPrice.join(", ")}`;
      }

      setStockNotice(msg);
      alert(msg);
      if (typeof onRefresh === "function") onRefresh();
    } catch (error: any) {
      alert(error?.message || "Failed to upload stock file.");
    } finally {
      setStockBusy(false);
    }
  };

  const handleCompareUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setCompareBusy(true);
    setCompareMessage(null);

    try {
      const data = await file.arrayBuffer();
      const workbook = XLSX.read(data, { type: "array" });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];

      const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        raw: true,
        defval: "",
        blankrows: false,
      });

      const norm = (v: unknown) =>
        String(v ?? "")
          .trim()
          .toLowerCase()
          .replace(/\s+/g, " ");

      const ITEM_HEADERS = [
        "item number",
        "item no",
        "itemno",
        "mms code",
        "mmsscode",
        "code",
      ];
      const CLOSING_HEADERS = [
        "closing qty",
        "closing quantity",
        "closing stock",
        "closing balance",
        "balance qty",
        "balance quantity",
        "net qty",
        "net quantity",
        "available qty",
      ];
      const OPENING_HEADERS = [
        "opening qty",
        "opening quantity",
        "opening stock",
        "opening balance",
      ];

      let headerIdx = -1;
      let colItemNo = -1;
      let colItemName = -1;
      let colClosing = -1;
      let colOpening = -1;

      for (let r = 0; r < grid.length; r++) {
        const row = (grid[r] || []).map(norm);
        const iNo = row.findIndex((c) => ITEM_HEADERS.includes(c));
        if (iNo < 0) continue;
        const iClosing = row.findIndex((c) => CLOSING_HEADERS.includes(c));
        const iOpening = row.findIndex((c) => OPENING_HEADERS.includes(c));
        if (iClosing < 0 && iOpening < 0) continue;

        headerIdx = r;
        colItemNo = iNo;
        colClosing = iClosing;
        colOpening = iOpening;
        colItemName = row.findIndex((c) =>
          ["item", "item name", "title"].includes(c)
        );
        break;
      }

      if (headerIdx < 0) {
        throw new Error(
          "Could not find 'Item Number' and 'Opening Qty' / 'Closing Qty' columns in the file."
        );
      }

      // Compare against the latest store data. The items prop can be stale
      // when bills were saved in another session, and inventory is reduced
      // by billing, so always fetch a fresh copy here.
      let liveItems: Item[] = items;
      try {
        const res = await fetch(`/api/items`, {
          credentials: "include",
          cache: "no-store",
        });
        if (res.ok) {
          const fresh = await res.json();
          if (Array.isArray(fresh)) liveItems = fresh;
        }
      } catch {
        // fall back to the items prop
      }

      // When the file only has Opening Qty, reconcile it with the billing
      // quantity already deducted from store inventory so sales are not
      // reported as discrepancies.
      const soldByKey = new Map<string, number>();
      let billsLoaded = false;

      if (colClosing < 0) {
        try {
          const res = await fetch(`/api/bills`, {
            credentials: "include",
            cache: "no-store",
          });
          if (res.ok) {
            const bills = await res.json();
            if (Array.isArray(bills)) {
              billsLoaded = true;
              for (const bill of bills) {
                for (const it of bill?.items || []) {
                  const qty = Math.max(0, Math.floor(Number(it?.qty) || 0));
                  if (!qty) continue;
                  const keys = [
                    normalizeMms(it?.MMScode),
                    normalizeKeyPart(it?.Code),
                  ];
                  for (const key of keys) {
                    if (key) soldByKey.set(key, (soldByKey.get(key) || 0) + qty);
                  }
                }
              }
            }
          }
        } catch {
          // compare with raw opening qty if bills cannot be loaded
        }
      }

      const storeByMmsLive = new Map<string, Item>();
      const storeByCodeLive = new Map<string, Item>();
      for (const it of liveItems) {
        const mms = normalizeMms(it.MMScode);
        if (mms && !storeByMmsLive.has(mms)) storeByMmsLive.set(mms, it);
        const code = normalizeKeyPart(it.Code);
        if (code && !storeByCodeLive.has(code)) storeByCodeLive.set(code, it);
      }

      const useClosing = colClosing >= 0;
      const colQty = useClosing ? colClosing : colOpening;

      setCompareBasis(
        useClosing
          ? "Closing Qty (file) ↔ Inventory (store)"
          : billsLoaded
          ? "Opening Qty (file) − Billed Qty ↔ Inventory (store)"
          : "Opening Qty (file) ↔ Inventory (store)"
      );

      const rows: CompareRow[] = [];

      for (let r = headerIdx + 1; r < grid.length; r++) {
        const row = grid[r] || [];
        const itemNo = String(row[colItemNo] ?? "").trim();
        if (!itemNo) continue;
        if (norm(itemNo).includes("summary")) continue;

        const name =
          colItemName >= 0 ? String(row[colItemName] ?? "").trim() : "";
        const fileQty = Math.max(
          0,
          Math.floor(
            Number(String(row[colQty] ?? "").replace(/[^\d.-]/g, "")) || 0
          )
        );

        const keyMms = normalizeMms(itemNo);
        const keyCode = normalizeKeyPart(itemNo);
        const storeItem =
          storeByMmsLive.get(keyMms) || storeByCodeLive.get(keyCode);

        const soldQty = useClosing
          ? 0
          : soldByKey.get(keyMms) ?? soldByKey.get(keyCode) ?? 0;
        const expectedQty = useClosing ? fileQty : Math.max(0, fileQty - soldQty);

        if (!storeItem) {
          rows.push({
            itemNo,
            name,
            fileQty,
            expectedQty,
            soldQty,
            storeQty: null,
            diff: expectedQty,
            missing: true,
          });
        } else {
          const storeQty = Number(storeItem.Inventory ?? 0);
          const diff = expectedQty - storeQty;
          if (diff !== 0) {
            rows.push({
              itemNo,
              name: String(storeItem.Title ?? "") || name,
              fileQty,
              expectedQty,
              soldQty,
              storeQty,
              diff,
              missing: false,
            });
          }
        }
      }

      if (rows.length === 0) {
        setCompareMessage("✅ No discrepancies found — file matches the store.");
        setCompareRows([]);
        setCompareOpen(true);
        return;
      }

      setCompareRows(rows);
      setCompareOpen(true);
    } catch (error: any) {
      alert(error?.message || "Failed to read compare file.");
    } finally {
      setCompareBusy(false);
    }
  };

  const openDeleteConfirm = (code?: string) => {
    if (!code) return;
    setConfirmCode(code);
    setConfirmOpen(true);
  };

  const closeDeleteConfirm = () => {
    if (!busy) {
      setConfirmOpen(false);
      setConfirmCode(null);
    }
  };

  const confirmDelete = async () => {
    if (!confirmCode) return;
    setBusy(true);
    try {
      await deleteItem(confirmCode);
      if (typeof onRefresh === "function") onRefresh();
    } catch (e: any) {
      alert(e.message || "Delete failed.");
    } finally {
      setBusy(false);
      setConfirmOpen(false);
      setConfirmCode(null);
    }
  };

  const onDelete = (code?: string) => {
    if (!code) return;
    openDeleteConfirm(code);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (isOpen) closeModal();
        if (confirmOpen) closeDeleteConfirm();
        if (importConfirmOpen) closeImportConfirm();
        if (compareOpen) setCompareOpen(false);
        if (barcodeOpen) closeBarcode();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, confirmOpen, importConfirmOpen, compareOpen, barcodeOpen, busy, importBusy]);

  return (
    <div className="container">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          marginBottom: 12,
        }}
      >
        <h3 style={{ margin: 0 }}>
          📦 Store{readOnly ? " — Read Only" : ""}
        </h3>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {!readOnly && (
            <>
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#0d6efd",
                  whiteSpace: "nowrap",
                }}
              >
                Import / Update:
                <input
                  type="file"
                  accept=".xlsx, .xls"
                  onChange={handleImportWithComparison}
                  title="Re-upload the downloaded Store items file to add new items or update prices and stock"
                />
              </label>
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 13,
                  fontWeight: 600,
                  color: "#0d6efd",
                  whiteSpace: "nowrap",
                }}
              >
                Stock In:
                <input
                  type="file"
                  accept=".csv, .xlsx, .xls"
                  onChange={handleStockUpload}
                  disabled={stockBusy}
                  title="Upload stock receipt (Item No + Quantity)"
                />
              </label>
            </>
          )}
          {typeof onRefresh === "function" && (
            <button
              onClick={onRefresh}
              className="primary"
              disabled={refreshing}
            >
              {refreshing ? "Refreshing…" : "Refresh Items"}
            </button>
          )}
          <input
            ref={compareInputRef}
            type="file"
            accept=".csv, .xlsx, .xls"
            style={{ display: "none" }}
            onChange={handleCompareUpload}
          />
          <button
            onClick={() => compareInputRef.current?.click()}
            className="secondary"
            style={{ backgroundColor: "#7b1fa2", color: "white" }}
            disabled={compareBusy}
            title="Compare the latest stock report (Item Number + Opening/Closing Qty) with the updated store inventory after billing"
          >
            {compareBusy ? "Comparing…" : "Compare File"}
          </button>
          <button
            onClick={downloadExcel}
            className="secondary"
            style={{ backgroundColor: "green", color: "white" }}
          >
            Download Items (Excel)
          </button>
          {!readOnly && (
            <button
              onClick={openAdd}
              className="secondary"
              style={{ backgroundColor: "#0d6efd", color: "white" }}
            >
              + Add Item
            </button>
          )}
        </div>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          marginBottom: 12,
        }}
      >
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by Code / MMS / Title / Type"
          style={{
            height: 36,
            padding: "0 10px",
            border: "1px solid #ccc",
            borderRadius: 6,
            minWidth: 260,
          }}
        />
        <button
          onClick={() => setQuery("")}
          className="secondary"
          style={{ backgroundColor: "red", color: "white" }}
        >
          Clear
        </button>

        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            marginLeft: 8,
            whiteSpace: "nowrap",
          }}
        >
          <b>Inventory:</b>
          <select
            value={invFilter}
            onChange={(e) =>
              setInvFilter(e.target.value as typeof invFilter)
            }
            style={{
              height: 36,
              padding: "0 8px",
              border: "1px solid #ccc",
              borderRadius: 6,
            }}
          >
            <option value="all">All</option>
            <option value="0">= 0</option>
            <option value="1">= 1</option>
            <option value="2">= 2</option>
            <option value="3">= 3</option>
            <option value="lt">Less than…</option>
          </select>
        </label>

        {invFilter === "lt" && (
          <input
            type="number"
            min={0}
            value={invLt}
            onChange={(e) => setInvLt(e.target.value)}
            placeholder="e.g. 5"
            style={{
              height: 36,
              width: 90,
              padding: "0 10px",
              border: "1px solid #ccc",
              borderRadius: 6,
            }}
          />
        )}

        {(invFilter !== "all" || invLt.trim() !== "" || query) && (
          <button
            onClick={() => {
              setQuery("");
              setInvFilter("all");
              setInvLt("");
            }}
            className="secondary"
            title="Clear search and inventory filters"
          >
            Reset Filters
          </button>
        )}

        {!readOnly && (
          <button
            onClick={openBarcode}
            className="secondary"
            style={{
              backgroundColor: "#00695c",
              color: "white",
              marginLeft: "auto",
            }}
            title="Search items by MMS code and export a barcode CSV for printing"
          >
            Barcode file
          </button>
        )}
      </div>

      <div style={{ margin: "10px 0", fontWeight: 600 }}>
        Items in store: {items.length} | Showing: {filtered.length}
      </div>

      {missingPriceItems.length > 0 && (
        <div
          style={{
            margin: "0 0 10px",
            padding: "8px 12px",
            borderRadius: 8,
            background: "#fff3cd",
            border: "1px solid #ffe69c",
            color: "#664d03",
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          ⚠️ {missingPriceItems.length} item(s) need a sale price. Click “Set
          price” in the Sale Price column to add it.
        </div>
      )}

      {stockNotice && (
        <div
          style={{
            margin: "0 0 10px",
            padding: "10px 12px",
            borderRadius: 8,
            background: "#d1e7dd",
            border: "1px solid #badbcc",
            color: "#0f5132",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: 12,
          }}
        >
          <span style={{ fontSize: 13 }}>{stockNotice}</span>
          <button
            className="secondary"
            style={{ padding: "2px 8px" }}
            onClick={() => setStockNotice(null)}
          >
            ✕
          </button>
        </div>
      )}

      <div
        style={{
          overflow: "auto",
          maxHeight: "60vh",
          border: "1px solid #eee",
          borderRadius: 8,
        }}
      >
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead
            style={{
              position: "sticky",
              top: 0,
              textAlign: "center",
              zIndex: 1,
              background: "white",
              color: "#000",
            }}
          >
            <tr>
              <th style={th}>#</th>
              <th style={th}>Code</th>
              <th style={th}>MMS Code</th>
              <th style={th}>Title</th>
              <th style={th}>Sale Price</th>
              <th style={th}>Inventory</th>
              <th style={th}>Type</th>
              {!readOnly && <th style={th}>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {filtered.map((it, idx) => (
              <tr
                key={`${it.MMScode ?? ""}-${it.Code ?? ""}-${idx}`}
                style={{ borderTop: "1px solid #f1f1f1" }}
              >
                <td style={td}>{idx + 1}</td>
                <td style={tdMono}>{it.Code}</td>
                <td style={tdMono}>{it.MMScode}</td>
                <td style={td}>{it.Title}</td>
                <td style={td}>
                  {it.Saleprice !== undefined &&
                  it.Saleprice !== null &&
                  String(it.Saleprice) !== "" ? (
                    `₹${Number(it.Saleprice).toFixed(2)}`
                  ) : readOnly ? (
                    "—"
                  ) : (
                    <button
                      className="secondary"
                      onClick={() => openEdit(it)}
                      style={{
                        backgroundColor: "#ff9800",
                        color: "white",
                        padding: "4px 8px",
                        fontSize: 12,
                      }}
                      title="Add sale price"
                    >
                      Set price
                    </button>
                  )}
                </td>
                <td style={td}>
                  {readOnly ? (
                    Number(it.Inventory ?? 0)
                  ) : (
                    <StockCell
                      item={it}
                      onSave={async (code, inventory) => {
                        await updateInventory(code, inventory);
                        if (typeof onRefresh === "function") onRefresh();
                      }}
                    />
                  )}
                </td>
                <td style={td}>{it.Type}</td>
                {!readOnly && (
                  <td style={{ ...td, whiteSpace: "nowrap" }}>
                    <button
                      className="secondary"
                      onClick={() => openEdit(it)}
                      style={{ marginRight: 6 }}
                    >
                      Edit
                    </button>
                    <button
                      className="secondary"
                      onClick={() => onDelete(it.Code)}
                      style={{ backgroundColor: "#dc3545", color: "white" }}
                      disabled={busy}
                      title="Delete"
                    >
                      Delete
                    </button>
                  </td>
                )}
              </tr>
            ))}

            {filtered.length === 0 && (
              <tr>
                <td
                  colSpan={readOnly ? 7 : 8}
                  style={{ ...td, textAlign: "center", padding: 24 }}
                >
                  No items match your search.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {isOpen && (
        <div style={backdropStyle} onMouseDown={closeModal}>
          <div
            style={modalStyle}
            onMouseDown={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <h4 style={{ margin: 0 }}>
                {mode === "add" ? "Add Item" : "Edit Item"}
              </h4>
              <button onClick={closeModal} className="secondary">
                ✕
              </button>
            </div>

            {err && (
              <div style={{ marginTop: 8, color: "#b00020", fontSize: 13 }}>
                {err}
              </div>
            )}

            <form onSubmit={onSubmit} style={{ marginTop: 12 }}>
              <div style={row}>
                <label style={label}>
                  Code<span style={{ color: "#b00020" }}> *</span>
                </label>
                <input
                  name="Code"
                  value={form.Code}
                  onChange={onFormChange}
                  placeholder="Code"
                  style={input}
                  disabled={mode === "edit"}
                />
              </div>

              <div style={row}>
                <label style={label}>MMS Code</label>
                <input
                  name="MMScode"
                  value={form.MMScode}
                  onChange={onFormChange}
                  placeholder="MMS code"
                  style={input}
                />
              </div>

              <div style={row}>
                <label style={label}>Title</label>
                <input
                  name="Title"
                  value={form.Title}
                  onChange={onFormChange}
                  placeholder="Item title"
                  style={input}
                />
              </div>

              <div style={row}>
                <label style={label}>Sale Price</label>
                <input
                  name="Saleprice"
                  value={form.Saleprice}
                  onChange={onFormChange}
                  placeholder="e.g. 199.99"
                  style={input}
                  inputMode="decimal"
                />
              </div>

              <div style={row}>
                <label style={label}>Inventory (stock)</label>
                <input
                  name="Inventory"
                  value={form.Inventory}
                  onChange={onFormChange}
                  placeholder="e.g. 50"
                  style={input}
                  inputMode="numeric"
                  min={0}
                  type="number"
                />
              </div>

              <div style={row}>
                <label style={label}>Type</label>
                <select
                  name="Type"
                  value={form.Type}
                  onChange={onFormChange}
                  style={{ ...input, height: 38 }}
                >
                  <option value="">— Select —</option>
                  {TYPE_OPTIONS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                  {form.Type && !TYPE_OPTIONS.includes(form.Type) && (
                    <option value={form.Type}>{form.Type} (custom)</option>
                  )}
                </select>
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: 8,
                  marginTop: 14,
                }}
              >
                <button
                  type="button"
                  className="secondary"
                  onClick={closeModal}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="primary"
                  disabled={busy}
                  style={{ backgroundColor: "#0d6efd", color: "white" }}
                >
                  {busy ? "Saving..." : mode === "add" ? "Add" : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmOpen && (
        <div style={backdropStyle} onMouseDown={closeDeleteConfirm}>
          <div
            style={confirmModalStyle}
            onMouseDown={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            aria-describedby="confirm-desc"
          >
            <h4 id="confirm-title" style={{ margin: 0 }}>
              Delete Item
            </h4>
            <p id="confirm-desc" style={confirmText}>
              Are you sure you want to delete item with Code{" "}
              <span
                style={{
                  fontFamily:
                    "ui-monospace, Menlo, Monaco, Consolas, monospace",
                }}
              >
                {confirmCode}
              </span>
              ? This action cannot be undone.
            </p>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                marginTop: 10,
              }}
            >
              <button
                type="button"
                className="secondary"
                onClick={closeDeleteConfirm}
                style={cancelBtn}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                onClick={confirmDelete}
                style={dangerBtn}
                disabled={busy}
              >
                {busy ? "Deleting..." : "Confirm Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {importConfirmOpen && (
        <div style={backdropStyle} onMouseDown={closeImportConfirm}>
          <div
            style={{ ...confirmModalStyle, width: "min(700px, 100%)" }}
            onMouseDown={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <h4 style={{ margin: 0 }}>Import / Update Store Items</h4>

            <p style={{ ...confirmText, marginTop: 12 }}>
              Based on <strong>MMScode + Code</strong>:
              <br />
              <strong>{newImportItems.length}</strong> new item(s) will be added.
              <br />
              <strong>{importUpdateItems.length}</strong> existing item(s) will be
              updated (price / stock / title / type).
              {importUnchangedItems.length > 0 && (
                <>
                  <br />
                  <strong>{importUnchangedItems.length}</strong> item(s) are
                  unchanged and will be skipped.
                </>
              )}
              {importDuplicatesInFile.length > 0 && (
                <>
                  <br />
                  <strong>{importDuplicatesInFile.length}</strong> duplicate row(s)
                  inside the file will be skipped.
                </>
              )}
              <br />
              Do you want to apply these changes?
            </p>

            {importUpdateItems.length > 0 && (
              <div
                style={{
                  marginTop: 12,
                  maxHeight: 160,
                  overflow: "auto",
                  border: "1px solid #eee",
                  borderRadius: 8,
                  padding: 8,
                  fontSize: 13,
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 6 }}>
                  Existing items to be updated
                </div>
                {importUpdateItems.map((it, idx) => (
                  <div key={`update-${it.MMScode}-${it.Code}-${idx}`}>
                    {it.MMScode} | {it.Code} | {it.Title} | ₹{it.Saleprice ?? 0} |
                    qty {it.Inventory ?? 0}
                  </div>
                ))}
              </div>
            )}

            {importDuplicatesInFile.length > 0 && (
              <div
                style={{
                  marginTop: 12,
                  maxHeight: 160,
                  overflow: "auto",
                  border: "1px solid #eee",
                  borderRadius: 8,
                  padding: 8,
                  fontSize: 13,
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 6 }}>
                  Duplicate rows inside uploaded file
                </div>
                {importDuplicatesInFile.map((it, idx) => (
                  <div key={`dup-${it.MMScode}-${it.Code}-${idx}`}>
                    {it.MMScode} | {it.Code} | {it.Title}
                  </div>
                ))}
              </div>
            )}

            {newImportItems.length > 0 && (
              <div
                style={{
                  marginTop: 12,
                  maxHeight: 180,
                  overflow: "auto",
                  border: "1px solid #eee",
                  borderRadius: 8,
                  padding: 8,
                  fontSize: 13,
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 6 }}>
                  New items to be added
                </div>
                {newImportItems.map((it, idx) => (
                  <div key={`new-${it.MMScode}-${it.Code}-${idx}`}>
                    {it.MMScode} | {it.Code} | {it.Title}
                  </div>
                ))}
              </div>
            )}

            {importMessage && (
              <div style={{ marginTop: 10, color: "#b00020", fontSize: 13 }}>
                {importMessage}
              </div>
            )}

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                marginTop: 14,
              }}
            >
              <button
                type="button"
                className="secondary"
                onClick={closeImportConfirm}
                disabled={importBusy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary"
                onClick={confirmImportItems}
                disabled={
                  importBusy ||
                  newImportItems.length + importUpdateItems.length === 0
                }
                style={{ backgroundColor: "#0d6efd", color: "white" }}
              >
                {importBusy
                  ? "Saving..."
                  : `Apply (${newImportItems.length + importUpdateItems.length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {barcodeOpen && (
        <div style={backdropStyle} onMouseDown={closeBarcode}>
          <div
            style={{ ...confirmModalStyle, width: "min(820px, 100%)" }}
            onMouseDown={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <h4 style={{ margin: 0 }}>Barcode File</h4>

            <p style={{ ...confirmText, marginTop: 8 }}>
              Search items by <strong>MMS code</strong> (or Code), add them to the
              list below, set how many barcode labels to print, then export a
              CSV for barcode printing.
            </p>

            <div
              style={{
                display: "flex",
                gap: 8,
                marginTop: 12,
                alignItems: "center",
              }}
            >
              <input
                ref={barcodeSearchRef}
                type="text"
                autoFocus
                value={barcodeQuery}
                onChange={(e) => {
                  setBarcodeQuery(e.target.value);
                  setBarcodeError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addBarcodeFromQuery();
                  }
                }}
                placeholder="Search MMS code…"
                style={{
                  flex: 1,
                  height: 36,
                  padding: "0 10px",
                  border: "1px solid #ccc",
                  borderRadius: 6,
                }}
              />
              <button
                type="button"
                className="primary"
                onClick={addBarcodeFromQuery}
                style={{ backgroundColor: "#00695c", color: "white" }}
              >
                Add
              </button>
            </div>

            {barcodeQuery.trim() !== "" && barcodeMatches.length > 0 && (
              <div
                style={{
                  marginTop: 8,
                  maxHeight: 180,
                  overflow: "auto",
                  border: "1px solid #eee",
                  borderRadius: 8,
                }}
              >
                {barcodeMatches.map((it, idx) => (
                  <button
                    key={`${it.MMScode}-${it.Code}-${idx}`}
                    type="button"
                    onClick={() => addBarcodeItem(it)}
                    style={{
                      display: "flex",
                      width: "100%",
                      justifyContent: "space-between",
                      gap: 12,
                      padding: "8px 10px",
                      border: "none",
                      borderBottom: "1px solid #f1f1f1",
                      background: "white",
                      cursor: "pointer",
                      textAlign: "left",
                      fontSize: 13,
                    }}
                  >
                    <span>
                      <strong>{it.MMScode || "-"}</strong> | {it.Code || "-"}
                    </span>
                    <span
                      style={{
                        color: "#555",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        maxWidth: 360,
                      }}
                    >
                      {it.Title || "-"}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {barcodeQuery.trim() !== "" && barcodeMatches.length === 0 && (
              <p style={{ ...confirmText, marginTop: 8, color: "#b00020" }}>
                No item matches that MMS code.
              </p>
            )}

            {barcodeError && (
              <p style={{ ...confirmText, marginTop: 8, color: "#b00020" }}>
                {barcodeError}
              </p>
            )}

            {barcodePending && (
              <div
                style={{
                  marginTop: 12,
                  padding: "10px 12px",
                  border: "1px solid #b2dfdb",
                  background: "#e0f2f1",
                  borderRadius: 8,
                  display: "flex",
                  gap: 10,
                  alignItems: "center",
                  flexWrap: "wrap",
                }}
              >
                <div style={{ flex: 1, minWidth: 200 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                    {barcodePending.Title || barcodePending.Code || "-"}
                  </div>
                  <div style={{ fontSize: 12, color: "#555" }}>
                    MMS: {barcodePending.MMScode || "-"} | Code:{" "}
                    {barcodePending.Code || "-"}
                  </div>
                </div>
                <label style={{ fontSize: 13, fontWeight: 600 }}>
                  Quantity:{" "}
                  <input
                    ref={barcodeQtyRef}
                    type="number"
                    min={1}
                    value={barcodePendingQty}
                    onChange={(e) => setBarcodePendingQty(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        confirmBarcodePending();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        cancelBarcodePending();
                      }
                    }}
                    style={{
                      width: 70,
                      height: 30,
                      padding: "0 6px",
                      border: "1px solid #ccc",
                      borderRadius: 6,
                      textAlign: "right",
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="primary"
                  onClick={confirmBarcodePending}
                  style={{ backgroundColor: "#00695c", color: "white" }}
                >
                  Add Item
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={cancelBarcodePending}
                >
                  Cancel
                </button>
              </div>
            )}

            {barcodeRows.length > 0 && (
              <div
                style={{
                  marginTop: 12,
                  maxHeight: 320,
                  overflow: "auto",
                  border: "1px solid #eee",
                  borderRadius: 8,
                }}
              >
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr>
                      <th style={th2}>MMS code</th>
                      <th style={th2}>Code</th>
                      <th style={th2}>Title</th>
                      <th style={th2}>Sale price</th>
                      <th style={th2}>Quantity</th>
                      <th style={th2}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {barcodeRows.map((it, idx) => (
                      <tr key={`${it.MMScode}-${it.Code}-${idx}`}>
                        <td style={tdMono}>{it.MMScode || "-"}</td>
                        <td style={td}>{it.Code || "-"}</td>
                        <td style={td}>{it.Title || "-"}</td>
                        <td style={{ ...td, textAlign: "right" }}>
                          {parseMoney(it.Saleprice) ?? "-"}
                        </td>
                        <td style={{ ...td, textAlign: "right" }}>
                          <input
                            type="number"
                            min={1}
                            value={it.quantity}
                            onChange={(e) =>
                              updateBarcodeQty(idx, e.target.value)
                            }
                            style={{
                              width: 70,
                              height: 28,
                              padding: "0 6px",
                              border: "1px solid #ccc",
                              borderRadius: 6,
                              textAlign: "right",
                            }}
                          />
                        </td>
                        <td style={{ ...td, textAlign: "center" }}>
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => removeBarcodeItem(idx)}
                            style={{
                              padding: "2px 8px",
                              fontSize: 12,
                              backgroundColor: "#fbe9e7",
                              color: "#b00020",
                              border: "1px solid #f5c6c0",
                            }}
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
                marginTop: 14,
              }}
            >
              <span style={{ fontSize: 13, color: "#555" }}>
                {barcodeRows.length} item(s) added
              </span>
              <div style={{ display: "flex", gap: 8 }}>
                {barcodeRows.length > 0 && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setBarcodeRows([]);
                      setBarcodeError(null);
                    }}
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  className="secondary"
                  onClick={closeBarcode}
                >
                  Close
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={exportBarcodeCsv}
                  disabled={barcodeRows.length === 0}
                  style={{ backgroundColor: "#00695c", color: "white" }}
                >
                  Export CSV
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {compareOpen && (
        <div style={backdropStyle} onMouseDown={() => setCompareOpen(false)}>
          <div
            style={{ ...confirmModalStyle, width: "min(860px, 100%)" }}
            onMouseDown={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <h4 style={{ margin: 0 }}>Store vs File — Discrepancies</h4>

            {compareMessage && (
              <p style={{ ...confirmText, marginTop: 12 }}>{compareMessage}</p>
            )}

            <p style={{ ...confirmText, marginTop: 12 }}>
              Compared <strong>Item Number (file) ↔ MMS Code (store)</strong> and
              <strong> {compareBasis || "Opening Qty (file) ↔ Inventory (store)"}</strong>.
              <br />
              <span style={{ fontSize: 12, color: "#555" }}>
                Blue columns come from the uploaded file · Green column is the
                current store inventory.
              </span>
              {compareRows.length > 0 && (
                <>
                  <br />
                  <strong>{compareRows.length}</strong> discrepancy row(s)
                  found.
                </>
              )}
            </p>

            {compareRows.length > 0 && (
              <div
                style={{
                  marginTop: 12,
                  maxHeight: 420,
                  overflow: "auto",
                  border: "1px solid #eee",
                  borderRadius: 8,
                }}
              >
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr>
                      <th style={th2}>Item No</th>
                      <th style={th2}>Name</th>
                      <th
                        style={{ ...th2, color: "#1d4ed8" }}
                        title="Quantity from the uploaded file"
                      >
                        File Qty
                      </th>
                      <th
                        style={{ ...th2, color: "#1d4ed8" }}
                        title="Quantity sold through billing"
                      >
                        Billed Qty
                      </th>
                      <th
                        style={{ ...th2, color: "#1d4ed8" }}
                        title="File qty adjusted for billed qty"
                      >
                        Expected Qty
                      </th>
                      <th
                        style={{ ...th2, color: "#15803d" }}
                        title="Current inventory in the store"
                      >
                        Store Qty(POS)
                      </th>
                      <th style={th2}>Diff</th>
                      <th style={th2}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {compareRows.map((r, idx) => (
                      <tr key={`${r.itemNo}-${idx}`}>
                        <td style={tdMono}>{r.itemNo}</td>
                        <td style={td}>{r.name}</td>
                        <td style={{ ...td, textAlign: "right" }}>{r.fileQty}</td>
                        <td style={{ ...td, textAlign: "right" }}>{r.soldQty}</td>
                        <td style={{ ...td, textAlign: "right" }}>
                          {r.expectedQty}
                        </td>
                        <td style={{ ...td, textAlign: "right" }}>
                          {r.storeQty ?? "—"}
                        </td>
                        <td
                          style={{
                            ...td,
                            textAlign: "right",
                            fontWeight: 700,
                            color: r.missing ? "#b00020" : "#e65100",
                          }}
                        >
                          {r.missing ? "—" : r.diff > 0 ? `+${r.diff}` : r.diff}
                        </td>
                        <td style={{ ...td, whiteSpace: "nowrap" }}>
                          {r.missing ? (
                            <span style={{ color: "#b00020", fontWeight: 600 }}>
                              Not in store
                            </span>
                          ) : (
                            <span style={{ color: "#e65100", fontWeight: 600 }}>
                              Qty mismatch
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                marginTop: 14,
              }}
            >
              <button
                type="button"
                className="primary"
                onClick={() => setCompareOpen(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const th: React.CSSProperties = {
  textAlign: "center",
  padding: "10px 12px",
  borderBottom: "1px solid #eee",
  fontWeight: 700,
  fontSize: 14,
  whiteSpace: "nowrap",
};

const th2: React.CSSProperties = {
  ...th,
  padding: "8px 10px",
  fontSize: 13,
  position: "sticky",
  top: 0,
  background: "white",
  color: "#34495e",
};

const td: React.CSSProperties = {
  padding: "8px 12px",
  fontSize: 14,
  verticalAlign: "top",
};

const tdMono: React.CSSProperties = {
  ...td,
  fontFamily:
    "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  whiteSpace: "nowrap",
};

const backdropStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,0.25)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 16,
  zIndex: 999,
};

const modalStyle: React.CSSProperties = {
  width: "min(520px, 100%)",
  background: "white",
  borderRadius: 12,
  padding: 16,
  boxShadow: "0 10px 30px rgba(0,0,0,0.2)",
};

const confirmModalStyle: React.CSSProperties = {
  width: "min(440px, 100%)",
  background: "white",
  borderRadius: 12,
  padding: 16,
  boxShadow: "0 10px 30px rgba(0,0,0,0.2)",
};

const confirmText: React.CSSProperties = {
  marginTop: 10,
  marginBottom: 0,
  lineHeight: 1.4,
  color: "#333",
  fontSize: 14,
};

const cancelBtn: React.CSSProperties = {
  backgroundColor: "#f1f1f1",
  color: "#333",
  border: "1px solid #ddd",
};

const dangerBtn: React.CSSProperties = {
  backgroundColor: "#dc3545",
  color: "white",
  border: "1px solid #dc3545",
};

const row: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
  marginTop: 10,
};

const label: React.CSSProperties = {
  fontSize: 13,
  fontWeight: 600,
};

const input: React.CSSProperties = {
  height: 36,
  padding: "0 10px",
  border: "1px solid #ccc",
  borderRadius: 6,
  fontSize: 14,
};