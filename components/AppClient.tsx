"use client";

import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from "react";
import Cart, { type CartItem } from "./Cart";
import Navbar, { type User } from "./Navbar";
import Report from "./Report";
import Summary from "./Summary";
import Store from "./Store";
import Login from "./Login";

type Item = {
  Code: string;
  MMScode?: string;
  Title?: string;
  Saleprice?: number | null;
  Type?: string;
  Inventory?: number | null;
};

// Items with inventory below this level (i.e. < 2) trigger a low-stock
// notification.
const LOW_STOCK_THRESHOLD = 2;

// Low-stock notifications include all Photos, but only Books whose Code
// starts with "EN" or "HI". Other types (Audio, Calendar, ...) are excluded.
const LOW_STOCK_BOOK_CODE_PREFIXES = ["EN", "HI"];

const isLowStockNotifiedType = (it: Item) => {
  const type = String(it?.Type ?? "").trim().toLowerCase();
  if (type === "photo") return true;
  if (type === "book") {
    const code = String(it?.Code ?? "").trim().toUpperCase();
    return LOW_STOCK_BOOK_CODE_PREFIXES.some((prefix) =>
      code.startsWith(prefix)
    );
  }
  return false;
};

const getInventory = (it: Item) => {
  const n = Math.floor(Number(it?.Inventory ?? 0));
  return Number.isFinite(n) ? n : 0;
};

function BillingApp({
  user,
  onLogout,
}: {
  user: User | null;
  onLogout: () => void;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [codeInput, setCodeInput] = useState("");
  const [view, setView] = useState("billing");
  const [alertMsg, setAlertMsg] = useState("");
  const [suggestions, setSuggestions] = useState<Item[]>([]);
  const [highlightIndex, setHighlightIndex] = useState(-1);
  const [todayTotal, setTodayTotal] = useState(0);
  const [saleCounter, setSaleCounter] = useState<"shop" | "stall">(
    user?.role === "stall" ? "stall" : "shop"
  );
  const todayStr = new Date().toISOString().split("T")[0];
  const [billDate, setBillDate] = useState(todayStr);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [lowStockOpen, setLowStockOpen] = useState(false);
  const [lowStockTypeFilter, setLowStockTypeFilter] = useState<
    "all" | "photo" | "book"
  >("all");
  const [lowStockInvFilter, setLowStockInvFilter] = useState<
    "all" | "0" | "1"
  >("all");
  const [lowStockQuery, setLowStockQuery] = useState("");

  const [isSaving, setIsSaving] = useState(false);
  const isSavingRef = useRef(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const debounceRef = useRef<NodeJS.Timeout | null>(null);

  const genIdemKey = () =>
    crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);

  const [itemsLoading, setItemsLoading] = useState(false);

  const fetchItems = useCallback(async () => {
    setItemsLoading(true);
    try {
      const res = await fetch(`/api/items`, {
        credentials: "include",
        cache: "no-store",
      });

      if (res.status === 401) {
        setAlertMsg("❌ Session expired. Please login again.");
        return;
      }

      const data = await res.json();
      setItems(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error(err);
      setAlertMsg("❌ Failed to load items from server");
    } finally {
      setItemsLoading(false);
    }
  }, []);

  const fetchTodayTotal = useCallback(async () => {
    try {
      const today = new Date().toISOString().split("T")[0];
      const res = await fetch(`/api/bills?date=${today}`, {
        credentials: "include",
      });

      if (!res.ok) return;

      const data = await res.json();
      const sum = Array.isArray(data)
        ? data.reduce((acc: number, b: any) => acc + (b.total || 0), 0)
        : 0;

      setTodayTotal(sum);
    } catch (e) {
      console.error(e);
    }
  }, []);

  useEffect(() => {
    fetchItems();
    fetchTodayTotal();
  }, [fetchItems, fetchTodayTotal]);

  useEffect(() => {
    if (view === "store") {
      fetchItems();
    }
  }, [view, fetchItems]);

  useEffect(() => {
    if (!alertMsg) return;
    const t = setTimeout(() => setAlertMsg(""), 3000);
    return () => clearTimeout(t);
  }, [alertMsg]);

  const requestClearCart = useCallback(() => {
    if (cart.length === 0) {
      setAlertMsg("⚠️ Cart is already empty.");
      return;
    }
    setConfirmOpen(true);
  }, [cart.length]);

  const performClearCart = useCallback(() => {
    setCart([]);
    setSuggestions([]);
    setHighlightIndex(-1);
    setCodeInput("");
    setAlertMsg("🗑️ Cart cleared!");
    setConfirmOpen(false);
    inputRef.current?.focus();
  }, []);

  const cancelClearCart = useCallback(() => {
    setConfirmOpen(false);
    inputRef.current?.focus();
  }, []);

  const stockByCode = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of items) {
      map.set(String(it.Code), Number(it.Inventory ?? 0));
    }
    return map;
  }, [items]);

  const lowStockItems = useMemo(
    () =>
      items
        .filter(
          (it) =>
            isLowStockNotifiedType(it) &&
            getInventory(it) < LOW_STOCK_THRESHOLD
        )
        .sort(
          (a, b) =>
            getInventory(a) - getInventory(b) ||
            String(a.Code ?? "").localeCompare(String(b.Code ?? ""))
        ),
    [items]
  );

  const filteredLowStockItems = useMemo(() => {
    const q = lowStockQuery.trim().toLowerCase();

    return lowStockItems.filter((it) => {
      if (lowStockTypeFilter !== "all") {
        const type = String(it.Type ?? "").trim().toLowerCase();
        if (type !== lowStockTypeFilter) return false;
      }

      if (lowStockInvFilter !== "all") {
        const target = Number(lowStockInvFilter);
        if (getInventory(it) !== target) return false;
      }

      if (q) {
        const code = String(it.Code ?? "").toLowerCase();
        const mms = String(it.MMScode ?? "").toLowerCase();
        const title = String(it.Title ?? "").toLowerCase();
        if (!code.includes(q) && !mms.includes(q) && !title.includes(q)) {
          return false;
        }
      }

      return true;
    });
  }, [lowStockItems, lowStockTypeFilter, lowStockInvFilter, lowStockQuery]);

  const openLowStock = () => {
    setLowStockTypeFilter("all");
    setLowStockInvFilter("all");
    setLowStockQuery("");
    setLowStockOpen(true);
  };

  const closeLowStock = () => setLowStockOpen(false);

  useEffect(() => {
    if (lowStockOpen && (lowStockItems.length === 0 || view !== "store")) {
      setLowStockOpen(false);
    }
  }, [lowStockOpen, lowStockItems.length, view]);

  const addToCart = (item: Item) => {
    const stock = Number(item.Inventory ?? 0);

    if (!Number.isFinite(stock) || stock <= 0) {
      setAlertMsg(
        `❌ No stock available for ${item.Code || item.Title || "this item"}.`
      );
      setSuggestions([]);
      setHighlightIndex(-1);
      inputRef.current?.focus();
      return;
    }

    const existing = cart.find((c) => c.Code === item.Code);

    if (existing) {
      if (existing.qty + 1 > stock) {
        setAlertMsg(
          `❌ Inventory is not sufficient to order for the given item. ${item.Code} — available: ${stock}, in cart: ${existing.qty}.`
        );
        setSuggestions([]);
        setHighlightIndex(-1);
        inputRef.current?.focus();
        return;
      }

      setCart(
        cart.map((c) =>
          c.Code === item.Code ? { ...c, qty: c.qty + 1 } : c
        )
      );
    } else {
      const cartItem: CartItem = {
        Code: item.Code,
        MMScode: item.MMScode,
        Title: item.Title,
        Saleprice: item.Saleprice ?? null,
        Type: item.Type,
        qty: 1,
      };
      setCart([...cart, cartItem]);
    }

    setSuggestions([]);
    setHighlightIndex(-1);
    setCodeInput("");
    inputRef.current?.focus();
  };

  const updateQty = (code: string, qty: number) => {
    const next = Math.max(1, Math.floor(Number(qty) || 1));
    const stock = stockByCode.get(String(code));

    if (stock !== undefined && next > stock) {
      setAlertMsg(
        `❌ Inventory is not sufficient to order for the given item. ${code} — available: ${stock}, requested: ${next}.`
      );
      return;
    }

    setCart(cart.map((c) => (c.Code === code ? { ...c, qty: next } : c)));
  };

  const removeFromCart = (code: string) =>
    setCart(cart.filter((c) => c.Code !== code));

  const hasPrice = (it: Item) =>
    it.Saleprice !== undefined &&
    it.Saleprice !== null &&
    String(it.Saleprice).trim() !== "";

  const billingItems = useMemo(() => items.filter(hasPrice), [items]);

  const runSuggestions = useCallback(
    (input: string) => {
      if (!input.trim()) {
        setSuggestions([]);
        setHighlightIndex(-1);
        return;
      }

      const search = input.toLowerCase();

      const matches = billingItems.filter((it) => {
        const code = String(it.Code || "").toLowerCase();
        const mms = String(it.MMScode || "").toLowerCase();
        const title = String(it.Title || "").toLowerCase();
        return (
          code.includes(search) ||
          mms.includes(search) ||
          title.includes(search)
        );
      });

      setSuggestions(matches.slice(0, 8));
      setHighlightIndex(-1);
    },
    [billingItems]
  );

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target.value;
    setCodeInput(input);

    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }

    debounceRef.current = setTimeout(() => {
      runSuggestions(input);
    }, 250);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (suggestions.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIndex((prev) =>
        prev < suggestions.length - 1 ? prev + 1 : 0
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIndex((prev) =>
        prev > 0 ? prev - 1 : suggestions.length - 1
      );
    } else if (e.key === "Enter" && highlightIndex >= 0) {
      e.preventDefault();
      addToCart(suggestions[highlightIndex]);
    }
  };

  const handleCodeSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    const input = codeInput.trim().toLowerCase();

    if (highlightIndex >= 0 && suggestions[highlightIndex]) {
      addToCart(suggestions[highlightIndex]);
      return;
    }

    const found = billingItems.find((it) => {
      const code = String(it.Code || "").toLowerCase();
      const mms = String(it.MMScode || "").toLowerCase();
      const title = String(it.Title || "").toLowerCase();
      return code === input || mms === input || title === input;
    });

    if (found) {
      addToCart(found);
    } else if (suggestions.length > 0) {
      addToCart(suggestions[0]);
    } else {
      setAlertMsg(
        billingItemsHasCode(input)
          ? "⚠️ Item has no sale price yet. Add a price in the Store tab first."
          : "❌ Item not found!"
      );
      inputRef.current?.focus();
    }
  };

  const billingItemsHasCode = (input: string) =>
    items.some((it) => {
      const code = String(it.Code || "").toLowerCase();
      const mms = String(it.MMScode || "").toLowerCase();
      const title = String(it.Title || "").toLowerCase();
      const foundHasPrice = hasPrice(it);
      return (
        (code === input || mms === input || title === input) && !foundHasPrice
      );
    });

  const total = cart.reduce(
    (sum, i) => sum + (i.Saleprice || 0) * i.qty,
    0
  );

  const totalQty = cart.reduce((sum, i) => sum + Number(i.qty || 0), 0);

  const saveBill = useCallback(async () => {
    if (cart.length === 0) {
      setAlertMsg("⚠️ Cart is empty, nothing to save.");
      inputRef.current?.focus();
      return;
    }

    const insufficient = cart.find((c) => {
      const stock = stockByCode.get(String(c.Code));
      return stock !== undefined && Number(c.qty) > stock;
    });

    if (insufficient) {
      setAlertMsg(
        `❌ Inventory is not sufficient to order for the given item. ${insufficient.Code} — available: ${stockByCode.get(String(insufficient.Code))}, requested: ${insufficient.qty}.`
      );
      inputRef.current?.focus();
      return;
    }

    if (isSavingRef.current) {
      setAlertMsg("⌛ Already saving this bill...");
      return;
    }

    isSavingRef.current = true;
    setIsSaving(true);

    const bill = {
      date: billDate || todayStr,
      items: cart,
      total,
      counter: saleCounter,
    };
    const idempotencyKey = genIdemKey();

    try {
      const res = await fetch(`/api/bills`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        credentials: "include",
        body: JSON.stringify(bill),
      });

      if (!res.ok) throw new Error("Failed");

      setCart([]);
      setSuggestions([]);
      setHighlightIndex(-1);
      setCodeInput("");
      setAlertMsg("✅ Bill saved to database & cart cleared!");
      await Promise.all([fetchTodayTotal(), fetchItems()]);
      inputRef.current?.focus();
    } catch (err) {
      console.error(err);
      setAlertMsg("❌ Failed to save bill to database.");
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  }, [
    cart,
    total,
    saleCounter,
    billDate,
    todayStr,
    stockByCode,
    fetchTodayTotal,
    fetchItems,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;

      const k = (e.key || "").toLowerCase();

      if (k === "s") {
        e.preventDefault();
        e.stopPropagation();
        if (view === "billing" && !isSavingRef.current) {
          saveBill();
        }
      } else if (k === "d") {
        e.preventDefault();
        e.stopPropagation();
        if (view === "billing" && !isSavingRef.current) {
          requestClearCart();
        }
      }
    };

    document.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      document.removeEventListener("keydown", onKeyDown, {
        capture: true,
      } as EventListenerOptions);
  }, [view, saveBill, requestClearCart]);

  useEffect(() => {
    if (!confirmOpen) return;

    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancelClearCart();
    };

    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [confirmOpen, cancelClearCart]);

  useEffect(() => {
    if (!lowStockOpen) return;

    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeLowStock();
    };

    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [lowStockOpen]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  return (
    <div>
      <Navbar view={view} setView={setView} user={user} onLogout={onLogout} />

      {view === "store" && lowStockItems.length > 0 && (
        <div
          role="button"
          tabIndex={0}
          onClick={openLowStock}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              openLowStock();
            }
          }}
          title="Click to view items with low stock"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
            padding: "8px 16px",
            background: "#fff3cd",
            borderBottom: "1px solid #ffe69c",
            color: "#664d03",
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <span aria-hidden="true">🔔</span>
          <span>
            Low stock alert: {lowStockItems.length} item(s) have inventory less
            than {LOW_STOCK_THRESHOLD}. Stock for these items has to be updated.
          </span>
          <span style={{ marginLeft: "auto", whiteSpace: "nowrap" }}>
            View details ›
          </span>
        </div>
      )}

      {alertMsg && (
        <div
          style={{
            position: "fixed",
            top: "20%",
            left: "50%",
            transform: "translateX(-50%)",
            background: alertMsg.startsWith("✅") ? "green" : "#f44336",
            color: "white",
            padding: "14px 24px",
            borderRadius: "8px",
            boxShadow: "0 4px 12px rgba(0,0,0,0.3)",
            fontWeight: "bold",
            zIndex: 1000,
            animation: "fadeInOut 3s ease-in-out",
            textAlign: "center",
            minWidth: "250px",
          }}
        >
          {alertMsg}
        </div>
      )}

      {confirmOpen && (
        <>
          <div onClick={cancelClearCart} style={overlayStyle} />
          <div
            style={modalStyle}
            role="dialog"
            aria-modal="true"
            aria-labelledby="clear-cart-title"
          >
            <div style={modalHeaderStyle}>
              <h3 id="clear-cart-title" style={{ margin: 0 }}>
                Clear Cart
              </h3>
            </div>
            <div style={modalBodyStyle}>
              <p style={{ margin: 0 }}>
                Are you sure you want to clear the cart? This action cannot be
                undone.
              </p>
            </div>
            <div style={modalFooterStyle}>
              <button
                onClick={cancelClearCart}
                className="secondary"
                style={{ padding: "8px 14px", borderRadius: 8 }}
              >
                Cancel
              </button>
              <button
                onClick={performClearCart}
                className="danger"
                style={{ padding: "8px 14px", borderRadius: 8 }}
              >
                Yes, Clear
              </button>
            </div>
          </div>
        </>
      )}

      {lowStockOpen && lowStockItems.length > 0 && (
        <>
          <div onClick={closeLowStock} style={overlayStyle} />
          <div
            style={lowStockModalStyle}
            role="dialog"
            aria-modal="true"
            aria-labelledby="low-stock-title"
          >
            <div style={modalHeaderStyle}>
              <h3 id="low-stock-title" style={{ margin: 0 }}>
                🔔 Low Stock Items (Inventory &lt; {LOW_STOCK_THRESHOLD})
              </h3>
              <div style={{ fontSize: 13, color: "#666", marginTop: 4 }}>
                {lowStockItems.length} item(s) have inventory less than{" "}
                {LOW_STOCK_THRESHOLD}. Stock for these items has to be updated.
              </div>
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
                padding: "10px 18px",
                borderBottom: "1px solid #eee",
                background: "#fafafa",
              }}
            >
              <select
                value={lowStockTypeFilter}
                onChange={(e) =>
                  setLowStockTypeFilter(
                    e.target.value as typeof lowStockTypeFilter
                  )
                }
                aria-label="Filter by item type"
                style={lowStockFilterControl}
              >
                <option value="all">All types</option>
                <option value="photo">Photo</option>
                <option value="book">Book</option>
              </select>

              <select
                value={lowStockInvFilter}
                onChange={(e) =>
                  setLowStockInvFilter(
                    e.target.value as typeof lowStockInvFilter
                  )
                }
                aria-label="Filter by inventory count"
                style={lowStockFilterControl}
              >
                <option value="all">All inventory</option>
                <option value="0">Inventory = 0</option>
                <option value="1">Inventory = 1</option>
              </select>

              <input
                type="text"
                value={lowStockQuery}
                onChange={(e) => setLowStockQuery(e.target.value)}
                placeholder="Search by name, Code or MMS code"
                aria-label="Search low stock items by name, code or MMS code"
                style={{
                  ...lowStockFilterControl,
                  flex: "1 1 220px",
                  minWidth: 180,
                }}
              />

              {(lowStockTypeFilter !== "all" ||
                lowStockInvFilter !== "all" ||
                lowStockQuery.trim() !== "") && (
                <button
                  type="button"
                  className="secondary"
                  style={{ margin: 0, padding: "6px 10px", fontSize: 12 }}
                  onClick={() => {
                    setLowStockTypeFilter("all");
                    setLowStockInvFilter("all");
                    setLowStockQuery("");
                  }}
                >
                  Clear filters
                </button>
              )}
            </div>

            <div style={{ padding: "10px 18px", fontSize: 12, color: "#555" }}>
              Showing {filteredLowStockItems.length} of {lowStockItems.length}{" "}
              item(s)
            </div>

            <div style={{ padding: "0 18px 12px", maxHeight: "48vh", overflow: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead
                  style={{
                    position: "sticky",
                    top: 0,
                    zIndex: 1,
                    background: "white",
                    color: "#34495e",
                  }}
                >
                  <tr>
                    <th style={lowStockTh}>#</th>
                    <th style={lowStockTh}>Code</th>
                    <th style={lowStockTh}>MMS Code</th>
                    <th style={lowStockTh}>Title</th>
                    <th style={lowStockTh}>Type</th>
                    <th style={lowStockTh}>Inventory</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLowStockItems.map((it, idx) => {
                    const inv = getInventory(it);
                    return (
                      <tr
                        key={`${it.MMScode ?? ""}-${it.Code ?? ""}-${idx}`}
                        style={{ borderTop: "1px solid #f1f1f1" }}
                      >
                        <td style={lowStockTd}>{idx + 1}</td>
                        <td style={lowStockTdMono}>{it.Code || "—"}</td>
                        <td style={lowStockTdMono}>{it.MMScode || "—"}</td>
                        <td style={{ ...lowStockTd, textAlign: "left" }}>
                          {it.Title || "—"}
                        </td>
                        <td style={lowStockTd}>{it.Type || "—"}</td>
                        <td style={lowStockTd}>
                          <span
                            style={{
                              display: "inline-block",
                              minWidth: 28,
                              padding: "2px 8px",
                              borderRadius: 999,
                              fontWeight: 700,
                              color: "white",
                              background: inv <= 0 ? "#dc3545" : "#e65100",
                            }}
                          >
                            {inv}
                          </span>
                        </td>
                      </tr>
                    );
                  })}

                  {filteredLowStockItems.length === 0 && (
                    <tr>
                      <td
                        colSpan={6}
                        style={{ ...lowStockTd, padding: 20, color: "#777" }}
                      >
                        No items match your filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div style={modalFooterStyle}>
              {view !== "store" && (
                <button
                  className="primary"
                  onClick={() => {
                    setView("store");
                    closeLowStock();
                  }}
                >
                  Go to Store
                </button>
              )}
              <button className="secondary" onClick={closeLowStock}>
                Close
              </button>
            </div>
          </div>
        </>
      )}

      {view === "billing" ? (
       <div style={{ width: "100%", padding: "10px 20px" }}>
          <div className="top-bar">
            <div className="top-bar-left">
              <form
                onSubmit={handleCodeSubmit}
                style={{
                  display: "flex",
                  gap: "10px",
                  alignItems: "center",
                  width: "100%",
                }}
              >
                <label style={{ whiteSpace: "nowrap" }}>Enter Code: </label>

                <div
                  style={{
                    position: "relative",
                    flex: "1 1 280px",
                    minWidth: 0,
                    maxWidth: 440,
                  }}
                >
                  <input
                    type="text"
                    ref={inputRef}
                    value={codeInput}
                    onChange={handleInputChange}
                    onKeyDown={handleKeyDown}
                    placeholder="Enter item code / MMS code / Title"
                    autoComplete="off"
                    style={{
                      width: "100%",
                      height: "38px",
                      lineHeight: "38px",
                      padding: "0 10px",
                      borderRadius: "4px",
                      border: "1px solid #ccc",
                      boxSizing: "border-box",
                    }}
                  />

                  {suggestions.length > 0 && (
                    <ul
                      style={{
                        position: "absolute",
                        top: "100%",
                        left: 0,
                        background: "white",
                        border: "1px solid #ccc",
                        borderRadius: "6px",
                        listStyle: "none",
                        margin: 0,
                        padding: "5px 0",
                        width: "100%",
                        maxHeight: "250px",
                        overflowY: "auto",
                        boxShadow: "0 4px 8px rgba(0,0,0,0.2)",
                        zIndex: 999,
                      }}
                    >
                      {suggestions.map((s, i) => (
                        <li
                          key={`${s.Code}-${i}`}
                          onClick={() => addToCart(s)}
                          style={{
                            padding: "8px 12px",
                            cursor: "pointer",
                            background:
                              i === highlightIndex ? "#f0f0f0" : "white",
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                          }}
                        >
                          <span
                            style={{
                              fontWeight: "bold",
                              marginRight: "10px",
                            }}
                          >
                            {s.Code}
                          </span>
                          <span
                            style={{
                              flex: 1,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {s.Title}
                          </span>
                          <span
                            style={{ marginLeft: "10px", color: "green" }}
                          >
                            ₹{Number(s.Saleprice || 0).toFixed(2)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <button
                  type="submit"
                  className="primary"
                  style={{
                    height: "38px",
                    lineHeight: "38px",
                    padding: "0 16px",
                    borderRadius: "4px",
                  }}
                >
                  Add Item
                </button>
              </form>
            </div>

            <div className="top-bar-right">
              {user?.role === "admin" && (
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    whiteSpace: "nowrap",
                  }}
                >
                  <b>Counter:</b>
                  <select
                    value={saleCounter}
                    onChange={(e) =>
                      setSaleCounter(e.target.value as "shop" | "stall")
                    }
                    style={{
                      height: 36,
                      borderRadius: 4,
                      border: "1px solid #ccc",
                      padding: "0 8px",
                    }}
                    title="Select which counter this sale belongs to"
                  >
                    <option value="shop">Shop POS</option>
                    <option value="stall">Stall POS</option>
                  </select>
                </label>
              )}

              {user?.role === "admin" && (
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    whiteSpace: "nowrap",
                  }}
                >
                  <b>Bill Date:</b>
                  <input
                    type="date"
                    value={billDate}
                    max={todayStr}
                    onChange={(e) => setBillDate(e.target.value)}
                    style={{
                      height: 36,
                      borderRadius: 4,
                      border: "1px solid #ccc",
                      padding: "0 8px",
                      fontWeight: billDate !== todayStr ? 700 : 400,
                      color: billDate !== todayStr ? "#e65100" : "inherit",
                    }}
                    title="Bill date — choose a past date to record an old sale"
                  />
                </label>
              )}

              <button
                onClick={saveBill}
                className="secondary"
                style={{ background: "green", color: "white" }}
                disabled={isSaving || cart.length === 0}
                aria-busy={isSaving ? "true" : "false"}
              >
                {isSaving ? "Saving…" : "Save Bill"}
              </button>

              <button
                onClick={requestClearCart}
                className="danger"
                disabled={isSaving}
              >
                Clear Cart
              </button>

              <small style={{ color: "gray" }}>
                (Ctrl+S = Save, Ctrl+D = Clear)
              </small>
            </div>
          </div>

         <div style={{ width: "100%" }}>
  <Cart
    cart={cart}
    updateQty={updateQty}
    removeFromCart={removeFromCart}
    todayTotal={todayTotal}
  />
</div>

          <h2 className="total">
            Total Bill: ₹{total.toFixed(2)}
            <span style={{ marginLeft: 16, fontSize: "0.7em", color: "#555" }}>
              (Total Qty: {totalQty})
            </span>
          </h2>
        </div>
      ) : view === "report" ? (
        <Report onSalesChanged={fetchTodayTotal} userRole={user?.role} />
      ) : view === "summary" ? (
        <Summary userRole={user?.role} />
      ) : view === "store" ? (
        <Store
          items={items}
          onRefresh={fetchItems}
          refreshing={itemsLoading}
          readOnly={user?.role !== "admin"}
        />
      ) : null}

      <style>{`
        @keyframes fadeInOut {
          0% { opacity: 0; transform: translate(-50%, -10px); }
          10% { opacity: 1; transform: translate(-50%, 0); }
          90% { opacity: 1; transform: translate(-50%, 0); }
          100% { opacity: 0; transform: translate(-50%, -10px); }
        }
      `}</style>
    </div>
  );
}

export default function AppClient() {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  const checkAuth = useCallback(async () => {
    try {
      const res = await fetch(`/api/auth/me`, {
        method: "GET",
        credentials: "include",
      });

      const data = await res.json().catch(() => null);

      if (res.ok) {
        setIsAuthenticated(true);
        setUser(data?.user || null);
      } else {
        setIsAuthenticated(false);
        setUser(null);
      }
    } catch (err) {
      setIsAuthenticated(false);
      setUser(null);
    } finally {
      setCheckingAuth(false);
    }
  }, []);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  const handleLoginSuccess = (loggedInUser: User) => {
    setIsAuthenticated(true);
    setUser(loggedInUser || null);
  };

  const handleLogout = async () => {
    try {
      await fetch(`/api/auth/logout`, {
        method: "POST",
        credentials: "include",
      });
    } catch (err) {
      console.error(err);
    } finally {
      setIsAuthenticated(false);
      setUser(null);
    }
  };

  if (checkingAuth) {
    return (
      <div style={{ padding: "30px", textAlign: "center" }}>
        Checking login...
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Login onLoginSuccess={handleLoginSuccess} />;
  }

  return <BillingApp user={user} onLogout={handleLogout} />;
}

const overlayStyle: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,0.45)",
  backdropFilter: "blur(1px)",
  zIndex: 1100,
};

const modalStyle: React.CSSProperties = {
  position: "fixed",
  top: "50%",
  left: "50%",
  transform: "translate(-50%, -50%)",
  width: "min(480px, 92vw)",
  background: "#fff",
  borderRadius: 12,
  boxShadow: "0 20px 60px rgba(0,0,0,0.25)",
  zIndex: 1110,
  overflow: "hidden",
};

const modalHeaderStyle: React.CSSProperties = {
  padding: "14px 18px",
  borderBottom: "1px solid #eee",
  background: "#fafafa",
};

const modalBodyStyle: React.CSSProperties = {
  padding: "16px 18px",
  color: "#333",
  lineHeight: 1.5,
};

const modalFooterStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "flex-end",
  gap: 10,
  padding: "12px 18px",
  borderTop: "1px solid #eee",
  background: "#fafafa",
};

const lowStockModalStyle: React.CSSProperties = {
  position: "fixed",
  top: "50%",
  left: "50%",
  transform: "translate(-50%, -50%)",
  width: "min(820px, 94vw)",
  maxHeight: "90vh",
  background: "#fff",
  borderRadius: 12,
  boxShadow: "0 20px 60px rgba(0,0,0,0.25)",
  zIndex: 1110,
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
};

const lowStockFilterControl: React.CSSProperties = {
  height: 34,
  padding: "0 10px",
  marginRight: 0,
  border: "1px solid #ccc",
  borderRadius: 6,
  fontSize: 13,
  background: "#fff",
  boxSizing: "border-box",
};

const lowStockTh: React.CSSProperties = {
  padding: "8px 10px",
  textAlign: "center",
  fontSize: 13,
  fontWeight: 700,
  whiteSpace: "nowrap",
  borderBottom: "1px solid #eee",
};

const lowStockTd: React.CSSProperties = {
  padding: "8px 10px",
  fontSize: 13,
  textAlign: "center",
  verticalAlign: "top",
};

const lowStockTdMono: React.CSSProperties = {
  ...lowStockTd,
  fontFamily:
    "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  whiteSpace: "nowrap",
};