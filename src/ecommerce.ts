import type { SpectryEvent } from "./types.js";

/**
 * Server-side orders (`trackPurchase` / `trackRefund`).
 *
 * Sent through the ordinary events endpoint as a `purchase` / `refund` event
 * with `ecommerce: true`, which tells the API to record it in its orders table:
 * deduplicated by `orderId`, converted into the site's reporting currency and
 * attributed to the buyer's latest browser session (via `visitorId` from
 * `Spectry.getVisitorId()` in the browser, or a `userId` passed to
 * `Spectry.identify()`).
 *
 * Pure — no I/O — so validation is testable on its own.
 */

export interface OrderItemInput {
  id: string;
  sku?: string;
  name?: string;
  category?: string;
  price?: number;
  quantity?: number;
}

export interface OrderIdentity {
  /** The browser's `Spectry.getVisitorId()`, stored with the order (e.g. Stripe metadata). */
  visitorId?: string;
  /** Your own user id, as passed to `Spectry.identify()` in the browser. */
  userId?: string;
  /** A known browser session id; skips the server-side session lookup. */
  sessionId?: string;
}

export interface PurchaseInput extends OrderIdentity {
  orderId: string;
  /** Order total, in `currency`. Must be greater than zero. */
  value: number;
  /** ISO 4217 code. Omitted → the site's reporting currency. */
  currency?: string;
  items?: OrderItemInput[];
  tax?: number;
  shipping?: number;
  coupon?: string;
}

export interface RefundInput extends OrderIdentity {
  /** The id the purchase was tracked with. */
  orderId: string;
  /** Amount refunded. Omitted → recorded as a full refund of unknown amount (0). */
  value?: number;
  currency?: string;
}

const MAX_ID = 200;
const MAX_TEXT = 300;
const MAX_ITEMS = 200;

function text(v: unknown, max = MAX_TEXT): string {
  if (typeof v === "string") return v.trim().slice(0, max);
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return "";
}

function amount(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v.trim()) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function currency(v: unknown): string | undefined {
  const c = text(v, 10).toUpperCase();
  return /^[A-Z]{3}$/.test(c) ? c : undefined;
}

function items(raw: unknown): OrderItemInput[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw.slice(0, MAX_ITEMS).flatMap((it): OrderItemInput[] => {
    if (!it || typeof it !== "object") return [];
    const id = text((it as any).id ?? (it as any).sku, MAX_ID);
    const name = text((it as any).name);
    if (!id && !name) return [];
    const item: OrderItemInput = { id };
    const sku = text((it as any).sku, MAX_ID);
    if (sku) item.sku = sku;
    if (name) item.name = name;
    const category = text((it as any).category);
    if (category) item.category = category;
    const price = amount((it as any).price);
    if (price !== null) item.price = price;
    const qty = amount((it as any).quantity);
    item.quantity = qty !== null && qty >= 1 ? Math.round(qty) : 1;
    return [item];
  });
  return out.length ? out : undefined;
}

function identity(input: OrderIdentity, defaults: OrderIdentity): Partial<SpectryEvent> {
  const visitorId = text(input.visitorId ?? defaults.visitorId, MAX_ID);
  const userId = text(input.userId ?? defaults.userId, MAX_ID);
  const sessionId = text(input.sessionId ?? defaults.sessionId, MAX_ID);
  return {
    ...(visitorId ? { visitorId } : {}),
    ...(userId ? { userId } : {}),
    ...(sessionId ? { sessionId } : {}),
  };
}

export type OrderBuildResult = { event: SpectryEvent } | { error: string };

export function buildPurchaseEvent(input: PurchaseInput, defaults: OrderIdentity = {}): OrderBuildResult {
  if (!input || typeof input !== "object") return { error: "trackPurchase needs an object" };
  const orderId = text(input.orderId, MAX_ID);
  if (!orderId) return { error: "trackPurchase needs an orderId" };
  const value = amount(input.value);
  if (value === null || value <= 0) return { error: "trackPurchase needs a positive value" };

  const properties: Record<string, unknown> = { orderId, value };
  const cur = currency(input.currency);
  if (cur) properties.currency = cur;
  const its = items(input.items);
  if (its) properties.items = its;
  const tax = amount(input.tax);
  if (tax !== null) properties.tax = tax;
  const shipping = amount(input.shipping);
  if (shipping !== null) properties.shipping = shipping;
  const coupon = text(input.coupon);
  if (coupon) properties.coupon = coupon;

  return { event: { name: "purchase", ecommerce: true, properties, ...identity(input, defaults) } };
}

export function buildRefundEvent(input: RefundInput, defaults: OrderIdentity = {}): OrderBuildResult {
  if (!input || typeof input !== "object") return { error: "trackRefund needs an object" };
  const orderId = text(input.orderId, MAX_ID);
  if (!orderId) return { error: "trackRefund needs an orderId" };

  const properties: Record<string, unknown> = { orderId };
  if (input.value !== undefined) {
    const value = amount(input.value);
    if (value === null) return { error: "trackRefund value must be a non-negative number" };
    properties.value = value;
  }
  const cur = currency(input.currency);
  if (cur) properties.currency = cur;

  return { event: { name: "refund", ecommerce: true, properties, ...identity(input, defaults) } };
}
