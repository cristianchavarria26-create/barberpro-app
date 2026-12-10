"use client";

import { createContext, useContext } from "react";

// The slug of the shop whose page is open (/<slug>). Public API calls name their shop with it.
export const ShopContext = createContext("");
export const useShopSlug = () => useContext(ShopContext);

/** Adds ?shop=<slug> to a public API address. */
export function shopUrl(path: string, slug: string) {
  return `${path}${path.includes("?") ? "&" : "?"}shop=${encodeURIComponent(slug)}`;
}
