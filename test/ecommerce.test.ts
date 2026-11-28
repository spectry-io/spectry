import { describe, expect, it } from "@jest/globals";
import { SpectryClient } from "../src/client.js";
import { buildPurchaseEvent, buildRefundEvent } from "../src/ecommerce.js";
import { config, fakeFetch } from "./helpers.js";

function makeClient(fetch: ReturnType<typeof fakeFetch>) {
  return new SpectryClient({
    siteId: "site-1",
    secretKey: "sk_test_abc123",
    apiHost: "https://api.spectry.io",
    logger: false,
    refreshInterval: 0,
    eventFlushInterval: 0,
    fetch: fetch.impl,
  });
}

async function sentEvents(run: (client: SpectryClient) => void) {
  const fetch = fakeFetch({ body: config() });
  const client = makeClient(fetch);
  await client.init();
  fetch.reset();
  run(client);
  await client.flush();
  await client.close();
  return fetch.requests.flatMap(
    (r) => (r.body as { events: Array<Record<string, unknown>> }).events,
  );
}

describe("buildPurchaseEvent", () => {
  it("builds a structured purchase event", () => {
    const r = buildPurchaseEvent({
      orderId: " in_1 ",
      value: 49.9,
      currency: "eur",
      tax: 5,
      items: [{ id: "sku-1", name: "Pro plan", price: 49.9, quantity: 1 }, { foo: 1 } as never],
      visitorId: "v-1",
      userId: "u-1",
    });
    expect(r).toEqual({
      event: {
        name: "purchase",
        ecommerce: true,
        properties: {
          orderId: "in_1",
          value: 49.9,
          currency: "EUR",
          tax: 5,
          items: [{ id: "sku-1", name: "Pro plan", price: 49.9, quantity: 1 }],
        },
        visitorId: "v-1",
        userId: "u-1",
      },
    });
  });

  it("rejects a missing orderId or a non-positive value", () => {
    expect(buildPurchaseEvent({ orderId: "", value: 1 })).toHaveProperty("error");
    expect(buildPurchaseEvent({ orderId: "1", value: 0 })).toHaveProperty("error");
    expect(buildPurchaseEvent({ orderId: "1", value: NaN })).toHaveProperty("error");
    expect(buildPurchaseEvent(null as never)).toHaveProperty("error");
  });

  it("drops an invalid currency rather than the order", () => {
    const r = buildPurchaseEvent({ orderId: "1", value: 10, currency: "euro" });
    expect("event" in r && r.event.properties).toEqual({ orderId: "1", value: 10 });
  });

  it("uses scope defaults, explicit ids win", () => {
    const r = buildPurchaseEvent({ orderId: "1", value: 10, visitorId: "v-2" }, { visitorId: "v-1", sessionId: "s-1" });
    expect("event" in r && r.event).toMatchObject({ visitorId: "v-2", sessionId: "s-1" });
  });
});

describe("buildRefundEvent", () => {
  it("allows a refund without a value", () => {
    expect(buildRefundEvent({ orderId: "1" })).toEqual({
      event: { name: "refund", ecommerce: true, properties: { orderId: "1" } },
    });
  });
  it("rejects a negative value", () => {
    expect(buildRefundEvent({ orderId: "1", value: -1 })).toHaveProperty("error");
  });
});

describe("trackPurchase / trackRefund", () => {
  it("client.trackPurchase sends the order through the events endpoint", async () => {
    const events = await sentEvents((c) =>
      c.trackPurchase({ orderId: "in_1", value: 49, currency: "USD", visitorId: "v-1" }),
    );
    expect(events).toEqual([
      {
        name: "purchase",
        ecommerce: true,
        properties: { orderId: "in_1", value: 49, currency: "USD" },
        visitorId: "v-1",
      },
    ]);
  });

  it("scoped.trackPurchase carries the scope's visitor and session", async () => {
    const events = await sentEvents((c) =>
      c.createScopedInstance({ visitorId: "v-1", sessionId: "s-1" }).trackPurchase({ orderId: "o", value: 5 }),
    );
    expect(events[0]).toMatchObject({ name: "purchase", visitorId: "v-1", sessionId: "s-1", ecommerce: true });
  });

  it("trackRefund sends a refund", async () => {
    const events = await sentEvents((c) => c.trackRefund({ orderId: "in_1", value: 10 }));
    expect(events[0]).toEqual({ name: "refund", ecommerce: true, properties: { orderId: "in_1", value: 10 } });
  });

  it("never throws and sends nothing for an invalid order", async () => {
    const events = await sentEvents((c) => {
      expect(() => c.trackPurchase({ orderId: "", value: 1 })).not.toThrow();
      expect(() => c.trackRefund(undefined as never)).not.toThrow();
      expect(() => c.createScopedInstance().trackPurchase(42 as never)).not.toThrow();
    });
    expect(events).toEqual([]);
  });
});
