"use server";

import { z } from "zod";
import { prisma } from "@/lib/db";
import { runAction, type ActionResult } from "@/server/action";
import {
  addItems,
  cancelOrder,
  getOrder,
  listOpenOrders,
  placeOrder,
  removeItem,
  setOrderStatus,
  updateItem,
  updateOrderDetails,
  type OpenOrderCard,
  type OrderView,
} from "@/server/pos/orders";
import {
  addItemsInput,
  cancelOrderInput,
  idSchema,
  openShiftInput,
  payOrderInput,
  ORDER_NOT_FOUND,
  orderDetailsInput,
  orderStatusInput,
  placeOrderInput,
  updateItemInput,
  type CancelOrderInput,
  type CartItemInput,
  type OpenOrderStatus,
  type OpenShiftInput,
  type OrderDetailsInput,
  type PayOrderInput,
  type PlaceOrderInput,
  type UpdateItemInput,
} from "@/server/pos/schemas";
import { DomainError } from "@/server/errors";
import { getOpenShift, openShift, type OpenShift } from "@/server/pos/shifts";
import { getSellableMenu, type MenuCategory } from "@/server/pos/menu";
import { payOrder, type PayOrderResult } from "@/server/pos/payments";
import { createCustomer, searchCustomers, type CustomerCard } from "@/server/customers/customers";
import { customerInput, type CustomerInput } from "@/server/customers/schemas";

/**
 * POS server actions: thin wrappers over the `server/pos` services. The POS
 * page is fully dynamic and the client keeps its own state from the returned
 * views, so no path revalidation is needed (it would re-render the whole menu).
 */

const SELL = "pos.sell" as const;

export async function openShiftAction(input: OpenShiftInput): Promise<ActionResult<OpenShift>> {
  return runAction({
    permission: SELL,
    schema: openShiftInput,
    input,
    run: (data, user) => openShift(prisma, user, data),
  });
}

/**
 * The drawer's currently open day (or null), read fresh. The POS asks on load so a cached copy of the
 * page — e.g. after sign-out and sign-in — can never show "Start your day" while a day is still open.
 */
export async function currentShiftAction(): Promise<ActionResult<OpenShift | null>> {
  return runAction({
    permission: SELL,
    schema: z.undefined(),
    input: undefined,
    run: (_, user) => getOpenShift(prisma, user),
  });
}

/** The menu as it is now: prices, availability and what is left of counted items. */
export async function menuAction(): Promise<ActionResult<MenuCategory[]>> {
  return runAction({ permission: SELL, schema: z.undefined(), input: undefined, run: () => getSellableMenu(prisma) });
}

/** Idempotent by `idempotencyKey`: a retry after a timeout returns the order placed the first time. */
export async function placeOrderAction(input: PlaceOrderInput): Promise<ActionResult<OrderView>> {
  return runAction({
    permission: SELL,
    schema: placeOrderInput,
    input,
    run: (data, user) => placeOrder(prisma, user, data),
  });
}

/** Idempotent by the optional `requestKey`: a retry after a timeout does not add the items twice. */
export async function addItemsAction(input: {
  orderId: number;
  items: CartItemInput[];
  requestKey?: string;
}): Promise<ActionResult<OrderView>> {
  return runAction({
    permission: SELL,
    schema: addItemsInput,
    input,
    run: ({ orderId, items, requestKey }, user) => addItems(prisma, user, orderId, items, requestKey),
  });
}

/** Quantity decreases additionally need `orders.modify`, or a PENDING order (checked by the service). */
export async function updateItemAction(input: {
  orderId: number;
  itemId: number;
  patch: UpdateItemInput;
}): Promise<ActionResult<OrderView>> {
  return runAction({
    permission: SELL,
    schema: z.object({ orderId: idSchema, itemId: idSchema, patch: updateItemInput }),
    input,
    run: ({ orderId, itemId, patch }, user) => updateItem(prisma, user, orderId, itemId, patch),
  });
}

/** Moves an open order to another table, order type or customer, or changes its note; the order is re-priced. */
export async function updateOrderDetailsAction(input: { orderId: number; details: OrderDetailsInput }): Promise<ActionResult<OrderView>> {
  return runAction({
    permission: SELL,
    schema: z.object({ orderId: idSchema, details: orderDetailsInput }),
    input,
    run: ({ orderId, details }, user) => updateOrderDetails(prisma, user, orderId, details),
  });
}

/** Customers by name or phone; an empty search gives the most recent ones. */
export async function searchCustomersAction(input: { query: string }): Promise<ActionResult<CustomerCard[]>> {
  return runAction({
    permission: SELL,
    schema: z.object({ query: z.string().max(100) }),
    input,
    run: ({ query }, user) => searchCustomers(prisma, user, query),
  });
}

export async function addCustomerAction(input: CustomerInput): Promise<ActionResult<CustomerCard>> {
  return runAction({
    permission: SELL,
    schema: customerInput,
    input,
    run: (data, user) => createCustomer(prisma, user, data),
  });
}

export async function removeItemAction(input: { orderId: number; itemId: number }): Promise<ActionResult<OrderView>> {
  return runAction({
    permission: ["orders.modify", SELL],
    schema: z.object({ orderId: idSchema, itemId: idSchema }),
    input,
    run: ({ orderId, itemId }, user) => removeItem(prisma, user, orderId, itemId),
  });
}

export async function setOrderStatusAction(input: { orderId: number; status: OpenOrderStatus }): Promise<ActionResult<OrderView>> {
  return runAction({
    permission: SELL,
    schema: z.object({ orderId: idSchema, status: orderStatusInput }),
    input,
    run: ({ orderId, status }, user) => setOrderStatus(prisma, user, orderId, status),
  });
}

export async function cancelOrderAction(input: { orderId: number } & CancelOrderInput): Promise<ActionResult<OrderView>> {
  return runAction({
    permission: ["orders.cancel", SELL],
    schema: cancelOrderInput.extend({ orderId: idSchema }),
    input,
    run: ({ orderId, ...data }, user) => cancelOrder(prisma, user, orderId, data),
  });
}

export async function listOpenOrdersAction(): Promise<ActionResult<OpenOrderCard[]>> {
  return runAction({
    permission: SELL,
    schema: z.undefined(),
    input: undefined,
    run: (_input, user) => listOpenOrders(prisma, user),
  });
}

export async function getOrderAction(input: { id: number }): Promise<ActionResult<OrderView>> {
  return runAction({
    permission: SELL,
    schema: z.object({ id: idSchema }),
    input,
    run: async ({ id }, user) => {
      const order = await getOrder(prisma, user, id);
      if (!order) throw new DomainError(ORDER_NOT_FOUND);
      return order;
    },
  });
}

/**
 * Takes payment. Idempotent by `paymentIdempotencyKey` (a retry returns the
 * first result). Discounts need `pos.discount` and stay within the payer's own
 * limit; both are enforced by the service.
 */
export async function payOrderAction(input: PayOrderInput): Promise<ActionResult<PayOrderResult>> {
  return runAction({
    permission: SELL,
    schema: payOrderInput,
    input,
    run: (data, user) => payOrder(prisma, user, data),
  });
}
