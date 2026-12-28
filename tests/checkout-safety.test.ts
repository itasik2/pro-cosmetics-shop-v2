import assert from "node:assert/strict";
import test from "node:test";
import { buildOrderFromCart } from "../lib/order";

const product = {
  id: "cream",
  name: "Крем",
  price: 5000,
  stock: 3,
  image: "/cream.jpg",
  variants: [
    { id: "small", label: "30 мл", price: 6000, stock: 2 },
    { id: "large", label: "50 мл", price: 8000, stock: 1 },
  ],
};

const fakeDb = {
  product: {
    findMany: async () => [product],
  },
} as unknown as NonNullable<Parameters<typeof buildOrderFromCart>[1]>;

test("checkout never substitutes a removed variant with the base product", async () => {
  const built = await buildOrderFromCart(
    [{ id: "cream:deleted", qty: 1 }],
    fakeDb,
  );
  assert.equal(built.error, "nothing_to_order");
  assert.deepEqual(built.items, []);
});

test("duplicate cart keys do not oversell stock or double charge", async () => {
  const built = await buildOrderFromCart(
    [
      { id: "cream:small", qty: 2 },
      { id: "cream:small", qty: 1 },
      { id: "cream:small:malformed", qty: 2 },
      { id: "cream", qty: 1 },
      { id: "cream:base", qty: 1 },
    ],
    fakeDb,
  );
  assert.equal(built.error, null);
  assert.equal(built.items.length, 2);
  assert.equal(built.total, 17000);
  assert.deepEqual(
    built.items.map(({ variantId, qty }) => ({ variantId, qty })),
    [{ variantId: "small", qty: 2 }, { variantId: null, qty: 1 }],
  );
});

test("different available variants remain separate order lines", async () => {
  const built = await buildOrderFromCart(
    [
      { id: "cream:small", qty: 1 },
      { id: "cream:large", qty: 1 },
    ],
    fakeDb,
  );
  assert.equal(built.total, 14000);
  assert.deepEqual(built.items.map((item) => item.variantId), ["small", "large"]);
});

import { resolveMeasuredPackages } from "../lib/shipping/packageProfiles";
test("shipping uses measured variants and refuses missing profiles or guessed cartons",()=>{
 const profile={productId:"cream",variantKey:"small",weightGrams:250,lengthMm:150,widthMm:100,heightMm:100};
 const line={productId:"cream",variantId:"small",qty:2};
 const ready=resolveMeasuredPackages([line],[profile]);
 assert.equal(ready.status,"ready");assert.equal(ready.packages.length,2);
 assert.equal(resolveMeasuredPackages([{...line,variantId:"large"}],[profile]).status,"manual");
 assert.equal(resolveMeasuredPackages([line],[{...profile,variantKey:""}]).status,"manual");
 assert.equal(resolveMeasuredPackages([line],[{...profile,weightGrams:0}]).status,"manual");
 assert.equal(resolveMeasuredPackages([{...line,qty:51}],[profile]).status,"manual");
 assert.equal(resolveMeasuredPackages([line,{...line,variantId:"large"}],[profile]).packages.length,0);
});

import { exactCart, checkoutPreviewInput } from "../lib/shipping/checkoutPreview";
test("shipping preview rejects duplicates, clamped quantities, missing or replaced items",()=>{
 const line={productId:"cream",variantId:"small",qty:2};
 const requested=[{id:"cream:small",qty:2}];
 assert.equal(exactCart(requested,[line]),true);
 assert.equal(exactCart(requested,[{...line,qty:1}]),false);
 assert.equal(exactCart(requested,[{...line,variantId:"large"}]),false);
 assert.equal(exactCart(requested,[]),false);
 assert.equal(exactCart([...requested,...requested],[line]),false);
 assert.equal(exactCart([{id:"cream",qty:2},{id:"cream:base",qty:2}],[{...line,variantId:null}]),false);
 assert.equal(checkoutPreviewInput.safeParse({countryCode:"KZ",city:"Павлодар",cart:[{id:"cream:small:bad",qty:1}]}).success,false);
 assert.equal(checkoutPreviewInput.safeParse({countryCode:"KZ",city:"Павлодар",cart:requested,weightGrams:1}).success,false);
});

test("the base product has its own measured package even when variants exist", async ()=>{
 const requested=[{id:"cream:base",qty:1}];
 const built=await buildOrderFromCart(requested,fakeDb);
 assert.equal(exactCart(requested,built.items),true);
 const variant={productId:"cream",variantKey:"small",weightGrams:100,lengthMm:100,widthMm:100,heightMm:100};
 assert.equal(resolveMeasuredPackages(built.items,[variant]).status,"manual");
 const ready=resolveMeasuredPackages(built.items,[{...variant,variantKey:"",weightGrams:350},variant]);
 assert.equal(ready.status,"ready");
 assert.equal(ready.packages[0]?.weightGrams,350);
});

import { formatNationalPhone,normalizeCheckoutPhone } from "../lib/checkoutPhone";
test("checkout phone normalizes local and pasted international numbers",()=>{
 assert.equal(formatNationalPhone("+7 (700) 000-00-00"),"700 000 00 00");
 assert.equal(normalizeCheckoutPhone("700 000 00 00"),"+77000000000");
 assert.equal(normalizeCheckoutPhone("8 700 000 00 00"),"+77000000000");
 assert.equal(normalizeCheckoutPhone("+7"),null);
 assert.equal(normalizeCheckoutPhone("+1 700 000 00 00"),null);
 assert.equal(normalizeCheckoutPhone("abc7000000000"),null);
});
