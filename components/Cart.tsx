"use client";

import React from "react";

export type CartItem = {
  Code: string;
  MMScode?: string;
  Title?: string;
  Saleprice?: number | null;
  Type?: string;
  qty: number;
};

type CartProps = {
  cart: CartItem[];
  updateQty: (code: string, qty: number) => void;
  removeFromCart: (code: string) => void;
  todayTotal?: number;
};

export default function Cart({
  cart,
  updateQty,
  removeFromCart,
  todayTotal = 0,
}: CartProps) {
  const totalQty = cart.reduce((sum, i) => sum + Number(i.qty || 0), 0);
  const total = cart.reduce(
    (sum, i) => sum + (Number(i.Saleprice) || 0) * Number(i.qty || 0),
    0
  );

  return (
    <div className="cart">
      <h3
        style={{
          display: "grid",
          gridTemplateColumns: "1fr auto 1fr",
          alignItems: "center",
          gap: "10px",
        }}
      >
        <span style={{ justifySelf: "start" }}>Cart</span>
        <span
          style={{
            fontSize: 18,
            fontWeight: 700,
            textAlign: "center",
            background: "#ffffff",
            border: "1px solid #ddd",
            borderRadius: 8,
            padding: "6px 16px",
            boxShadow: "0 1px 4px rgba(0, 0, 0, 0.08)",
          }}
        >
          Total Bill: ₹{total.toFixed(2)}
          <span
            style={{
              marginLeft: 10,
              fontSize: "0.8em",
              fontWeight: 600,
              color: "#555",
            }}
          >
            (Total Qty: {totalQty})
          </span>
        </span>
        <span style={{ fontSize: 14, fontWeight: 700, justifySelf: "end" }}>
          Total Sale Today : ₹{Number(todayTotal || 0).toFixed(2)}
        </span>
      </h3>

      <table>
        <thead>
          <tr>
           <th style={{ whiteSpace: "nowrap" }}>S.No.</th>
            <th style={{ whiteSpace: "nowrap" }}>Code</th>
            <th style={{ whiteSpace: "nowrap" }}>MMScode</th>
            <th style={{ whiteSpace: "nowrap" }}>Title</th>
            <th style={{ whiteSpace: "nowrap" }}>Saleprice</th>
            <th style={{ whiteSpace: "nowrap" }}>Type</th>
            <th style={{ whiteSpace: "nowrap" }}>Qty</th>
            <th style={{ whiteSpace: "nowrap" }}>Total</th>
            <th style={{ whiteSpace: "nowrap" }}>Remove</th>
          </tr>
        </thead>

        <tbody>
          {cart.map((c, idx) => (
            <tr key={idx}>
              <td>{idx + 1}</td>
              <td>{c.Code}</td>
              <td>{c.MMScode}</td>
              <td>{c.Title}</td>
              <td>₹{Number(c.Saleprice || 0).toFixed(2)}</td>
              <td>{c.Type}</td>

              <td>
                <input
                  type="number"
                  value={c.qty}
                  min={1}
                  onChange={(e) =>
                    updateQty(c.Code, parseInt(e.target.value) || 1)
                  }
                />
              </td>

              <td>₹{((c.Saleprice || 0) * c.qty).toFixed(2)}</td>

              <td>
                <button onClick={() => removeFromCart(c.Code)}>❌</button>
              </td>
            </tr>
          ))}

          {cart.length === 0 && (
            <tr>
              <td colSpan={9} style={{ textAlign: "center", padding: "12px" }}>
                Cart is empty
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}